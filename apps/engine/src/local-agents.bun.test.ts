import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { subtree } from "@pagestead/doc";
import { AiSettings } from "./ai-settings.ts";
import { findLocalAgents, type LocalAgent, LocalAgents } from "./local-agents.ts";
import { cleanup, isolateGit, startEngine, tempDir, until } from "./testing.ts";

const FAKE = join(import.meta.dir, "..", "test-fixtures", "fake-agent.ts");
const agent = (id: string, ...args: string[]): LocalAgent => ({
  id,
  name: `Agent ${id}`,
  command: [process.execPath, FAKE, ...args],
  signIn: "Sign in there",
});

const open: LocalAgents[] = [];
beforeAll(isolateGit);
afterAll(async () => {
  for (const agents of open) agents.close();
  await cleanup();
});

async function start() {
  const dir = await tempDir("agents");
  const localAgents = new LocalAgents([agent("one"), agent("out", "--signed-out")]);
  open.push(localAgents);
  const run = await startEngine(dir, {
    engine: { ai: new AiSettings(join(dir, ".cms", "ai.json")), localAgents },
  });
  const page = Object.values(run.site.server.doc.pages).find(({ path }) => path === "/")!;
  const ask = (
    text: string,
    more: { id?: string; chat?: string; mode?: string; signal?: AbortSignal } = {},
  ) =>
    run.api("/_api/ai/chat", {
      method: "POST",
      ...(more.signal ? { signal: more.signal } : {}),
      body: JSON.stringify({
        messages: [{ role: "user", text }],
        context: {
          pageId: page.id,
          breakpointId: "base",
          selection: [],
          mentions: [],
          images: [],
        },
        mode: more.mode ?? "build",
        agent: { id: more.id ?? "one", chat: more.chat ?? "c1" },
      }),
    });
  return { ...run, page, ask, localAgents };
}

type Event = Record<string, any>;
const parse = (text: string): Event[] =>
  text
    .split("\n\n")
    .filter((part) => part.startsWith("data: "))
    .map((part) => JSON.parse(part.slice(6)) as Event);
const said = (events: Event[]) =>
  events.map((event) => (event.type === "text" ? event.delta : "")).join("");

/** Read the stream and call back for every event as it comes. */
async function follow(response: Response, each: (event: Event) => unknown): Promise<Event[]> {
  const all: Event[] = [];
  let rest = "";
  const decoder = new TextDecoder();
  for await (const chunk of response.body!) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n\n");
    rest = parts.pop() ?? "";
    for (const event of parse(parts.join("\n\n"))) {
      all.push(event);
      await each(event);
    }
  }
  return all;
}

test("an agent on this computer builds on the site, and its reply can be taken back", async () => {
  const run = await start();
  const view = (await (await run.api("/_api/ai")).json()) as Event;
  expect(view.agents).toEqual([
    { id: "one", name: "Agent one" },
    { id: "out", name: "Agent out" },
  ]);
  const before = run.site.server.doc;
  const events = parse(await (await run.ask(`insert ${run.page.rootNodeId}`)).text());
  expect(events.filter(({ type }) => type === "error" || type === "question")).toEqual([]);
  // Its own request to use the site's tools was answered without bothering anybody.
  expect(said(events)).toBe("yes");
  expect(events.filter(({ type }) => type === "tool").at(-1)).toMatchObject({
    label: "Adding a section to the page",
    status: "done",
  });
  const words = () =>
    subtree(run.site.server.doc, run.page.rootNodeId).map((node) => node.text ?? "");
  expect(words()).toContain("From the agent");
  const back = await run.api("/_api/ai/undo", {
    method: "POST",
    body: JSON.stringify({ change: events.at(-1)!.change }),
  });
  expect(back.status).toBe(200);
  expect(run.site.server.doc).toEqual(before);
}, 20_000);

