import {
  type Endpoint,
  getJson,
  parseEvent,
  parseInput,
  problemText,
  send,
  withoutKeys,
} from "./http.ts";
import { sseData } from "./sse.ts";
import {
  type Adapter,
  AiError,
  type Message,
  type StopReason,
  type ToolCall,
  type Turn,
  type TurnEvent,
} from "./types.ts";

type Block = Record<string, unknown> & { type: string };

const VERSION = "2026-10-21";
const OFFICIAL = "https://api.anthropic.com";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that decide themselves how much to think, and take an effort level. */
const ADAPTIVE =
  /^claude-(?:(?:fable|mythos|opus|sonnet|haiku)-[5-9]|(?:opus|sonnet)-4-[6-9])(?:-|$)/;
/** Models whose safety checks can decline ordinary work, which another model then takes over. */
const FALLBACK = /^claude-(?:fable-5-[12]|opus-5(?:-[56])?|sonnet-5-[56])$/;

const STOP: Record<string, StopReason> = {
  tool_use: "tools",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  refusal: "refused",
};

function maxTokens(model: string): number {
  if (ADAPTIVE.test(model)) return 64_000;
  return /-4-5(?:-|$)/.test(model) ? 32_000 : 8_192;
}

function wire(message: Message): { role: "user" | "assistant"; content: Block[] } {
  switch (message.role) {
    case "user":
      return {
        role: "user",
        content: [
          ...(message.images ?? []).map(({ mediaType, data }) => ({
            type: "image",
            source: { type: "base64", media_type: mediaType, data },
          })),
          { type: "text", text: message.text },
        ],
      };
    case "assistant":
      return {
        role: "assistant",
        content: (message.raw as Block[] | undefined) ?? [
          ...(message.text ? [{ type: "text", text: message.text }] : []),
          ...message.calls.map(({ id, name, input }) => ({ type: "tool_use", id, name, input })),
        ],
      };
    case "tool":
      return {
        role: "user",
        content: message.answers.map((answer) => ({
          type: "tool_result",
          tool_use_id: answer.id,
          content: answer.images?.length
            ? [
                { type: "text", text: answer.text },
                ...answer.images.map(({ mediaType, data }) => ({
                  type: "image",
                  source: { type: "base64", media_type: mediaType, data },
                })),
              ]
            : answer.text,
          ...(answer.isError ? { is_error: true } : {}),
        })),
      };
  }
}

/** A turn without its reasoning, for a conversation whose earlier messages were shortened. */
export function withoutThinking(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  return (raw as Block[]).filter(
    (block) => block.type !== "thinking" && block.type !== "redacted_thinking",
  );
}

