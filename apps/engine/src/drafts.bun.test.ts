import { afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openRepo } from "@pagestead/git";
import { AgentKeys } from "./agents.ts";
import { withinDraft } from "./draft-routes.ts";
import { Drafts } from "./drafts.ts";
import { findBrowser } from "./look.ts";
import { openSite } from "./site.ts";
import { cleanup, isolateGit, startEngine, type TestEngine, tempDir } from "./testing.ts";

setDefaultTimeout(60_000);
beforeAll(isolateGit);
afterEach(cleanup);

type Json = Record<string, any>;

async function start(dir?: string) {
  const folder = dir ?? (await tempDir("drafts"));
  const site = await openSite(folder, { debounceMs: 30 });
  await site.close();
  let drafts: Drafts | undefined;
  // startEngine opens the site itself; the drafts have to be of that one.
  const lazy = new Proxy({} as Drafts, {
    get: (_, key) => {
      const value = Reflect.get(drafts!, key);
      return typeof value === "function" ? value.bind(drafts) : value;
    },
  });
  const engine = await startEngine(folder, {
    engine: { drafts: lazy, agents: new AgentKeys(join(folder, ".cms", "agents.json")) },
  });
  drafts = new Drafts(engine.site);
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await engine.api(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(token === undefined ? {} : { token }),
    });
    return { status: response.status, body: (await response.json()) as Json };
  };
  return { ...engine, drafts, call, dir: folder };
}

type Started = Awaited<ReturnType<typeof start>>;

const heading = (site: TestEngine["site"]) => {
  const node = Object.values(site.doc.nodes).find((each) => each.tag === "h1");
  if (!node) throw new Error("no h1");
  return node.id;
};
const words = (site: TestEngine["site"]) =>
  Object.values(site.doc.nodes).find((each) => each.parentId === heading(site))?.text;

async function newDraft({ call, drafts }: Started, name = "New look") {
  const made = await call("POST", "/_api/drafts", { name });
  expect(made.status).toBe(200);
  const id = made.body.draft.id as string;
  const site = (await drafts.siteOf(id))!;
  const run = async (command: string, input: unknown) => {
    const done = await call("POST", `/_api/commands/${command}?site=${id}`, input);
    expect(done.body.error).toBeUndefined();
    return done.body.result as Json;
  };
  return { id, site, run, preview: made.body.draft.preview as string };
}

test("a draft is a copy: the site changes only when it is merged, and that can be taken back", async () => {
  const engine = await start();
  const { site, call, dir } = engine;
  const title = words(site);
  const draft = await newDraft(engine);
  const id = heading(site);
  await draft.run("node.setText", { id, text: "Changed in the draft" });
  await draft.run("page.create", { path: "/about", title: "About" });
  await mkdir(join(draft.site.dir, "public"), { recursive: true });
  await writeFile(join(draft.site.dir, "public", "note.txt"), "hello");
  expect(words(site)).toBe(title);

  const seen = await call("GET", `/_api/drafts/${draft.id}`);
  expect(seen.body.changes).toMatchObject({
    pages: [
      { path: "/", state: "changed" },
      { path: "/about", title: "About", state: "added" },
    ],
    files: ["public/note.txt"],
    conflicts: [],
  });

  // Something else on the site in the meantime stays.
  await engine.command("page.create", { path: "/news", title: "News" });
  const merged = await call("POST", `/_api/drafts/${draft.id}/merge`, {});
  expect(merged.body).toEqual({ merged: true });
  expect(words(site)).toBe("Changed in the draft");
  expect(
    Object.values(site.doc.pages)
      .map((page) => page.path)
      .sort(),
  ).toEqual(["/", "/about", "/news"]);
  expect(await readFile(join(dir, "public", "note.txt"), "utf8")).toBe("hello");
  const repo = openRepo(dir);
  const versions = await repo.log({ limit: 5 });
  expect(versions[0]?.message.trim()).toBe("New look");
  // The page made on the site meanwhile was not saved: it is a version of its own.
  expect(versions).toHaveLength(3);
  expect((await repo.status()).clean).toBe(true);
  expect((await repo.branches()).all.some((name) => name.startsWith("draft/"))).toBe(false);
  expect(existsSync(draft.site.dir)).toBe(false);
  expect((await call("GET", "/_api/drafts")).body.drafts).toEqual([]);

  expect((await call("POST", "/_api/drafts/undo")).status).toBe(200);
  expect(words(site)).toBe(title);
  expect(Object.values(site.doc.pages).some((page) => page.path === "/news")).toBe(true);
  expect(existsSync(join(dir, "public", "note.txt"))).toBe(false);
  expect((await call("POST", "/_api/drafts/undo")).status).toBe(404);
});

