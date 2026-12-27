import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folderAssets } from "./assets.ts";
import {
  cleanup,
  isolateGit,
  openSync,
  rawRequest,
  startEngine,
  tempDir,
  until,
} from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const SCOPED = { readonlyToken: "reader-token", agentToken: "agent-token" };

test("the API needs a token; a wrong one is as good as none", async () => {
  const engine = await startEngine(await tempDir());
  for (const path of ["/_api/site", "/_api/sites", "/_api/commands", "/_api/history", "/_mcp"]) {
    expect((await engine.api(path, { token: null })).status).toBe(401);
    expect((await engine.api(path, { token: "owner-tokem" })).status).toBe(401);
  }
  const denied = await engine.api("/_api/commands/page.create", {
    method: "POST",
    token: null,
    body: JSON.stringify({ path: "/x" }),
  });
  expect(denied.status).toBe(401);
  expect(denied.headers.get("www-authenticate")).toContain("Bearer");
  expect(Object.keys(engine.site.doc.pages)).toHaveLength(1);

  const ok = await engine.api("/_api/site");
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
  expect(ok.headers.get("referrer-policy")).toBe("no-referrer");
  expect(ok.headers.get("content-security-policy")).toContain("frame-ancestors");
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect((await json(ok)).role).toBe("owner");

  // The site itself is public.
  expect((await fetch(`${engine.url}/`)).status).toBe(200);
});

test("a Host header that is not this machine is rejected (DNS rebinding)", async () => {
  const engine = await startEngine(await tempDir(), {
    auth: { allowedHosts: ["studio.example.com"] },
  });
  const { port } = engine.engine;
  const get = (host: string, path = "/_api/site") =>
    rawRequest(port, `GET ${path} HTTP/1.1`, { Host: host, Authorization: "Bearer owner-token" });
  expect((await get(`127.0.0.1:${port}`)).status).toBe(200);
  expect((await get(`localhost:${port}`)).status).toBe(200);
  expect((await get("studio.example.com")).status).toBe(200);
  expect((await get("evil.example.com")).status).toBe(403);
  expect((await get(`evil.example.com:${port}`, "/")).status).toBe(403);
  expect((await get("127.0.0.1.evil.example.com")).status).toBe(403);
  expect((await get("localhost@evil.example.com")).status).toBe(403);
});

test("requests from another origin are rejected, on HTTP and on the WebSocket", async () => {
  const engine = await startEngine(await tempDir());
  const post = (origin: string | undefined) =>
    engine.api("/_api/commands/page.create", {
      method: "POST",
      headers: origin ? { Origin: origin } : {},
      body: JSON.stringify({ path: `/p${Math.random().toString(36).slice(2, 8)}` }),
    });
  expect((await post("https://evil.example.com")).status).toBe(403);
  expect((await post("null")).status).toBe(403);
  expect((await post(`http://127.0.0.1:${engine.engine.port + 1}`)).status).toBe(403);
  expect((await post(engine.url)).status).toBe(200);
  expect((await post(undefined)).status).toBe(200);

  const auth = { Authorization: "Bearer owner-token" };
  await expect(
    openSync(engine.url, { ...auth, Origin: "https://evil.example.com" }),
  ).rejects.toThrow();
  await expect(openSync(engine.url, {})).rejects.toThrow();
  const socket = await openSync(engine.url, { ...auth, Origin: engine.url });
  expect(socket.messages[0]?.type).toBe("welcome");
  socket.close();
});

