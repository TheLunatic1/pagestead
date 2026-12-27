import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SESSION_COOKIE } from "./auth.ts";
import { MAX_ITEM_BYTES } from "./library.ts";
import { cleanup, isolateGit, rawRequest, startEngine, tempDir, until } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const SCOPED = { readonlyToken: "reader-token", agentToken: "agent-token" };
const put = (body: unknown, token?: string) => ({
  method: "PUT",
  body: JSON.stringify(body),
  ...(token === undefined ? {} : { token }),
});

const HERO = {
  name: "Hero",
  category: "Sections",
  node: {
    tag: "section",
    styles: { padding: "40px", background: "#fff" },
    props: { id: "hero", "aria-label": "Intro" },
    children: [
      { tag: "h1", text: "Title" },
      { tag: "a", props: { href: "/start" }, text: "Start" },
    ],
  },
};

test("the site library: items are files in the repo, saved in one stable form", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  expect(await json(await engine.api("/_api/library"))).toEqual({ items: [], hidden: [] });

  const saved = await engine.api("/_api/library/items/hero-1", put(HERO));
  expect(saved.status).toBe(200);
  const { item } = await json(saved);
  expect(item).toMatchObject({ id: "hero-1", ...HERO });
  expect(typeof item.createdAt).toBe("number");

  const file = join(dir, "library", "hero-1.json");
  const text = await readFile(file, "utf8");
  expect(text.endsWith("}\n")).toBe(true);
  expect(text).not.toContain("\r");
  expect(JSON.parse(text)).toEqual({
    version: 1,
    name: "Hero",
    category: "Sections",
    createdAt: item.createdAt,
    node: HERO.node,
  });
  // Map keys are sorted and fields come in a fixed order, so the same item sent with its
  // keys in another order is the same file, byte for byte.
  expect(text.indexOf('"aria-label"')).toBeLessThan(text.indexOf('"id"'));
  expect(text.indexOf('"background"')).toBeLessThan(text.indexOf('"padding"'));
  const shuffled = {
    node: {
      children: HERO.node.children,
      props: { "aria-label": "Intro", id: "hero" },
      styles: { background: "#fff", padding: "40px" },
      tag: "section",
    },
    category: "Sections",
    name: "Hero",
  };
  expect((await engine.api("/_api/library/items/hero-1", put(shuffled))).status).toBe(200);
  expect(await readFile(file, "utf8")).toBe(text);

  // Saving again keeps the creation time; a second item is listed after the first.
  await engine.api("/_api/library/items/hero-1", put({ ...HERO, name: "Hero (wide)" }));
  await engine.api(
    "/_api/library/items/Button_2",
    put({ ...HERO, name: "Button", category: "Buttons" }),
  );
  const listed = await json(await engine.api("/_api/library", { token: "reader-token" }));
  expect(listed.items.map((entry: any) => [entry.id, entry.name])).toEqual([
    ["hero-1", "Hero (wide)"],
    ["Button_2", "Button"],
  ]);
  expect(listed.items[0].createdAt).toBe(item.createdAt);
  expect(listed.items[0].node).toEqual(HERO.node);

  // An item is a template, not content: the document and its history did not move.
  expect(
    (await json(await engine.api("/_api/history"))).entries.every(
      (e: any) => e.tx.command !== "batch",
    ),
  ).toBe(true);
  expect(engine.site.problems).toEqual([]);

  // A file put there by hand (or by git) is in the library at the next look, and one
  // that is not an item is reported without hiding the rest.
  await writeFile(join(dir, "library", "by-hand.json"), text);
  await writeFile(join(dir, "library", "broken.json"), "{ not json");
  await writeFile(join(dir, "library", "notes.txt"), "ignored");
  const again = await json(await engine.api("/_api/library"));
  expect(again.items.map((entry: any) => entry.id).sort()).toEqual([
    "Button_2",
    "by-hand",
    "hero-1",
  ]);
  expect(engine.site.problems).toMatchObject([
    { kind: "library", file: "library/broken.json", message: "this file is not valid JSON" },
  ]);

  expect((await engine.api("/_api/library/items/hero-1", { method: "DELETE" })).status).toBe(200);
  expect((await engine.api("/_api/library/items/hero-1", { method: "DELETE" })).status).toBe(404);
  expect((await readdir(join(dir, "library"))).sort()).toEqual([
    "Button_2.json",
    "broken.json",
    "by-hand.json",
    "notes.txt",
  ]);
});

