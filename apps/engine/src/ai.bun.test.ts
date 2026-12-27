import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { children, subtree } from "@pagestead/doc";
import { AiSettings } from "./ai-settings.ts";
import { People } from "./people.ts";
import {
  cleanup,
  isolateGit,
  openSync,
  sleep,
  startEngine,
  type TestEngine,
  tempDir,
  until,
} from "./testing.ts";

const servers: { stop(force: boolean): unknown }[] = [];
beforeAll(isolateGit);
afterAll(async () => {
  for (const server of servers) server.stop(true);
  await cleanup();
});

const KEY = "sk-secret-0123456789";
type Call = [name: string, input: object];
interface Step {
  text?: string;
  calls?: Call[];
  /** Say `text`, then never finish. */
  hang?: boolean;
}
interface Asked {
  path: string;
  headers: Headers;
  body: any;
}

/** A provider on this machine that answers each request with the next of `steps`. */
function provider(format: "chat" | "anthropic") {
  const asked: Asked[] = [];
  const steps: ((asked: Asked) => Step)[] = [];
  const state = { dropped: 0 };
  let calls = 0;
  const events = ({ text, calls: wanted = [], hang }: Step): object[] => {
    const named = wanted.map(([name, input]) => ({
      id: `call_${++calls}`,
      name,
      json: JSON.stringify(input),
    }));
    if (format === "chat")
      return [
        ...(text ? [{ choices: [{ index: 0, delta: { content: text } }] }] : []),
        ...named.map(({ id, name, json }, index) => ({
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index, id, function: { name, arguments: json } }] },
            },
          ],
        })),
        ...(hang
          ? []
          : [
              {
                choices: [
                  { index: 0, delta: {}, finish_reason: named.length ? "tool_calls" : "stop" },
                ],
              },
            ]),
      ];
    return [
      { type: "message_start", message: { usage: { input_tokens: 7 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text ?? "" } },
      { type: "content_block_stop", index: 0 },
      ...named.flatMap(({ id, name, json }, at) => [
        {
          type: "content_block_start",
          index: at + 1,
          content_block: { type: "tool_use", id, name, input: {} },
        },
        ...(json.match(/[\s\S]{1,17}/g) ?? []).map((partial_json) => ({
          type: "content_block_delta",
          index: at + 1,
          delta: { type: "input_json_delta", partial_json },
        })),
        { type: "content_block_stop", index: at + 1 },
      ]),
      {
        type: "message_delta",
        delta: { stop_reason: named.length ? "tool_use" : "end_turn" },
        usage: { output_tokens: 3 },
      },
      { type: "message_stop" },
    ];
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const key =
        request.headers.get("x-api-key") ?? request.headers.get("authorization")?.slice(7);
      if (key !== KEY)
        return Response.json({ error: { message: `Wrong key ${key}` } }, { status: 401 });
      if (request.method === "GET") return Response.json({ data: [{ id: "fake-1" }] });
      const one = { path: pathname, headers: request.headers, body: await request.json() };
      asked.push(one);
      const step = steps.shift()?.(one) ?? { text: "Done." };
      const lines = events(step).map((event) => `data: ${JSON.stringify(event)}\n\n`);
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          async start(controller) {
            for (const line of lines) {
              // Cut in the middle, so that an event arrives in two pieces.
              const bytes = encoder.encode(line);
              controller.enqueue(bytes.slice(0, 11));
              await sleep(1);
              controller.enqueue(bytes.slice(11));
            }
            if (!step.hang) controller.close();
          },
          cancel() {
            state.dropped++;
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, asked, steps, state };
}

async function start(format: "chat" | "anthropic" = "chat") {
  const fake = provider(format);
  const dir = await tempDir("ai");
  const people = new People(join(dir, ".cms", "people.db"));
  const settings = new AiSettings(join(dir, ".cms", "ai.json"));
  const run = await startEngine(dir, { engine: { ai: settings, people } });
  const put = await run.api("/_api/ai/settings", {
    method: "PUT",
    body: JSON.stringify({
      provider: format === "chat" ? "custom" : "anthropic",
      key: KEY,
      baseUrl: format === "chat" ? `${fake.url}/v1` : fake.url,
      model: "fake-1",
    }),
  });
  expect(put.status).toBe(200);
  const doc = () => run.site.server.doc;
  const home = () => {
    const page = Object.values(doc().pages).find((each) => each.path === "/")!;
    return { pageId: page.id, rootId: page.rootNodeId };
  };
  return { ...run, fake, doc, home, put };
}
type Run = Awaited<ReturnType<typeof start>>;

