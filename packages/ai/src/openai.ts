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

type Item = Record<string, unknown> & { type?: string };

/** Models of the list that cannot hold a conversation with tools. */
const NOT_FOR_CHAT =
  /embed|whisper|tts|dall-e|image|audio|realtime|moderation|transcribe|search|sora|instruct|davinci|babbage/i;

function wire(message: Message): Item[] {
  switch (message.role) {
    case "user":
      return [
        {
          role: "user",
          content: [
            ...(message.images ?? []).map(({ mediaType, data }) => ({
              type: "input_image",
              image_url: `data:${mediaType};base64,${data}`,
            })),
            { type: "input_text", text: message.text },
          ],
        },
      ];
    case "assistant":
      return (
        (message.raw as Item[] | undefined) ?? [
          ...(message.text ? [{ role: "assistant", content: message.text }] : []),
          ...message.calls.map(({ id, name, input }) => ({
            type: "function_call",
            call_id: id,
            name,
            arguments: JSON.stringify(input),
          })),
        ]
      );
    case "tool":
      return message.answers.map((answer) => ({
        type: "function_call_output",
        call_id: answer.id,
        output: answer.images?.length
          ? [
              { type: "input_text", text: answer.text },
              ...answer.images.map(({ mediaType, data }) => ({
                type: "input_image",
                image_url: `data:${mediaType};base64,${data}`,
              })),
            ]
          : answer.text,
      }));
  }
}

/**
 * OpenAI's Responses API. Its newer models refuse tools together with reasoning on the older
 * chat endpoint, which is why this is not `chat.ts`. Nothing is stored there: each request
 * carries the conversation, the encrypted reasoning included.
 */
export function openai(endpoint: Endpoint): Adapter {
  const headers = { Authorization: `Bearer ${endpoint.key ?? ""}` };
  return {
    async models(signal) {
      const list = await getJson<{ data?: { id: string }[] }>(endpoint, "/models", headers, signal);
      return (list.data ?? [])
        .filter(({ id }) => !NOT_FOR_CHAT.test(id))
        .map(({ id }) => ({ id, name: id }))
        .sort((a, b) => (a.id < b.id ? 1 : -1));
    },

    async *turn({ model, system, tools, messages }, signal): AsyncGenerator<TurnEvent, Turn> {
      const response = await send(
        endpoint,
        "/responses",
        {
          headers,
          body: {
            model,
            instructions: system,
            input: messages.flatMap(wire),
            // Strict schemas have no optional fields, which these tools are full of.
            tools: tools.map(({ name, description, schema }) => ({
              type: "function",
              name,
              description,
              parameters: schema,
              strict: false,
            })),
            stream: true,
            store: false,
          },
        },
        signal,
      );

      const items: Item[] = [];
      const usage = { input: 0, output: 0 };
      let text = "";
      let stop: StopReason | undefined;
      for await (const data of sseData(response.body!)) {
        if (data === "[DONE]") break;
        const event = parseEvent(data, endpoint.name);
        const item = event.item as Item | undefined;
        if (
          event.type === "response.output_text.delta" ||
          event.type === "response.refusal.delta"
        ) {
          text += String(event.delta);
          yield { type: "text", delta: String(event.delta) };
          if (event.type === "response.refusal.delta") stop = "refused";
        } else if (event.type === "response.output_item.added") {
          if (item?.type === "function_call")
            yield { type: "call", id: String(item.call_id), name: String(item.name) };
        } else if (event.type === "response.output_item.done") {
          // Reasoning that is neither stored there nor sent along cannot be referred to.
          if (item && (item.type !== "reasoning" || item.encrypted_content)) items.push(item);
        } else if (
          event.type === "response.completed" ||
          event.type === "response.incomplete" ||
          event.type === "response.failed"
        ) {
          const done = event.response as {
            usage?: { input_tokens?: number; output_tokens?: number };
            incomplete_details?: { reason?: string };
            error?: { code?: string };
          };
          usage.input = done.usage?.input_tokens ?? 0;
          usage.output = done.usage?.output_tokens ?? 0;
          if (event.type === "response.failed")
            throw new AiError(
              `${endpoint.name} stopped: ${withoutKeys(problemText(done), endpoint.key)}`,
              { retryable: /server_error|rate_limit/.test(done.error?.code ?? "") },
            );
          stop ??=
            event.type === "response.completed"
              ? "end"
              : done.incomplete_details?.reason === "content_filter"
                ? "refused"
                : "length";
        } else if (event.type === "error")
          throw new AiError(
            `${endpoint.name} stopped: ${withoutKeys(problemText(event), endpoint.key)}`,
            { retryable: true },
          );
      }
      if (!stop)
        throw new AiError(`The answer from ${endpoint.name} was cut off.`, { retryable: true });
      const calls: ToolCall[] = items
        .filter((item) => item.type === "function_call")
        .map((item) => ({
          id: String(item.call_id),
          name: String(item.name),
          ...parseInput(String(item.arguments ?? "")),
        }));
      return {
        text,
        calls,
        stop: stop === "end" && calls.length > 0 ? "tools" : stop,
        usage,
        ...(items.length > 0 ? { raw: items } : {}),
      };
    },
  };
}