test("what both changed is a conflict, and somebody says whose counts", async () => {
  const engine = await start();
  const { site, call } = engine;
  const id = heading(site);
  for (const [keep, expected] of [
    ["site", "On the site, site"],
    ["draft", "In the draft"],
  ] as const) {
    const draft = await newDraft(engine, `Keep ${keep}`);
    await draft.run("node.setText", { id, text: "In the draft" });
    await draft.run("page.create", { path: `/${keep}`, title: keep });
    await engine.command("node.setText", { id, text: `On the site, ${keep}` });
    const asked = await call("POST", `/_api/drafts/${draft.id}/merge`, {});
    expect(asked.body.merged).toBe(false);
    expect(asked.body.conflicts).toHaveLength(1);
    expect(words(site)).toBe(`On the site, ${keep}`);
    const done = await call("POST", `/_api/drafts/${draft.id}/merge`, { keep });
    expect(done.body).toEqual({ merged: true });
    expect(words(site)).toBe(expected);
    expect(Object.values(site.doc.pages).some((page) => page.path === `/${keep}`)).toBe(true);
  }
});

test("the same change on both sides is no conflict", async () => {
  const engine = await start();
  const id = heading(engine.site);
  const draft = await newDraft(engine);
  await draft.run("node.setText", { id, text: "Same" });
  await engine.command("node.setText", { id, text: "Same" });
  expect((await engine.call("POST", `/_api/drafts/${draft.id}/merge`, {})).body.merged).toBe(true);
});

test("a draft survives a restart, and one that is deleted leaves nothing behind", async () => {
  const dir = await tempDir("drafts");
  const first = await start(dir);
  const draft = await newDraft(first);
  await draft.run("node.setText", { id: heading(first.site), text: "Kept" });
  await first.drafts.close();
  const again = new Drafts(first.site);
  const site = (await again.siteOf(draft.id))!;
  expect(words(site)).toBe("Kept");
  await again.remove(draft.id);
  expect(existsSync(site.dir)).toBe(false);
  expect(await again.all()).toEqual([]);
  expect((await openRepo(dir).branches()).all).toHaveLength(1);
});