type Event = { type: string } & Record<string, any>;
type Ask = (path: string, init: RequestInit) => Promise<Response>;

function read(text: string): Event[] {
  return text
    .split("\n\n")
    .filter((part) => part.startsWith("data: "))
    .map((part) => JSON.parse(part.slice(6)) as Event);
}

async function chat(
  run: Run,
  text: string,
  more: { mode?: "build" | "ask"; context?: object; ask?: Ask } = {},
) {
  const response = await (more.ask ?? run.api)("/_api/ai/chat", {
    method: "POST",
    body: JSON.stringify({
      messages: [{ role: "user", text }],
      context: {
        pageId: run.home().pageId,
        breakpointId: "base",
        selection: [],
        mentions: [],
        images: [],
        ...more.context,
      },
      mode: more.mode ?? "build",
    }),
  });
  const body = await response.text();
  const events = response.status === 200 ? read(body) : [];
  return { response, body, events, change: events.at(-1)?.change as string | null };
}
const undo = (run: Run, change: string | null, ask: Ask = run.api) =>
  ask("/_api/ai/undo", { method: "POST", body: JSON.stringify({ change }) });

/** Sign-in cookies of an editor and a viewer. */
async function members(run: TestEngine) {
  const form = (path: string, fields: Record<string, string>) =>
    fetch(`${run.url}${path}`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: run.url },
      body: new URLSearchParams(fields),
    });
  const asPerson = (response: Response): Ask => {
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0]!)
      .find((value) => value.startsWith("cms.session_token="))!;
    return (path, init) =>
      fetch(`${run.url}${path}`, {
        ...init,
        headers: { Cookie: cookie, Origin: run.url, "Content-Type": "application/json" },
      });
  };
  const password = "four words in a row";
  const owner = asPerson(
    await form("/_auth/setup", {
      token: run.token,
      name: "Olive Owner",
      email: "olive@example.com",
      password,
    }),
  );
  const member = async (role: string) => {
    const invited = await owner("/_api/people/invitations", {
      method: "POST",
      body: JSON.stringify({ email: `${role}@example.com`, role }),
    });
    const { link } = (await invited.json()) as { link: string };
    const code = new URL(link, run.url).searchParams.get("code")!;
    return asPerson(await form("/_auth/join", { code, name: `The ${role}`, password }));
  };
  return { owner, editor: await member("editor"), viewer: await member("viewer") };
}

for (const format of ["chat", "anthropic"] as const)
  test(`a real edit in several steps, seen live and taken back exactly (${format})`, async () => {
    const run = await start(format);
    const before = run.doc();
    const { rootId } = run.home();
    const live = await openSync(run.url, { Authorization: `Bearer ${run.token}` });
    run.fake.steps.push(
      () => ({ text: "I look first.", calls: [["get_site_overview", {}]] }),
      () => ({
        calls: [
          [
            "insert_html",
            {
              parentId: rootId,
              html: "<section><h1>Rye from four — 朝</h1><p>Warm.</p></section>",
            },
          ],
          ["set_theme", { tokens: { "color-accent": "#7a1f10" } }],
        ],
      }),
      () => ({
        calls: [
          [
            "set_styles",
            {
              targets: [children(run.doc(), rootId).at(-1)!.id],
              set: { padding: "80px 24px" },
            },
          ],
          ["get_node", { id: "missing" }],
        ],
      }),
      () => ({ text: "Built a hero.\nTake it back with Undo." }),
    );
    const image = { mediaType: "image/png", data: "QUJD" };
    const { response, events, change } = await chat(run, "Make a hero for a bakery", {
      context: { images: [image], selection: [rootId] },
    });
    expect(response.headers.get("content-type")).toStartWith("text/event-stream");
    expect(events.filter((event) => event.type === "error")).toEqual([]);
    const said = events.map((event) => (event.type === "text" ? event.delta : "")).join("");
    expect(said).toBe("I look first.\n\nBuilt a hero.\nTake it back with Undo.");
    const ended = events.filter((event) => event.type === "tool" && event.status !== "running");
    expect(ended.map((event) => [event.name, event.status])).toEqual([
      ["get_site_overview", "done"],
      ["insert_html", "done"],
      ["set_theme", "done"],
      ["set_styles", "done"],
      ["get_node", "error"],
    ]);
    expect(events.at(-1)).toMatchObject({ type: "done", change: expect.any(String) });
    expect(response.headers.get("x-ai-change")).toBe(change);

    const section = children(run.doc(), rootId).at(-1)!;
    expect(subtree(run.doc(), section.id).map((node) => node.text)).toContain("Rye from four — 朝");
    expect(Object.values(run.doc().styles).some((style) => style.sourceId === section.id)).toBe(
      true,
    );
    // The Studio saw it happen, under the name of the assistant.
    const seen = await live.next((message) => JSON.stringify(message).includes("Rye from four"));
    expect(JSON.stringify(seen)).toContain("AI assistant");

    const [first, , , last] = run.fake.asked;
    expect(run.fake.asked).toHaveLength(4);
    expect(first!.path).toBe(format === "chat" ? "/v1/chat/completions" : "/v1/messages");
    expect(JSON.stringify(first!.body)).toContain("QUJD");
    expect(JSON.stringify(first!.body)).not.toMatch(/owner-token|publish_site|save_version/);
    expect(JSON.stringify(last!.body)).toContain("missing");

    const back = await undo(run, change);
    expect(back.status).toBe(200);
    expect(run.doc()).toEqual(before);
    expect((await undo(run, change)).status).toBe(404);
    live.close();
  });