test("the site library refuses what is not an item, and can never write outside library/", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  await writeFile(join(dir, "outside.json"), "keep");

  for (const id of [
    "..%2Foutside",
    "..%5Coutside",
    "%2E%2E",
    "a%2Fb",
    "a.b",
    ".hidden",
    "-dash",
    "nul",
    "COM1",
    "a b",
    "x".repeat(65),
    "caf%C3%A9",
  ]) {
    const response = await engine.api(`/_api/library/items/${id}`, put(HERO));
    expect([400, 404]).toContain(response.status);
    expect([400, 404]).toContain(
      (await engine.api(`/_api/library/items/${id}`, { method: "DELETE" })).status,
    );
  }
  // What a normalising client would do with dots is refused when sent as written.
  const raw = await rawRequest(
    engine.engine.port,
    "PUT /_api/library/items/../../outside HTTP/1.1",
    {
      Host: `127.0.0.1:${engine.engine.port}`,
      Authorization: "Bearer owner-token",
      "Content-Length": "2",
    },
  );
  expect([400, 404, 405]).toContain(raw.status);
  expect(await readFile(join(dir, "outside.json"), "utf8")).toBe("keep");
  expect(await readdir(dir)).not.toContain("library");

  const bad = async (body: unknown) =>
    (await engine.api("/_api/library/items/x", put(body))).status;
  expect(await bad({ name: "", category: "c", node: { tag: "p" } })).toBe(400);
  expect(await bad({ name: "n", category: "c" })).toBe(400);
  expect(await bad({ name: "n", category: "c", node: { tag: "p", classes: ["not an id"] } })).toBe(
    400,
  );
  expect(await bad({ name: "n", category: "c", node: { tag: "p" }, extra: true })).toBe(400);
  expect(await bad({ name: "n", category: "c", node: { kind: "nonsense" } })).toBe(400);
  const big = await engine.api(
    "/_api/library/items/big",
    put({ name: "n", category: "c", node: { tag: "p", text: "x".repeat(MAX_ITEM_BYTES) } }),
  );
  expect(big.status).toBe(413);
  expect((await json(big)).error.code).toBe("too_large");
  expect(await readdir(dir)).not.toContain("library");

  // The same name in another case would be the same file on Windows and macOS.
  expect((await engine.api("/_api/library/items/Card", put(HERO))).status).toBe(200);
  const twin = await engine.api("/_api/library/items/card", put(HERO));
  expect(twin.status).toBe(409);
  expect((await json(twin)).error.code).toBe("name_taken");

  // Reading is for anyone who may read; changing needs design.write.
  expect((await engine.api("/_api/library", { token: null })).status).toBe(401);
  expect((await engine.api("/_api/library/items/r", put(HERO, "reader-token"))).status).toBe(403);
  expect(
    (await engine.api("/_api/library/items/Card", { method: "DELETE", token: "reader-token" }))
      .status,
  ).toBe(403);
  expect(
    (await engine.api("/_api/library/hidden", put({ hidden: [] }, "reader-token"))).status,
  ).toBe(403);
  expect((await engine.api("/_api/library/items/a", put(HERO, "agent-token"))).status).toBe(200);
});

test("hidden built-in items are a site setting: in cms.config.json, in the history, undoable", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const set = await engine.api(
    "/_api/library/hidden",
    put({ hidden: ["hero-split", "button-ghost", "hero-split"] }, "agent-token"),
  );
  expect(set.status).toBe(200);
  expect(await json(set)).toEqual({ hidden: ["button-ghost", "hero-split"] });
  expect((await json(await engine.api("/_api/library"))).hidden).toEqual([
    "button-ghost",
    "hero-split",
  ]);
  expect(engine.site.doc.site.site?.settings.libraryHidden).toEqual(["button-ghost", "hero-split"]);
  await engine.site.flush();
  const config = JSON.parse(await readFile(join(dir, "cms.config.json"), "utf8"));
  expect(config.settings.libraryHidden).toEqual(["button-ghost", "hero-split"]);

  // It went through the command layer as the caller, so the Studio can undo it.
  const { entries } = await json(await engine.api("/_api/history?limit=1"));
  expect(entries[0].tx).toMatchObject({ command: "site.update", actor: { kind: "agent" } });
  const seq = engine.site.server.seq;
  // The same list again changes nothing and writes no history.
  await engine.api("/_api/library/hidden", put({ hidden: ["hero-split", "button-ghost"] }));
  expect(engine.site.server.seq).toBe(seq);

  // The agent token has no admin permission: it can hide items, not rename the site.
  const rename = await engine.api("/_api/commands/site.update", {
    method: "POST",
    token: "agent-token",
    body: JSON.stringify({ name: "Mine now" }),
  });
  expect(rename.status).toBe(403);

  expect(await json(await engine.api("/_api/library/hidden", put({ hidden: [] })))).toEqual({
    hidden: [],
  });
  expect(engine.site.doc.site.site?.settings).not.toHaveProperty("libraryHidden");
  // Edited in the file by hand, it is what the API reports.
  await engine.site.flush();
  config.settings = { libraryHidden: ["b", 3, "a"] };
  await writeFile(join(dir, "cms.config.json"), `${JSON.stringify(config, null, 2)}\n`);
  await until(async () => (await json(await engine.api("/_api/library"))).hidden.length === 2);
  expect((await json(await engine.api("/_api/library"))).hidden).toEqual(["a", "b"]);

  expect((await engine.api("/_api/library/hidden", put({ hidden: "all" }))).status).toBe(400);
  expect((await engine.api("/_api/library/hidden", put({}))).status).toBe(400);
});