test("static files cannot be used to read outside public/", async () => {
  const dir = await tempDir();
  await mkdir(join(dir, "public/img"), { recursive: true });
  await writeFile(join(dir, "public/img/dot.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  await writeFile(join(dir, "public/.secret"), "hidden");
  await writeFile(join(dir, "secret.txt"), "top secret");
  const engine = await startEngine(dir);
  const { port } = engine.engine;
  const get = (path: string) =>
    rawRequest(port, `GET ${path} HTTP/1.1`, { Host: `127.0.0.1:${port}` });

  const ok = await get("/img/dot.svg");
  expect(ok.status).toBe(200);
  expect(ok.head.toLowerCase()).toContain("content-type: image/svg+xml");
  expect(ok.head.toLowerCase()).toContain("x-content-type-options: nosniff");

  for (const path of [
    "/../secret.txt",
    "/img/../../secret.txt",
    "/%2e%2e/secret.txt",
    "/..%2fsecret.txt",
    "/img/..%5c..%5csecret.txt",
    "/img/%2e%2e/%2e%2e/secret.txt",
    "/%2e%2e/cms.config.json",
    "/../.cms/site.db",
    "/.secret",
    "/C:/Windows/win.ini",
    "/img/dot.svg%00.html",
    "//etc/passwd",
  ]) {
    const response = await get(path);
    expect([404, 308, 400]).toContain(response.status);
    expect(response.body).not.toContain("top secret");
    expect(response.body).not.toContain("hidden");
  }
});

test("a read-only token can look but not change; an agent token cannot publish", async () => {
  const engine = await startEngine(await tempDir(), { auth: SCOPED });
  const read = await engine.api("/_api/site", { token: "reader-token" });
  expect(read.status).toBe(200);
  expect((await json(read)).role).toBe("readonly");

  const write = await engine.api("/_api/commands/page.create", {
    method: "POST",
    token: "reader-token",
    body: JSON.stringify({ path: "/nope" }),
  });
  expect(write.status).toBe(403);
  expect((await json(write)).error.code).toBe("forbidden");
  expect(
    (await engine.api("/_api/git/commit", { method: "POST", token: "reader-token" })).status,
  ).toBe(403);
  expect(Object.keys(engine.site.doc.pages)).toHaveLength(1);

  const agent = await engine.api("/_api/commands/page.create", {
    method: "POST",
    token: "agent-token",
    body: JSON.stringify({ path: "/by-agent" }),
  });
  expect(agent.status).toBe(200);
  expect(
    (await engine.api("/_api/git/push", { method: "POST", token: "agent-token" })).status,
  ).toBe(403);

  // The same scoping holds on the socket.
  const socket = await openSync(engine.url, { Authorization: "Bearer reader-token" });
  socket.send({ type: "command", id: "c1", name: "page.create", input: { path: "/ws" }, ids: [] });
  expect(await socket.next((m) => m.type === "reject")).toMatchObject({
    id: "c1",
    code: "forbidden",
  });
  socket.close();
});

test("command errors map to HTTP statuses with a JSON body", async () => {
  const engine = await startEngine(await tempDir());
  const run = (name: string, body: string) =>
    engine.api(`/_api/commands/${name}`, { method: "POST", body });
  const cases: [string, string, number, string][] = [
    ["no.such", "{}", 404, "unknown_command"],
    ["page.create", '{"path":"no-slash"}', 400, "invalid_input"],
    ["page.create", "{not json", 400, "invalid_input"],
    ["page.create", '{"path":"/"}', 409, "rejected"],
    ["node.remove", '{"id":"missing"}', 409, "rejected"],
  ];
  for (const [name, body, status, code] of cases) {
    const response = await run(name, body);
    expect(response.status).toBe(status);
    expect((await json(response)).error.code).toBe(code);
  }
  const big = await run(
    "page.create",
    JSON.stringify({ path: "/big", title: "x".repeat(3_000_000) }),
  );
  expect(big.status).toBe(413);

  const list = await json(await engine.api("/_api/commands"));
  const create = list.commands.find((command: { name: string }) => command.name === "page.create");
  expect(create).toMatchObject({ permission: "design.write", destructive: false });
  expect(create.inputSchema.properties.path.type).toBe("string");
  expect(list.commands.find((c: { name: string }) => c.name === "node.remove").destructive).toBe(
    true,
  );

  const sites = await json(await engine.api("/_api/sites"));
  expect(sites.sites).toHaveLength(1);
  expect((await engine.api("/_api/site?site=other")).status).toBe(404);
  expect((await engine.api("/_api/nothing")).status).toBe(404);
});

test("the Studio signs in with a one-time link and then holds an HttpOnly cookie", async () => {
  const engine = await startEngine(await tempDir());
  const ticket = engine.auth.createTicket();
  const opened = await fetch(`${engine.url}/_auth/open?ticket=${ticket}`, { redirect: "manual" });
  expect(opened.status).toBe(303);
  expect(opened.headers.get("location")).toBe("/_studio/");
  const cookie = opened.headers.get("set-cookie") ?? "";
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  expect(cookie).not.toContain("owner-token");
  const session = cookie.split(";")[0]!;

  expect((await fetch(`${engine.url}/_api/site`, { headers: { Cookie: session } })).status).toBe(
    200,
  );
  const socket = await openSync(engine.url, { Cookie: session, Origin: engine.url });
  socket.close();
  // Used once, gone.
  expect(
    (await fetch(`${engine.url}/_auth/open?ticket=${ticket}`, { redirect: "manual" })).status,
  ).toBe(401);
  expect(
    (await fetch(`${engine.url}/_api/site`, { headers: { Cookie: "cms_session=guess" } })).status,
  ).toBe(401);

  // The other way in: a shell that knows the token trades it for a cookie.
  const traded = await engine.api("/_auth/session", { method: "POST" });
  expect(traded.status).toBe(200);
  expect(traded.headers.get("set-cookie")).toContain("HttpOnly");
  expect((await engine.api("/_auth/session", { method: "POST", token: null })).status).toBe(401);
  // A cookie alone cannot mint more sessions.
  expect(
    (await fetch(`${engine.url}/_auth/session`, { method: "POST", headers: { Cookie: session } }))
      .status,
  ).toBe(401);
});

test("Studio and canvas: a clear 503 without a build, isolation headers with one", async () => {
  const bare = await startEngine(await tempDir());
  const missing = await fetch(`${bare.url}/_studio/`);
  expect(missing.status).toBe(503);
  expect(await missing.text()).toContain("bun run --cwd apps/editor build");
  expect((await fetch(`${bare.url}/_canvas/`)).status).toBe(503);

  const studio = await tempDir("studio");
  const canvas = await tempDir("canvas");
  await mkdir(join(studio, "assets"));
  await writeFile(join(studio, "index.html"), "<!doctype html><title>Studio</title>");
  await writeFile(join(studio, "assets/app-abc123.js"), "console.log(1)");
  await writeFile(join(canvas, "index.html"), "<!doctype html><title>Canvas</title>");
  await writeFile(join(canvas, "canvas.js"), "console.log(2)");
  const engine = await startEngine(await tempDir(), {
    engine: { studioAssets: folderAssets(studio), canvasAssets: folderAssets(canvas) },
  });

  const shell = await fetch(`${engine.url}/_studio/`);
  expect(await shell.text()).toContain("Studio");
  expect(shell.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  // Any address inside the Studio that is not a file is the app itself.
  expect(await (await fetch(`${engine.url}/_studio/pages/about`)).text()).toContain("Studio");
  const script = await fetch(`${engine.url}/_studio/assets/app-abc123.js`);
  expect(script.headers.get("content-type")).toContain("text/javascript");
  expect(script.headers.get("cache-control")).toContain("immutable");
  expect((await fetch(`${engine.url}/_studio/assets/missing.js`)).status).toBe(404);
  expect((await fetch(`${engine.url}/_studio`, { redirect: "manual" })).status).toBe(308);

  const frame = await fetch(`${engine.url}/_canvas/`);
  expect(await frame.text()).toContain("Canvas");
  const policy = frame.headers.get("content-security-policy") ?? "";
  expect(policy).toContain("sandbox allow-scripts;");
  expect(policy).not.toContain("allow-same-origin");
  expect(policy).toContain("connect-src 'none'");
  expect(
    (await fetch(`${engine.url}/_canvas/canvas.js`)).headers.get("access-control-allow-origin"),
  ).toBe("*");
});

test("pages are served at clean URLs, with a 404 page", async () => {
  const engine = await startEngine(await tempDir());
  await engine.command("page.create", { path: "/about", title: "About us" });
  const about = await fetch(`${engine.url}/about`);
  expect(about.status).toBe(200);
  expect(about.headers.get("content-type")).toBe("text/html; charset=utf-8");
  const html = await about.text();
  expect(html).toContain("<title>About us</title>");
  expect(html).not.toContain("data-n");
  // Site pages may hold scripts; they must not run with the Studio's session.
  expect(about.headers.get("content-security-policy")).toContain("sandbox");

  const slash = await fetch(`${engine.url}/about/?x=1`, { redirect: "manual" });
  expect(slash.status).toBe(308);
  expect(slash.headers.get("location")).toBe("/about?x=1");
  expect(
    (await fetch(`${engine.url}//evil.example.com/`, { redirect: "manual" })).headers.get(
      "location",
    ),
  ).not.toStartWith("//");

  const missing = await fetch(`${engine.url}/nope`);
  expect(missing.status).toBe(404);
  expect(await missing.text()).toContain("Page not found");
  expect((await fetch(`${engine.url}/about`, { method: "POST" })).status).toBe(405);
  expect((await fetch(`${engine.url}/about`, { method: "HEAD" })).status).toBe(200);

  await engine.command("page.create", { path: "/404", title: "Lost" });
  expect(await (await fetch(`${engine.url}/nope`)).text()).toContain("<title>Lost</title>");
});

test("Save version commits with a drafted message and credits the agent", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  expect(await json(await engine.api("/_api/git/status"))).toEqual({ isRepo: false });

  const first = await json(await engine.api("/_api/git/commit", { method: "POST" }));
  expect(first.committed).toBe(true);
  expect(first.commit.coAuthors).toEqual([]);

  // A person and an agent both work on the site.
  await engine.command("page.create", { path: "/about", title: "About" });
  const root = Object.values(engine.site.doc.pages).find((page) => page.path === "/")!.rootNodeId;
  const byAgent = await engine.api("/_api/commands/node.insert", {
    method: "POST",
    token: "agent-token",
    body: JSON.stringify({ parentId: root, node: { tag: "section", text: "Made by the agent" } }),
  });
  expect(byAgent.status).toBe(200);

  // Crediting agents is a site setting, and this site has turned it on.
  await engine.command("site.update", { set: { agentCredit: { enabled: true } } });
  const saved = await json(await engine.api("/_api/git/commit", { method: "POST" }));
  expect(saved.committed).toBe(true);
  expect(saved.commit.message).toContain("About");
  expect(saved.commit.message).toContain("add <section>");
  expect(saved.commit.message).toContain("Co-authored-by: Agent <agent@agents.localhost>");
  expect(saved.commit.coAuthors).toEqual(["Agent <agent@agents.localhost>"]);
  expect(saved.commit.authorName).toBe("Test Person");

  const log = await json(await engine.api("/_api/git/log"));
  expect(log.commits).toHaveLength(2);
  expect(log.commits[0].hash).toBe(saved.commit.hash);
  const status = await json(await engine.api("/_api/git/status"));
  expect(status).toMatchObject({ isRepo: true, clean: true });
  // The working database stays out of the repo.
  expect(await engine.site.repo.readFileAt("HEAD", ".cms/site.db")).toBeNull();
  expect(await engine.site.repo.readFileAt("HEAD", "pages/about.page.html")).toContain("About");

  const again = await engine.api("/_api/git/commit", { method: "POST" });
  expect(again.status).toBe(200);
  expect(await json(again)).toMatchObject({ committed: false, reason: "nothing_to_commit" });
  expect((await json(await engine.api("/_api/git/log"))).commits).toHaveLength(2);

  // The next version is described by what happened after this one, and by a person only.
  await engine.command("page.create", { path: "/contact", title: "Contact" });
  const third = await json(
    await engine.api("/_api/git/commit", { method: "POST", body: JSON.stringify({}) }),
  );
  expect(third.commit.message).toContain("Contact");
  expect(third.commit.message).not.toContain("About");
  expect(third.commit.coAuthors).toEqual([]);

  const history = await json(await engine.api("/_api/history?actorKind=agent"));
  expect(history.entries).toHaveLength(1);
  expect(history.entries[0].tx.command).toBe("node.insert");

  // Nowhere to push to: a git error with a status and a code, not a crash.
  const push = await engine.api("/_api/git/push", { method: "POST" });
  expect(push.status).toBeGreaterThanOrEqual(400);
  expect((await json(push)).error.code).toStartWith("git_");
});

test("agents are credited on a version only when the site's settings say so", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  await engine.api("/_api/git/commit", { method: "POST" });
  const root = Object.values(engine.site.doc.pages).find((page) => page.path === "/")!.rootNodeId;
  const agentAdds = async (text: string) => {
    const response = await engine.api("/_api/commands/node.insert", {
      method: "POST",
      token: "agent-token",
      body: JSON.stringify({ parentId: root, node: { tag: "p", text } }),
    });
    expect(response.status).toBe(200);
  };
  const save = async (message?: string) => {
    const saved = await json(
      await engine.api("/_api/git/commit", {
        method: "POST",
        body: JSON.stringify(message === undefined ? {} : { message }),
      }),
    );
    expect(saved.committed).toBe(true);
    return saved.commit as { message: string; coAuthors: string[] };
  };

  // Off by default: an agent's work is saved with no trailer.
  await agentAdds("one");
  const plain = await save();
  expect(plain.coAuthors).toEqual([]);
  expect(plain.message).not.toContain("Co-authored-by");

  // On, with an identity: that one line, whichever agent it was.
  await engine.command("site.update", {
    set: { agentCredit: { enabled: true, name: "Site Robot", email: "robot@example.test" } },
  });
  await agentAdds("two");
  const credited = await save();
  expect(credited.coAuthors).toEqual(["Site Robot <robot@example.test>"]);
  expect(credited.message).toContain("Co-authored-by: Site Robot <robot@example.test>");
  expect(credited.message).not.toContain("agents.localhost");
  // The setting is a line of the site's own config file, like any other.
  await engine.site.flush();
  const config = JSON.parse(await readFile(join(dir, "cms.config.json"), "utf8"));
  expect(config.settings.agentCredit).toEqual({
    enabled: true,
    name: "Site Robot",
    email: "robot@example.test",
  });

  // A message the person wrote is credited the same way.
  await agentAdds("three");
  expect((await save("Add a third line")).coAuthors).toEqual(["Site Robot <robot@example.test>"]);

  // A version with no agent work in it names no agent.
  await engine.command("page.create", { path: "/people", title: "People" });
  expect((await save()).coAuthors).toEqual([]);

  // An agent cannot turn the setting on for itself: site settings need `admin`.
  const selfCredit = await engine.api("/_api/commands/site.update", {
    method: "POST",
    token: "agent-token",
    body: JSON.stringify({
      set: { agentCredit: { enabled: true, name: "Me", email: "me@x.test" } },
    }),
  });
  expect(selfCredit.status).toBe(403);

  // Off again: no trailer, whatever identity is still written down.
  await engine.command("site.update", {
    set: { agentCredit: { enabled: false, name: "Site Robot", email: "robot@example.test" } },
  });
  await agentAdds("four");
  expect((await save()).coAuthors).toEqual([]);
  await engine.command("site.update", { unset: ["agentCredit"] });
  await agentAdds("five");
  expect((await save()).message).not.toContain("Co-authored-by");
});

test("pulling brings another clone's commit into the live document", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { site: { watch: false } });
  await engine.api("/_api/git/commit", { method: "POST" });

  const { $ } = await import("bun");
  const remote = await tempDir("remote");
  const other = await tempDir("other");
  await $`git clone --quiet --bare ${dir} ${join(remote, "site.git")}`.quiet();
  await $`git clone --quiet ${join(remote, "site.git")} ${join(other, "work")}`.quiet();
  const work = join(other, "work");
  const page = join(work, "pages/index.page.html");
  await writeFile(
    page,
    (await readFile(page, "utf8")).replace(/<h1([^>]*)>[^<]*</, "<h1$1>Pulled<"),
  );
  await $`git -C ${work} commit --quiet -am "Edit elsewhere"`.quiet();
  await $`git -C ${work} push --quiet`.quiet();
  await engine.site.repo.setRemote("origin", join(remote, "site.git"));

  const pulled = await json(
    await engine.api("/_api/git/pull", {
      method: "POST",
      body: JSON.stringify({ branch: "main" }),
    }),
  );
  expect(pulled).toMatchObject({ updated: true, conflicts: [], problems: [] });
  expect(JSON.stringify(engine.site.doc.nodes)).toContain("Pulled");
  const [latest] = await engine.site.store.history({ limit: 1 });
  expect(latest?.tx.command).toBe("files.sync");
});