/** The Messages API. */
export function anthropic(endpoint: Endpoint): Adapter {
  const headers = {
    "x-api-key": endpoint.key ?? "",
    "anthropic-version": VERSION,
  };
  const official = endpoint.baseUrl === OFFICIAL;

  return {
    async models(signal) {
      const list = await getJson<{ data?: { id: string; display_name?: string }[] }>(
        endpoint,
        "/v1/models?limit=1000",
        headers,
        signal,
      );
      return (list.data ?? []).map(({ id, display_name }) => ({ id, name: display_name ?? id }));
    },

    async *turn({ model, system, tools, messages }, signal): AsyncGenerator<TurnEvent, Turn> {
      const fallback = official && FALLBACK.test(model);
      const response = await send(
        endpoint,
        "/v1/messages",
        {
          headers: { ...headers, ...(fallback ? { "anthropic-beta": FALLBACK_BETA } : {}) },
          body: {
            model,
            max_tokens: maxTokens(model),
            stream: true,
            ...(ADAPTIVE.test(model)
              ? { thinking: { type: "adaptive" }, output_config: { effort: "medium" } }
              : {}),
            ...(fallback ? { fallbacks: "default" } : {}),
            // The tools and the instructions never change within a site; the conversation grows.
            system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
            cache_control: { type: "ephemeral" },
            tools: tools.map(({ name, description, schema }) => ({
              name,
              description,
              input_schema: schema,
              // Without it a whole page of HTML is written before the first byte arrives. A
              // gateway in between may not know the field.
              ...(official ? { eager_input_streaming: true } : {}),
            })),
            messages: messages.map(wire),
          },
        },
        signal,
      );

      const blocks: Block[] = [];
      const json = new Map<number, string>();
      const usage = { input: 0, output: 0 };
      let stop: string | undefined;
      let finished = false;

      const count = (value: unknown) => {
        const seen = (value ?? {}) as Record<string, number | null | undefined>;
        const input =
          (seen.input_tokens ?? 0) +
          (seen.cache_creation_input_tokens ?? 0) +
          (seen.cache_read_input_tokens ?? 0);
        if (input > 0) usage.input = input;
        if (typeof seen.output_tokens === "number") usage.output = seen.output_tokens;
      };

      for await (const data of sseData(response.body!)) {
        const event = parseEvent(data, endpoint.name);
        const index = Number(event.index);
        if (event.type === "message_start")
          count((event.message as { usage?: unknown } | undefined)?.usage);
        else if (event.type === "content_block_start") {
          const block = { ...(event.content_block as Block) };
          blocks[index] = block;
          if (block.type === "tool_use")
            yield { type: "call", id: String(block.id), name: String(block.name) };
          else if (block.type === "text" && block.text)
            yield { type: "text", delta: String(block.text) };
        } else if (event.type === "content_block_delta") {
          const block = blocks[index];
          const delta = event.delta as Record<string, string>;
          if (!block) continue;
          if (delta.type === "text_delta") {
            block.text = `${block.text ?? ""}${delta.text}`;
            yield { type: "text", delta: delta.text ?? "" };
          } else if (delta.type === "input_json_delta")
            json.set(index, (json.get(index) ?? "") + delta.partial_json);
          else if (delta.type === "thinking_delta")
            block.thinking = `${block.thinking ?? ""}${delta.thinking}`;
          else if (delta.type === "signature_delta")
            block.signature = `${block.signature ?? ""}${delta.signature}`;
        } else if (event.type === "message_delta") {
          count(event.usage);
          stop = (event.delta as { stop_reason?: string } | undefined)?.stop_reason ?? stop;
        } else if (event.type === "message_stop") finished = true;
        else if (event.type === "error") {
          const kind = (event.error as { type?: string } | undefined)?.type ?? "";
          throw new AiError(
            `${endpoint.name} stopped: ${withoutKeys(problemText(event), endpoint.key)}`,
            { retryable: /overloaded|api_error|rate_limit|timeout/.test(kind) },
          );
        }
      }
      if (!finished)
        throw new AiError(`The answer from ${endpoint.name} was cut off.`, { retryable: true });
      if (stop === "schema_enforcement_failed")
        throw new AiError(`${endpoint.name} could not write a valid answer.`, { retryable: true });

      // Where another model took over, what the first one thought and called no longer counts.
      const taken = blocks.findLastIndex((block) => block?.type === "fallback");
      const raw: Block[] = [];
      const calls: ToolCall[] = [];
      let text = "";
      blocks.forEach((block, index) => {
        const dropped = index < taken && /^(tool_use|thinking|redacted_thinking)$/.test(block.type);
        if (dropped || (block.type === "text" && !block.text)) return;
        if (block.type === "text") text += String(block.text);
        if (block.type === "tool_use") {
          const parsed = json.has(index)
            ? parseInput(json.get(index)!)
            : { input: (block.input ?? {}) as Record<string, unknown> };
          block.input = parsed.input;
          calls.push({ id: String(block.id), name: String(block.name), ...parsed });
        }
        raw.push(block);
      });
      return {
        text,
        calls,
        stop: STOP[stop ?? ""] ?? "end",
        usage,
        ...(raw.length > 0 ? { raw } : {}),
      };
    },
  };
}
