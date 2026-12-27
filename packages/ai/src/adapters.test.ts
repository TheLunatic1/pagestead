import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutThinking } from "./anthropic.ts";
import { withoutKeys } from "./http.ts";
import { createAdapter } from "./providers.ts";
import { sseData } from "./sse.ts";
import type { Message, Turn, TurnEvent, TurnRequest } from "./types.ts";

const encoder = new TextEncoder();

/** A body whose chunks break wherever `size` falls: inside characters, names and line ends. */
function cut(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = encoder.encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

const stream = (events: unknown[], end = "\n\n") =>
  events
    .map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}${end}`)
    .join("");

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: any;
  redirect: string | undefined;
}

/** Answer every request with the next of `answers`, and keep what was asked. */
function answering(...answers: (() => Response)[]): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({
      url,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      redirect: init.redirect,
    });
    const answer = answers.shift();
    if (!answer) throw new TypeError("fetch failed");
    return answer();
  });
  return sent;
}
afterEach(() => vi.unstubAllGlobals());

const never = new AbortController().signal;
const adapter = (id: string, more: { key?: string; baseUrl?: string } = {}) =>
  createAdapter(id, {
    baseUrl: "https://ai.example.com/v1/",
    key: "sk-secret-0123456789",
    retryMs: [0, 0],
    ...more,
  });
const request = (messages: Message[] = [{ role: "user", text: "Hi" }]): TurnRequest => ({
  model: "claude-opus-5-6",
  system: "Be good.",
  tools: [{ name: "look", description: "Look.", schema: { type: "object", properties: {} } }],
  messages,
});

async function collect(
  id: string,
  asked = request(),
  more?: Parameters<typeof adapter>[1],
): Promise<{ events: TurnEvent[]; turn: Turn }> {
  const events: TurnEvent[] = [];
  const running = adapter(id, more).turn(asked, never);
  for (;;) {
    const next = await running.next();
    if (next.done) return { events, turn: next.value };
    events.push(next.value);
  }
}
const said = (events: TurnEvent[]) =>
  events.map((event) => (event.type === "text" ? event.delta : "")).join("");

const SIZES = [1, 2, 3, 7, 64, 100_000];

const ANTHROPIC = [
  { type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "si" } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "g" } },
  { type: "content_block_stop", index: 0 },
  { type: "ping" },
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Grüße, " } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "世界 🍞" } },
  { type: "content_block_stop", index: 1 },
  {
    type: "content_block_start",
    index: 2,
    content_block: { type: "tool_use", id: "toolu_1", name: "look", input: {} },
  },
  {
    type: "content_block_delta",
    index: 2,
    delta: { type: "input_json_delta", partial_json: '{"html":"<p>\\"é' },
  },
  {
    type: "content_block_delta",
    index: 2,
    delta: { type: "input_json_delta", partial_json: '\\"</p>"}' },
  },
  { type: "content_block_stop", index: 2 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 42 } },
  { type: "message_stop" },
];
const CALL = { id: "toolu_1", name: "look", input: { html: '<p>"é"</p>' } };

const OPENAI = [
  { type: "response.created", response: {} },
  {
    type: "response.output_item.done",
    item: { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "xyz" },
  },
  { type: "response.output_item.done", item: { type: "reasoning", id: "rs_2", summary: [] } },
  { type: "response.output_text.delta", delta: "Grüße, " },
  { type: "response.output_text.delta", delta: "世界 🍞" },
  {
    type: "response.output_item.done",
    item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "…" }] },
  },
  {
    type: "response.output_item.added",
    item: { type: "function_call", id: "fc_1", call_id: "toolu_1", name: "look", arguments: "" },
  },
  { type: "response.function_call_arguments.delta", delta: "{" },
  {
    type: "response.output_item.done",
    item: {
      type: "function_call",
      id: "fc_1",
      call_id: "toolu_1",
      name: "look",
      arguments: JSON.stringify(CALL.input),
    },
  },
  {
    type: "response.completed",
    response: { status: "completed", usage: { input_tokens: 100, output_tokens: 42 } },
  },
];

const chunk = (delta: object, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
});
const CHAT = [
  chunk({ role: "assistant", content: "" }),
  chunk({ content: "Grüße, " }),
  chunk({ content: "世界 🍞" }),
  chunk({
    tool_calls: [
      {
        index: 0,
        id: "toolu_1",
        type: "function",
        function: { name: "look", arguments: "" },
        extra_content: { google: { thought_signature: "sig" } },
      },
    ],
  }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: '{"html":"<p>\\"é' } }] }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: '\\"</p>"}' } }] }),
  chunk({}, "tool_calls"),
  { choices: [], usage: { prompt_tokens: 100, completion_tokens: 42 } },
  "[DONE]",
];

describe("server-sent events", () => {
  it("reads the same events however the bytes and the lines are cut", async () => {
    const text =
      ': hello\r\nevent: a\r\ndata: {"a":\r\ndata: 1}\r\n\r\ndata:zwei é🍞\n\nid: 3\r\rdata: last';
    for (const size of SIZES) {
      const out: string[] = [];
      for await (const data of sseData(cut(text, size))) out.push(data);
      expect(out, `chunks of ${size}`).toEqual(['{"a":\n1}', "zwei é🍞", "last"]);
    }
  });

  it("gives up on a stream that says nothing", async () => {
    const silent = new ReadableStream<Uint8Array>({ start() {} });
    await expect(sseData(silent, 5).next()).rejects.toThrow("stopped answering");
  });
});

describe.each([
  ["anthropic", ANTHROPIC, "https://ai.example.com/v1/v1/messages"],
  ["openai", OPENAI, "https://ai.example.com/v1/responses"],
  ["custom", CHAT, "https://ai.example.com/v1/chat/completions"],
  ["gemini", CHAT, "https://ai.example.com/v1/chat/completions"],
] as const)("%s", (id, events, url) => {
  it("reads text, a call and the usage at every chunk size", async () => {
    for (const size of SIZES) {
      const sent = answering(() => new Response(cut(stream([...events]), size)));
      const { events: seen, turn } = await collect(id);
      expect(said(seen), `chunks of ${size}`).toBe("Grüße, 世界 🍞");
      expect(seen).toContainEqual({ type: "call", id: "toolu_1", name: "look" });
      expect(turn).toMatchObject({
        text: "Grüße, 世界 🍞",
        calls: [CALL],
        stop: "tools",
        usage: { input: 100, output: 42 },
      });
      expect(sent[0]).toMatchObject({ url, redirect: "error" });
    }
  });

  it("sends its own turn back unchanged, with the answers after it", async () => {
    answering(() => new Response(cut(stream([...events]), 50)));
    const { turn } = await collect(id);
    const sent = answering(() => new Response(cut(stream([...events]), 50)));
    await collect(
      id,
      request([
        { role: "user", text: "Hi", images: [{ mediaType: "image/png", data: "AAAA" }] },
        { role: "assistant", text: turn.text, calls: turn.calls, raw: turn.raw },
        { role: "tool", answers: [{ id: "toolu_1", name: "look", text: "Seen", isError: true }] },
      ]),
    );
    const body = JSON.stringify(sent[0]?.body);
    expect(body).toContain("AAAA");
    expect(body).toContain("Seen");
    expect(body).toMatchSnapshot();
  });

  it("does not take an answer that was cut off for a whole one", async () => {
    const half = events.slice(0, 4);
    answering(() => new Response(cut(stream([...half]), 9)));
    await expect(collect(id)).rejects.toMatchObject({ retryable: true });
  });

  it("tries again when the provider is busy, and not when the key is wrong", async () => {
    let sent = answering(
      () => new Response("{}", { status: 529 }),
      () => new Response("{}", { status: 429, headers: { "retry-after": "0" } }),
      () => new Response(cut(stream([...events]), 50)),
    );
    expect((await collect(id)).turn.calls).toHaveLength(1);
    expect(sent).toHaveLength(3);

    sent = answering(() =>
      Response.json({ error: { message: "bad key sk-secret-0123456789" } }, { status: 401 }),
    );
    await expect(collect(id)).rejects.toThrow(/did not accept the key/);
    expect(sent).toHaveLength(1);
  });

  it("never repeats the key in what it says", async () => {
    answering(() =>
      Response.json(
        { error: { message: "no such model for sk-secret-0123456789" } },
        { status: 400 },
      ),
    );
    const error = await collect(id).catch((thrown: Error) => thrown);
    expect((error as Error).message).toContain("no such model for [key]");
  });

  it("stops at once when the person does", async () => {
    answering(() => new Response("{}", { status: 503 }));
    const stop = new AbortController();
    const running = createAdapter(id, {
      baseUrl: "https://x.test",
      key: "k",
      retryMs: [60_000],
    }).turn(request(), stop.signal);
    const next = running.next();
    setTimeout(() => stop.abort(new Error("stopped")), 5);
    await expect(next).rejects.toThrow("stopped");
  });
});

describe("Anthropic", () => {
  const bodyFor = async (model: string, baseUrl: string) => {
    const sent = answering(() => new Response(cut(stream(ANTHROPIC), 50)));
    await collect("anthropic", { ...request(), model }, { baseUrl });
    return sent[0]!;
  };

  it("asks each model for what it knows", async () => {
    const official = "https://api.anthropic.com";
    const now = await bodyFor("claude-opus-5-6", official);
    expect(now.headers).toMatchObject({
      "anthropic-version": "2026-10-21",
      "anthropic-beta": "server-side-fallback-2026-07-01",
    });
    expect(now.body).toMatchObject({
      max_tokens: 64_000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system: [{ text: "Be good.", cache_control: { type: "ephemeral" } }],
      tools: [{ name: "look", eager_input_streaming: true }],
    });
    for (const key of ["temperature", "top_p", "tool_choice"])
      expect(now.body).not.toHaveProperty(key);
    const old = (await bodyFor("claude-haiku-4-5", official)).body;
    expect(old.max_tokens).toBe(32_000);
    for (const key of ["thinking", "output_config", "fallbacks"])
      expect(old).not.toHaveProperty(key);
    const gateway = await bodyFor("claude-opus-5-6", "https://gateway.test");
    expect(gateway.body).not.toHaveProperty("fallbacks");
    expect(gateway.body.tools[0]).not.toHaveProperty("eager_input_streaming");
  });

  it("keeps only what counts when another model took over", async () => {
    answering(
      () =>
        new Response(
          cut(
            stream([
              ...ANTHROPIC.slice(0, -2),
              { type: "content_block_start", index: 3, content_block: { type: "fallback" } },
              {
                type: "content_block_start",
                index: 4,
                content_block: { type: "tool_use", id: "toolu_2", name: "look", input: {} },
              },
              { type: "message_delta", delta: { stop_reason: "tool_use" } },
              { type: "message_stop" },
            ]),
            50,
          ),
        ),
    );
    const { turn } = await collect("anthropic");
    expect(turn.calls).toEqual([{ id: "toolu_2", name: "look", input: {} }]);
    expect((turn.raw as { type: string }[]).map((block) => block.type)).toEqual([
      "text",
      "fallback",
      "tool_use",
    ]);
  });

  it("drops reasoning, and nothing else, for a shortened conversation", () => {
    expect(withoutThinking([{ type: "thinking" }, { type: "text", text: "a" }])).toEqual([
      { type: "text", text: "a" },
    ]);
  });
});

describe("the chat format", () => {
  it("takes the calls of servers that number them all 0, leave ids out or send objects", async () => {
    const call = (fn: object, more: object = {}) =>
      chunk({ tool_calls: [{ index: 0, ...more, function: fn }] });
    answering(
      () =>
        new Response(
          cut(
            stream([
              call({ name: "look", arguments: '{"a":1}' }, { id: "x" }),
              call({ name: "look", arguments: { a: 2 } }, { id: "y" }),
              chunk({}, "stop"),
            ]),
            20,
          ),
        ),
    );
    const { turn } = await collect("ollama");
    expect(turn.calls.map(({ id, input }) => [id, input])).toEqual([
      ["x", { a: 1 }],
      ["y", { a: 2 }],
    ]);
    expect(turn.stop).toBe("tools");

    answering(
      () =>
        new Response(
          cut(stream([call({ name: "look", arguments: "{oops" }), chunk({}, "stop")]), 9),
        ),
    );
    const broken = (await collect("ollama")).turn;
    expect(broken.calls[0]).toMatchObject({ name: "look", input: {}, invalid: "{oops" });
    expect(broken.calls[0]?.id).toMatch(/^call_/);
    expect(JSON.stringify(broken.raw)).not.toContain("oops");
  });

  it("says which program is not running", async () => {
    answering();
    const local = createAdapter("ollama", { baseUrl: "http://localhost:11434/v1", local: true });
    await expect(local.models(never)).rejects.toThrow(
      "Ollama does not answer at http://localhost:11434/v1. Start it and try again.",
    );
  });
});

describe("lists of models", () => {
  it("are read from each provider", async () => {
    answering(() => Response.json({ data: [{ id: "claude-x", display_name: "X" }] }));
    expect(await adapter("anthropic").models(never)).toEqual([{ id: "claude-x", name: "X" }]);
    answering(() => Response.json({ data: [{ id: "gpt-a" }, { id: "text-embedding-3" }] }));
    expect(await adapter("openai").models(never)).toEqual([{ id: "gpt-a", name: "gpt-a" }]);
    answering(() => Response.json({ data: [{ id: "models/gemini-a" }] }));
    expect(await adapter("gemini").models(never)).toEqual([{ id: "gemini-a", name: "gemini-a" }]);
    const sent = answering(
      () => Response.json({ data: {} }),
      () =>
        Response.json({
          data: [
            { id: "a/b", name: "B", supported_parameters: ["tools"] },
            { id: "a/c", name: "C", supported_parameters: [] },
          ],
        }),
    );
    expect(await adapter("openrouter").models(never)).toEqual([{ id: "a/b", name: "B" }]);
    expect(sent[0]?.url).toBe("https://ai.example.com/v1/key");
  });
});

it("hides anything that looks like a key", () => {
  expect(withoutKeys("Incorrect API key provided: sk-proj-abc***********xyz.", undefined)).toBe(
    "Incorrect API key provided: [key]",
  );
});