test("git: the drafted message, the remotes, and setting origin", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const root = Object.values(engine.site.doc.pages)[0]!.rootNodeId;
  await engine.command("node.insert", { parentId: root, node: { tag: "h2", text: "Pricing" } });

  const draft = await json(await engine.api("/_api/git/draft", { token: "reader-token" }));
  expect(typeof draft.subject).toBe("string");
  expect(draft.subject.length).toBeGreaterThan(0);
  expect(typeof draft.body).toBe("string");
  expect(Object.keys(draft).sort()).toEqual(["body", "subject"]);
  // It is the message "Save version" uses when none is given.
  const commit = await json(await engine.api("/_api/git/commit", { method: "POST" }));
  expect(commit.commit.message.split("\n")[0]).toBe(draft.subject);

  expect(await json(await engine.api("/_api/git/remotes"))).toEqual({ remotes: [] });
  const bare = join(await tempDir("remote"), "site.git").replaceAll("\\", "/");
  const set = await engine.api(
    "/_api/git/remote",
    put({ url: `file:///${bare.replace(/^\//, "")}` }),
  );
  expect(set.status).toBe(200);
  expect((await json(set)).remotes).toEqual([
    { name: "origin", url: `file:///${bare.replace(/^\//, "")}` },
  ]);
  // Replacing it is the same call; a credential in the URL is never shown again.
  await engine.api("/_api/git/remote", put({ url: "https://user:s3cret@example.com/site.git" }));
  const shown = await json(await engine.api("/_api/git/remotes", { token: "reader-token" }));
  expect(shown.remotes).toEqual([{ name: "origin", url: "https://example.com/site.git" }]);
  expect(JSON.stringify(await json(await engine.api("/_api/git/status")))).not.toContain("s3cret");

  // Transports that run a program are refused by @pagestead/git, as are empty bodies.
  for (const url of ["ext::sh -c id", "--upload-pack=x", ""]) {
    const refused = await engine.api("/_api/git/remote", put({ url }));
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
  }
  expect((await engine.api("/_api/git/remote", put({}))).status).toBe(400);
  expect(
    (await engine.api("/_api/git/remote", put({ url: "https://example.com/x.git" }, "agent-token")))
      .status,
  ).toBe(403);
  expect(
    (
      await engine.api(
        "/_api/git/remote",
        put({ url: "https://example.com/x.git" }, "reader-token"),
      )
    ).status,
  ).toBe(403);
});

test("a folder that is not a repo yet: remotes are empty, and setting origin makes it one", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  expect(await json(await engine.api("/_api/git/remotes"))).toEqual({ remotes: [] });
  expect((await json(await engine.api("/_api/git/draft"))).subject).toBeTruthy();
  const set = await engine.api("/_api/git/remote", put({ url: "https://example.com/site.git" }));
  expect(set.status).toBe(200);
  expect((await json(await engine.api("/_api/git/status"))).isRepo).toBe(true);
});

