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

export interface ChatOptions {
  /** OpenRouter: reasoning is handed back, and models without tools are left out of the list. */
  openrouter?: boolean;
}

interface WireCall extends Record<string, unknown> {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

const STOP: Record<string, StopReason> = {
  length: "length",
  content_filter: "refused",
};

function wire(message: Message): Record<string, unknown>[] {
  switch (message.role) {
    case "user":
      return [
        {
          role: "user",
          // Plain text where that will do: not every small server knows the other form.
          content: message.images?.length
            ? [
                ...message.images.map(({ mediaType, data }) => ({
                  type: "image_url",
                  image_url: { url: `data:${mediaType};base64,${data}` },
                })),
                { type: "text", text: message.text },
              ]
            : message.text,
        },
      ];
    case "assistant":
      return [
        (message.raw as Record<string, unknown> | undefined) ?? {
          role: "assistant",
          content: message.text,
        },
      ];
    case "tool":
      return message.answers.map((answer) => ({
        role: "tool",
        tool_call_id: answer.id,
        content: answer.text,
      }));
  }
}

/** The chat format most other providers and the local servers share. */
export function chat(endpoint: Endpoint, options: ChatOptions = {}): Adapter {
  const headers: Record<string, string> = endpoint.key
    ? { Authorization: `Bearer ${endpoint.key}` }
    : {};
  return {
    async models(signal) {
      // OpenRouter shows its list to anybody, so the key is asked about separately.
      if (options.openrouter) await getJson(endpoint, "/key", headers, signal);
      const list = await getJson<{
        data?: { id: string; name?: string; supported_parameters?: string[] }[];
      }>(endpoint, "/models", headers, signal);
      return (list.data ?? [])
        .filter((model) => model.supported_parameters?.includes("tools") ?? true)
        .map(({ id, name }) => {
          const short = id.replace(/^models\//, "");
          return { id: short, name: name ?? short };
        })
        .filter(({ id }) => !/embed|imagen|veo|tts|whisper/i.test(id));
    },

    async *turn({ model, system, tools, messages }, signal): AsyncGenerator<TurnEvent, Turn> {
      const cached = options.openrouter && model.startsWith("anthropic/");
      const response = await send(
        endpoint,
        "/chat/completions",
        {
          headers,
          body: {
            model,
            stream: true,
            stream_options: { include_usage: true },
            messages: [
              {
                role: "system",
                content: cached
                  ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }]
                  : system,
              },
              ...messages.flatMap(wire),
            ],
            tools: tools.map(({ name, description, schema }) => ({
              type: "function",
              function: { name, description, parameters: schema },
            })),
          },
        },
        signal,
      );

      let text = "";
      let finish: string | undefined;
      let done = false;
      const usage = { input: 0, output: 0 };
      const reasoning: unknown[] = [];
      const written: WireCall[] = [];
      const byIndex = new Map<number, WireCall>();

      for await (const data of sseData(response.body!)) {
        if (data === "[DONE]") {
          done = true;
          break;
        }
        const event = parseEvent(data, endpoint.name);
        if (event.error)
          throw new AiError(
            `${endpoint.name} stopped: ${withoutKeys(problemText(event), endpoint.key)}`,
            { retryable: true },
          );
        const used = event.usage as
          | { prompt_tokens?: number; completion_tokens?: number }
          | null
          | undefined;
        if (used) {
          usage.input = used.prompt_tokens ?? 0;
          usage.output = used.completion_tokens ?? 0;
        }
        const choice = (event.choices as Record<string, unknown>[] | undefined)?.[0];
        if (!choice) continue;
        if (typeof choice.finish_reason === "string") finish = choice.finish_reason;
        const delta = (choice.delta ?? {}) as Record<string, unknown>;
        if (typeof delta.content === "string" && delta.content !== "") {
          text += delta.content;
          yield { type: "text", delta: delta.content };
        }
        if (options.openrouter && Array.isArray(delta.reasoning_details))
          reasoning.push(...delta.reasoning_details);
        for (const part of (delta.tool_calls ?? []) as Record<string, unknown>[]) {
          const { index, id, function: fn, type: _type, ...rest } = part;
          const { name, arguments: args } = (fn ?? {}) as { name?: string; arguments?: unknown };
          const at = typeof index === "number" ? index : id ? written.length : written.length - 1;
          let call = byIndex.get(at);
          // Some servers number every call 0: another id with a name is another call.
          if (!call || (name && id && call.id !== id)) {
            call = {
              id: String(id || `call_${crypto.randomUUID().slice(0, 12)}`),
              type: "function",
              function: { name: name ?? "", arguments: "" },
            };
            byIndex.set(at, call);
            written.push(call);
            yield { type: "call", id: call.id, name: name ?? "" };
          }
          // What a provider adds to a call (Gemini signs them) has to come back with it.
          Object.assign(call, rest);
          if (args !== undefined && args !== null)
            call.function.arguments += typeof args === "string" ? args : JSON.stringify(args);
        }
      }
      if (!done && finish === undefined)
        throw new AiError(`The answer from ${endpoint.name} was cut off.`, { retryable: true });

      const calls: ToolCall[] = written.map((call) => {
        const parsed = parseInput(call.function.arguments);
        // Sent back as it was, broken JSON would make the next request fail as a whole.
        if (parsed.invalid !== undefined || call.function.arguments.trim() === "")
          call.function.arguments = "{}";
        return { id: call.id, name: call.function.name, ...parsed };
      });
      return {
        text,
        calls,
        stop: STOP[finish ?? ""] ?? (calls.length > 0 ? "tools" : "end"),
        usage,
        raw: {
          role: "assistant",
          content: text,
          ...(written.length > 0 ? { tool_calls: written } : {}),
          ...(reasoning.length > 0 ? { reasoning_details: reasoning } : {}),
        },
      };
    },
  };
}