test("the agent keeps the conversation, and gets none of the Engine's keys", async () => {
  const run = await start();
  process.env.CMS_AI_TEST_KEY = "secret";
  const one = parse(await (await run.ask("hello there")).text());
  const two = parse(await (await run.ask("hello again")).text());
  delete process.env.CMS_AI_TEST_KEY;
  expect(said(one)).toBe("prompt 1, opening true, keys false");
  expect(said(two)).toBe("prompt 2, opening false, keys false");
  // Another chat is another conversation.
  const other = parse(await (await run.ask("hello you", { chat: "c2" })).text());
  expect(said(other)).toBe("prompt 1, opening true, keys false");
}, 20_000);

test("anything but the site's tools is asked about, and only an offered answer counts", async () => {
  const run = await start();
  for (const [option, answer] of [
    ["yes", "answered yes"],
    ["no", "answered no"],
    ["made-up", "answered cancelled"],
  ]) {
    const events = await follow(await run.ask("shell now"), async (event) => {
      if (event.type !== "question") return;
      expect(event.options).toHaveLength(2);
      const answered = await run.api("/_api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ id: event.id, option }),
      });
      expect(answered.status).toBe(200);
    });
    expect(said(events)).toBe(answer!);
  }
  const late = await run.api("/_api/ai/answer", {
    method: "POST",
    body: JSON.stringify({ id: "gone", option: "yes" }),
  });
  expect(late.status).toBe(404);
}, 20_000);

test("in Ask mode the agent cannot change the site", async () => {
  const run = await start();
  const before = run.site.server.doc;
  const events = parse(
    await (await run.ask(`insert ${run.page.rootNodeId}`, { mode: "ask" })).text(),
  );
  expect(events.filter(({ type }) => type === "tool").at(-1)?.status).toBe("error");
  expect(run.site.server.doc).toBe(before);
}, 20_000);

test("a stopped reply frees the agent for the next message", async () => {
  const run = await start();
  const abort = new AbortController();
  const response = await run.ask("wait please", { signal: abort.signal });
  await follow(response, (event) => {
    if (event.type === "text") abort.abort();
  }).catch(() => {});
  const next = await until(async () => {
    const events = parse(await (await run.ask("hello after")).text());
    return events.some(({ type }) => type === "error") ? undefined : events;
  });
  expect(said(next ?? [])).toBe("prompt 2, opening false, keys false");
}, 20_000);

test("who is not signed in is told where to do it", async () => {
  const run = await start();
  const events = parse(await (await run.ask("hello you", { id: "out" })).text());
  expect(events).toContainEqual({
    type: "error",
    message: "Agent out is not signed in on this computer. Sign in there, then try again.",
  });
}, 20_000);

test("only an administrator reaches the agents, and only a running agent its address", async () => {
  const run = await start();
  expect((await fetch(`${run.url}/_agent/mcp`, { method: "POST" })).status).toBe(401);
  const wrong = await fetch(`${run.url}/_agent/mcp`, {
    method: "POST",
    headers: { Authorization: "Bearer owner-token" },
  });
  expect(wrong.status).toBe(401);
  expect((await run.ask("hello you", { id: "missing" })).status).toBe(404);

  const plain = await startEngine(await tempDir("no agents"), {
    engine: { ai: new AiSettings(join(await tempDir("ai"), "ai.json")) },
  });
  expect(((await (await plain.api("/_api/ai")).json()) as Event).agents).toEqual([]);
  expect((await fetch(`${plain.url}/_agent/mcp`, { method: "POST" })).status).toBe(404);
}, 20_000);

test("only what is installed is offered", () => {
  const having = (...names: string[]) =>
    findLocalAgents((name) => (names.includes(name) ? `/bin/${name}` : null)).map(({ id }) => id);
  expect(having()).toEqual([]);
  // The adapter of these two is fetched with npx.
  expect(having("claude", "codex")).toEqual([]);
  expect(having("claude", "npx", "gemini")).toEqual(["claude", "gemini"]);
});