test("undo changes nothing when somebody edited the same thing since", async () => {
  const run = await start();
  const { rootId } = run.home();
  const insert = (): Step => ({
    calls: [["insert_html", { parentId: rootId, html: "<h2>Hello</h2>" }]],
  });
  run.fake.steps.push(insert);
  const { change } = await chat(run, "Add a heading");
  const heading = children(run.doc(), rootId).at(-1)!;
  await run.command("node.setText", { id: heading.id, text: "Mine now" });
  const doc = run.doc();
  const refused = await undo(run, change);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: { code: "changed_since" } });
  expect(run.doc()).toBe(doc);
});

test("the assistant can do what the person can, and no more", async () => {
  const run = await start();
  const { rootId } = run.home();
  await run.command("node.insert", { parentId: rootId, node: { tag: "h2", text: "Old" } });
  const { owner, editor, viewer } = await members(run);
  const heading = children(run.doc(), rootId).at(-1)!;
  const before = run.doc();
  const design: Call = ["insert_html", { parentId: rootId, html: "<p>x</p>" }];

  // A viewer may ask, not build.
  expect((await chat(run, "Go", { ask: viewer })).response.status).toBe(403);
  run.fake.steps.push(() => ({ calls: [design] }));
  const looked = await chat(run, "What is here?", { ask: viewer, mode: "ask" });
  expect(looked.response.status).toBe(200);
  expect(looked.change).toBeNull();
  expect(run.doc()).toBe(before);

  // An editor changes words, not the design.
  run.fake.steps.push(
    () => ({ calls: [design, ["set_styles", { targets: [heading.id], set: { color: "red" } }]] }),
    () => ({
      calls: [["run_command", { command: "node.setText", input: { id: heading.id, text: "New" } }]],
    }),
  );
  const edited = await chat(run, "Go", { ask: editor });
  const ended = edited.events.filter((e) => e.type === "tool" && e.status !== "running");
  expect(ended.map((event) => event.status)).toEqual(["error", "error", "done"]);
  expect(children(run.doc(), rootId)).toHaveLength(children(before, rootId).length);
  expect(subtree(run.doc(), heading.id).map((node) => node.text)).toContain("New");

  // Nobody learns the key, only an admin changes it, and a name never leaves the server.
  for (const ask of [owner, editor, viewer]) {
    const state = await (await ask("/_api/ai", {})).text();
    expect(state).not.toContain(KEY);
    expect((JSON.parse(state) as { canConfigure: boolean }).canConfigure).toBe(ask === owner);
  }
  const put = { method: "PUT", body: JSON.stringify({ provider: "custom", key: "" }) };
  expect((await editor("/_api/ai/settings", put)).status).toBe(403);
  expect((await editor("/_api/ai/models", {})).status).toBe(403);
  expect((await run.api("/_api/ai", { token: null })).status).toBe(401);
  expect(JSON.stringify(run.fake.asked)).not.toMatch(/example\.com|The editor|Olive/);

  // What an editor's assistant did is theirs or an admin's to take back.
  expect((await undo(run, edited.change, viewer)).status).toBe(403);
  expect((await undo(run, edited.change, owner)).status).toBe(200);
  expect(run.doc()).toEqual(before);
});