test("POST /_auth/ticket: the owner token buys one short-lived sign-in, nothing else does", async () => {
  const engine = await startEngine(await tempDir(), { auth: SCOPED });
  const post = (headers: Record<string, string>) =>
    fetch(`${engine.url}/_auth/ticket`, { method: "POST", headers });

  expect((await post({})).status).toBe(401);
  expect((await post({ Authorization: "Bearer nope" })).status).toBe(401);
  expect((await post({ Authorization: "Bearer reader-token" })).status).toBe(403);
  expect((await post({ Authorization: "Bearer agent-token" })).status).toBe(403);
  expect((await fetch(`${engine.url}/_auth/ticket`)).status).toBe(404);

  const response = await post({ Authorization: "Bearer owner-token" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { ticket } = await json(response);
  expect(ticket).toMatch(/^[A-Za-z0-9_-]{40,}$/);

  const open = await fetch(`${engine.url}/_auth/open?ticket=${ticket}`, { redirect: "manual" });
  expect(open.status).toBe(303);
  expect(open.headers.get("location")).toBe("/_studio/");
  const cookie = open.headers.get("set-cookie")!;
  expect(cookie).toContain(`${SESSION_COOKIE}=`);
  expect(cookie).toContain("HttpOnly");
  // Once.
  expect(
    (await fetch(`${engine.url}/_auth/open?ticket=${ticket}`, { redirect: "manual" })).status,
  ).toBe(401);
  // The session it gave works for the API, and cannot mint further tickets.
  const session = cookie.split(";")[0]!;
  expect((await fetch(`${engine.url}/_api/site`, { headers: { Cookie: session } })).status).toBe(
    200,
  );
  expect((await post({ Cookie: session })).status).toBe(401);
  // A page on another site cannot ask either, token or not.
  expect(
    (await post({ Authorization: "Bearer owner-token", Origin: "https://evil.example" })).status,
  ).toBe(403);

  // Short-lived: an unredeemed ticket is dead after a minute.
  const stale = engine.auth.createTicket(-1);
  expect(engine.auth.redeemTicket(stale)).toBeUndefined();
  const real = Date.now;
  try {
    const later = (await json(await post({ Authorization: "Bearer owner-token" }))).ticket;
    Date.now = () => real() + 61_000;
    expect(engine.auth.redeemTicket(later)).toBeUndefined();
  } finally {
    Date.now = real;
  }
});

test("GET /_health answers anyone, under any host name, and tells them nothing", async () => {
  const engine = await startEngine(await tempDir());
  const response = await fetch(`${engine.url}/_health`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  // A probe addresses the container by an address the site was never told about.
  const probe = await rawRequest(engine.engine.port, "GET /_health HTTP/1.1", {
    Host: "10.0.0.7:3000",
  });
  expect(probe.status).toBe(200);
  expect(probe.body).toContain('{"status":"ok"}');
  const page = await rawRequest(engine.engine.port, "GET / HTTP/1.1", { Host: "10.0.0.7:3000" });
  expect(page.status).toBe(403);
  expect((await fetch(`${engine.url}/_health`, { method: "POST" })).status).toBe(404);
});

test("X-Forwarded-* is believed only when the Engine was told it sits behind a proxy", async () => {
  const signIn = async (trustProxy: boolean) => {
    const lines: string[] = [];
    const engine = await startEngine(await tempDir(), {
      engine: { trustProxy, requestLog: (line) => lines.push(line) },
    });
    const response = await fetch(`${engine.url}/_auth/session`, {
      method: "POST",
      headers: {
        Authorization: "Bearer owner-token",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": "203.0.113.9, 198.51.100.4",
      },
    });
    const entry = JSON.parse(lines.at(-1)!) as { ip: string; path: string; status: number };
    return { cookie: response.headers.get("set-cookie")!, entry };
  };
  const direct = await signIn(false);
  expect(direct.cookie).not.toContain("Secure");
  expect(["127.0.0.1", "::1", "::ffff:127.0.0.1"]).toContain(direct.entry.ip);
  expect(direct.entry).toMatchObject({ path: "/_auth/session", status: 200 });

  const proxied = await signIn(true);
  expect(proxied.cookie).toContain("; Secure");
  // The address the nearest proxy added, not one the client could have written itself.
  expect(proxied.entry.ip).toBe("198.51.100.4");
});

test("the library folder is not watched: writing an item starts no file sync", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const seq = engine.site.server.seq;
  await mkdir(join(dir, "library"), { recursive: true });
  for (let n = 0; n < 5; n++) await engine.api(`/_api/library/items/item-${n}`, put(HERO));
  await new Promise((done) => setTimeout(done, 400));
  await engine.site.flush();
  expect(engine.site.server.seq).toBe(seq);
  expect(engine.site.problems).toEqual([]);
});

test("the site overview counts classes and base element styles apart", async () => {
  const engine = await startEngine(await tempDir());
  await engine.command("class.create", { name: "card", declarations: { padding: "8px" } });
  await engine.command("baseStyle.set", { tag: "h1", declarations: { "font-size": "48px" } });
  await engine.command("baseStyle.set", { tag: "p", declarations: { margin: "0" } });
  const { counts } = await json(await engine.api("/_api/site"));
  expect(counts.classes).toBe(1);
  expect(counts.baseStyles).toBe(2);
});