test("MCP over HTTP: initialize, list tools, insert_html, and the section is in the file", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const reply = async (response: Response): Promise<any> => {
    const body = await response.text();
    if (!response.headers.get("content-type")?.includes("text/event-stream"))
      return JSON.parse(body);
    const data = body
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    return JSON.parse(data[data.length - 1]!);
  };
  const post = (body: unknown, extra: Record<string, string> = {}) =>
    engine.api("/_mcp", {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });

  const init = await reply(
    await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "agent-1", version: "1" },
      },
    }),
  );
  expect(init.result.serverInfo.name).toBe("pagestead");
  const version = { "mcp-protocol-version": init.result.protocolVersion as string };

  const list = await reply(await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, version));
  const names = list.result.tools.map((tool: { name: string }) => tool.name);
  expect(names).toContain("insert_html");
  expect(names).toContain("get_site_overview");

  const root = Object.values(engine.site.doc.pages)[0]!.rootNodeId;
  const called = await reply(
    await post(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "insert_html",
          arguments: {
            parentId: root,
            html: '<section id="pricing" style="padding: 48px"><h2>Pricing plans</h2><p>From $9</p></section>',
          },
        },
      },
      version,
    ),
  );
  expect(called.result.isError).toBeFalsy();

  await until(async () =>
    (await readFile(join(dir, "pages/index.page.html"), "utf8")).includes("Pricing plans"),
  );
  const html = await readFile(join(dir, "pages/index.page.html"), "utf8");
  expect(html).toMatch(/<section[^>]*id="pricing"/);
  expect(await readFile(join(dir, "pages/index.page.css"), "utf8")).toContain("padding: 48px");
  // What came in over MCP is recorded as an agent's work.
  await engine.site.flush();
  const [latest] = await engine.site.store.history({ limit: 1 });
  expect(latest?.tx.actor).toMatchObject({ kind: "agent", id: "mcp" });

  // A read-only caller gets a tool error and nothing changes.
  const scoped = await startEngine(await tempDir(), { auth: SCOPED });
  const scopedRoot = Object.values(scoped.site.doc.pages)[0]!.rootNodeId;
  const seq = scoped.site.server.seq;
  const refused = await reply(
    await scoped.api("/_mcp", {
      method: "POST",
      token: "reader-token",
      headers: { ...headers, ...version },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "insert_html", arguments: { parentId: scopedRoot, html: "<p>no</p>" } },
      }),
    }),
  );
  expect(refused.result.isError).toBe(true);
  expect(scoped.site.server.seq).toBe(seq);
});