test("ask mode has no tool that writes", async () => {
  const run = await start();
  const { rootId } = run.home();
  const doc = run.doc();
  run.fake.steps.push(() => ({
    calls: [
      ["insert_html", { parentId: rootId, html: "<p>x</p>" }],
      ["run_command", { command: "site.update", input: { name: "x" } }],
      ["get_site_overview", {}],
    ],
  }));
  const { events, change } = await chat(run, "What is this?", { mode: "ask" });
  const ended = events.filter((event) => event.type === "tool" && event.status !== "running");
  expect(ended.map((event) => event.status)).toEqual(["error", "error", "done"]);
  expect(change).toBeNull();
  expect(run.doc()).toBe(doc);
  const names = (run.fake.asked[0]!.body.tools as { function: { name: string } }[]).map(
    (tool) => tool.function.name,
  );
  expect(names).toContain("get_site_overview");
  for (const name of ["insert_html", "run_command", "apply_changes", "set_theme"])
    expect(names).not.toContain(name);
});

test("leaving stops the work, and what was done until then can still be taken back", async () => {
  const run = await start();
  const { rootId } = run.home();
  const before = run.doc();
  run.fake.steps.push(
    () => ({ calls: [["insert_html", { parentId: rootId, html: "<h2>One</h2>" }]] }),
    () => ({ text: "Thinking", hang: true }),
    () => ({ calls: [["insert_html", { parentId: rootId, html: "<h2>Two</h2>" }]] }),
  );
  const stop = new AbortController();
  const response = await run.api("/_api/ai/chat", {
    method: "POST",
    signal: stop.signal,
    body: JSON.stringify({ messages: [{ role: "user", text: "Go" }], mode: "build" }),
  });
  const change = response.headers.get("x-ai-change");
  const reader = response.body!.getReader();
  let text = "";
  while (!text.includes("Thinking")) text += new TextDecoder().decode((await reader.read()).value);
  expect((await undo(run, change)).status).toBe(409);
  stop.abort();
  await reader.read().catch(() => {});
  await until(() => run.fake.state.dropped === 1);
  await sleep(50);
  expect(run.fake.asked).toHaveLength(2);
  expect(children(run.doc(), rootId)).toHaveLength(children(before, rootId).length + 1);
  expect((await undo(run, change)).status).toBe(200);
  expect(run.doc()).toEqual(before);
});

test("says what is wrong with the setup, never the key", async () => {
  const run = await start();
  expect(await run.put.text()).not.toContain(KEY);
  const models = await run.api("/_api/ai/models?provider=custom");
  expect(await models.json()).toEqual({ models: [{ id: "fake-1", name: "fake-1" }] });

  const wrong = { provider: "custom", key: "sk-wrong-9876543210" };
  await run.api("/_api/ai/settings", { method: "PUT", body: JSON.stringify(wrong) });
  const refused = await run.api("/_api/ai/models?provider=custom");
  expect(refused.status).toBe(502);
  const message = await refused.text();
  expect(message).toContain("did not accept the key");
  expect(message).not.toContain("9876543210");
  const { events, body } = await chat(run, "Go");
  expect(events.map((event) => event.type)).toEqual(["error", "done"]);
  expect(body).not.toContain("9876543210");

  const bad = async (path: string, method: string, input: unknown) =>
    (await run.api(path, { method, body: JSON.stringify(input) })).status;
  expect(await bad("/_api/ai/settings", "PUT", { provider: "nobody" })).toBe(400);
  expect(
    await bad("/_api/ai/settings", "PUT", { provider: "custom", baseUrl: "http://8.8.8.8" }),
  ).toBe(400);
  expect(await bad("/_api/ai/chat", "POST", { messages: [] })).toBe(400);
  expect(await bad("/_api/ai/undo", "POST", { change: "nope" })).toBe(404);
  await bad("/_api/ai/settings", "PUT", { provider: "custom", key: "", model: "" });
  await bad("/_api/ai/settings", "PUT", { provider: "openai" });
  expect(await bad("/_api/ai/chat", "POST", { messages: [{ role: "user", text: "Go" }] })).toBe(
    409,
  );
});