test("the preview needs only its address, and stays inside the draft", async () => {
  const engine = await start();
  const draft = await newDraft(engine);
  await draft.run("page.create", { path: "/about", title: "About" });
  await draft.run("node.insert", {
    parentId: Object.values(draft.site.doc.pages).find((page) => page.path === "/")!.rootNodeId,
    node: { tag: "a", text: "About us", props: { href: "/about" } },
  });
  const response = await fetch(`${engine.url}${draft.preview}/`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-security-policy")).toContain("sandbox");
  expect(await response.text()).toContain(`href="${draft.preview}/about"`);
  expect((await fetch(`${engine.url}${draft.preview}/about`)).status).toBe(200);
  expect((await fetch(`${engine.url}/_draft/guess/`)).status).toBe(404);
  expect((await engine.api(`/about`)).status).toBe(404);
});

test("addresses in a preview", async () => {
  const html =
    '<style>a{background:url("/uploads/a.png")}</style><img src="/uploads/b.png" srcset="/_img/400/b.webp 400w, /_img/800/b.webp 800w"><a href="https://x.example/">x</a><a href="//y.example/">y</a><script src="/_code/x.js"></script><p style="background:url(/uploads/c.png)">/not an address</p>';
  expect(await withinDraft(html, "/_draft/k")).toBe(
    '<style>a{background:url("/_draft/k/uploads/a.png")}</style><img src="/_draft/k/uploads/b.png" srcset="/_draft/k/_img/400/b.webp 400w, /_draft/k/_img/800/b.webp 800w"><a href="https://x.example/">x</a><a href="//y.example/">y</a><script src="/_code/x.js"></script><p style="background:url(/_draft/k/uploads/c.png)">/not an address</p>',
  );
});

async function mcp(engine: Started, token: string, name: string, args: Json = {}): Promise<Json> {
  const response = await engine.api("/_mcp", {
    method: "POST",
    token,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const data = /^data: (.*)$/m.exec(text)?.[1] ?? text;
  const { result } = JSON.parse(data) as Json;
  return { ...result, text: result.content.map((part: Json) => part.text ?? "").join("\n") };
}

test("an agent that is kept to drafts builds in one and hands it in", async () => {
  const engine = await start();
  const made = await engine.call("POST", "/_api/agents", { name: "Builder" });
  expect(made.body.agent.access).toBe("drafts");
  const secret = made.body.secret as string;
  const id = heading(engine.site);
  const title = words(engine.site);

  // On the site it reads and nothing else, over MCP and over the API.
  const refused = await mcp(engine, secret, "update_node", { id, text: "Mine" });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("create_draft");
  expect(refused.text).not.toContain("Do not retry");
  const command = await engine.call(
    "POST",
    "/_api/commands/node.setText",
    { id, text: "x" },
    secret,
  );
  expect(command.status).toBe(403);
  expect((await engine.call("GET", "/_api/agents", undefined, secret)).status).toBe(403);

  const created = await mcp(engine, secret, "create_draft", { name: "New heading" });
  const draft = /Created the draft ([\w-]+)\./.exec(created.text)![1]!;
  const changed = await mcp(engine, secret, "update_node", { id, text: "Mine", draft });
  expect(changed.isError).toBeFalsy();
  expect(words(engine.site)).toBe(title);
  expect((await mcp(engine, secret, "compare_draft", { draft })).text).toContain('"changed"');
  expect(
    (await mcp(engine, secret, "submit_draft", { draft, note: "A new heading." })).isError,
  ).toBeFalsy();
  // It cannot put its own work on the site.
  for (const path of [`/_api/drafts/${draft}/merge`, `/_api/drafts/${draft}/merge?site=${draft}`])
    expect((await engine.call("POST", path, {}, secret)).status).toBe(403);

  const list = await engine.call("GET", "/_api/drafts");
  expect(list.body.drafts[0]).toMatchObject({ by: "Builder", review: { note: "A new heading." } });
  await engine.call("POST", `/_api/drafts/${draft}/merge`, {});
  expect(words(engine.site)).toBe("Mine");

  expect((await engine.call("DELETE", `/_api/agents/${made.body.agent.id}`)).status).toBe(200);
  expect((await engine.call("GET", "/_api/site", undefined, secret)).status).toBe(401);
  const stored = await readFile(join(engine.dir, ".cms", "agents.json"), "utf8");
  expect(stored).not.toContain(secret);
});

test("sharing pushes the draft's branch and names the place for a pull request", async () => {
  const engine = await start();
  const remote = await tempDir("remote");
  Bun.spawnSync(["git", "init", "--bare", "-q", remote]);
  const draft = await newDraft(engine);
  await draft.run("node.setText", { id: heading(engine.site), text: "Shared" });
  expect((await engine.call("POST", `/_api/drafts/${draft.id}/share`)).status).toBe(409);
  await engine.site.repo.setRemote("origin", remote);
  const shared = await engine.call("POST", `/_api/drafts/${draft.id}/share`);
  expect(shared.body).toEqual({ branch: `draft/${draft.id}`, url: null });
  expect(
    (
      await openRepo(remote)
        .branches()
        .catch(() => ({ all: [] }))
    ).all,
  ).toBeDefined();
  const heads = Bun.spawnSync(["git", "-C", remote, "branch", "--list"]).stdout.toString();
  expect(heads).toContain(`draft/${draft.id}`);
});

test.skipIf(!findBrowser())("looking at a page finds what is wrong with it", async () => {
  const engine = await start();
  const draft = await newDraft(engine);
  const root = Object.values(draft.site.doc.pages)[0]!.rootNodeId;
  await draft.run("node.insert", {
    parentId: root,
    node: {
      tag: "p",
      text: "Pale and far too wide",
      styles: { width: "1500px", color: "#dddddd", "background-color": "#ffffff" },
    },
  });
  const seen = await mcp(engine, engine.token, "look_at_page", { draft: draft.id, widths: [390] });
  expect(seen.isError).toBeFalsy();
  expect(seen.text).toContain("scrolls sideways");
  expect(seen.text).toContain("Hard to read");
  const picture = seen.content.find((part: Json) => part.type === "image");
  expect(Buffer.from(picture.data, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
  const site = await mcp(engine, engine.token, "look_at_page", { widths: [1280] });
  expect(site.text).not.toContain("scrolls sideways");
});
