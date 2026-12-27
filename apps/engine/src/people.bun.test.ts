import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folderAssets } from "./assets.ts";
import { People } from "./people.ts";
import { cleanup, isolateGit, startEngine, type TestEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const PASSWORD = "four words in a row";
async function start(more: { sandboxPreview?: boolean } = {}) {
  const dir = await tempDir("people");
  const file = join(dir, ".cms", "people.db");
  const people = new People(file);
  const studio = await tempDir("studio");
  await writeFile(join(studio, "index.html"), "<!doctype html><title>Studio</title>");
  const run = await startEngine(dir, {
    engine: { people, studioAssets: folderAssets(studio), ...more },
  });
  return { ...run, dir, file, people };
}

const form = (run: TestEngine, path: string, fields: Record<string, string>) =>
  fetch(`${run.url}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { Origin: run.url },
    body: new URLSearchParams(fields),
  });
const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((value) => value.startsWith("cms.session_token=") && !value.includes("Max-Age=0"))
    ?.split(";")[0] ?? "";
const as = (run: TestEngine, cookie: string, path: string, method = "GET", body?: unknown) =>
  fetch(`${run.url}${path}`, {
    method,
    redirect: "manual",
    headers: { Cookie: cookie, Origin: run.url, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function setUp(run: TestEngine): Promise<string> {
  const done = await form(run, "/_auth/setup", {
    token: run.token,
    name: "Olive Owner",
    email: "Olive@Example.com",
    password: PASSWORD,
  });
  expect(done.status).toBe(303);
  return cookieOf(done);
}

async function join_(run: TestEngine, owner: string, role: string, email: string) {
  const invited = await as(run, owner, "/_api/people/invitations", "POST", { email, role });
  expect(invited.status).toBe(201);
  const { link } = (await invited.json()) as { link: string };
  const code = new URL(link, run.url).searchParams.get("code")!;
  const joined = await form(run, "/_auth/join", { code, name: `The ${role}`, password: PASSWORD });
  expect(joined.status).toBe(303);
  return { cookie: cookieOf(joined), code, link };
}

test("nobody has an account until the owner token makes one, and then only by invitation", async () => {
  const run = await start();
  // Nothing is stored for a site where nobody signs in.
  expect(existsSync(run.file)).toBe(false);
  const studio = await fetch(`${run.url}/_studio/`, { redirect: "manual" });
  expect(studio.status).toBe(303);
  expect(studio.headers.get("location")).toBe("/_auth/login");
  const first = await fetch(`${run.url}/_auth/login`);
  expect(await first.text()).toContain("Owner token");
  expect(first.headers.get("content-security-policy")).toContain("default-src 'none'");
  expect(existsSync(run.file)).toBe(false);

  const wrong = await form(run, "/_auth/setup", {
    token: "nope",
    name: "<b>Eve</b>",
    email: "eve@example.com",
    password: PASSWORD,
  });
  expect(wrong.status).toBe(403);
  // What was typed comes back escaped.
  expect(await wrong.text()).not.toContain("<b>Eve");

  const owner = await setUp(run);
  expect(owner).not.toBe("");
  const me = await (await as(run, owner, "/_api/me")).json();
  expect(me).toMatchObject({
    role: "owner",
    permissions: "*",
    person: { name: "Olive Owner", email: "olive@example.com" },
  });
  expect((await as(run, owner, "/_studio/")).status).toBe(200);

  // The token cannot make a second owner, and there is no other way in.
  const again = await form(run, "/_auth/setup", {
    token: run.token,
    name: "Eve",
    email: "eve@example.com",
    password: PASSWORD,
  });
  expect(again.headers.get("location")).toBe("/_auth/login");
  expect(await run.people.list()).toHaveLength(1);
  for (const path of ["/_auth/sign-up/email", "/api/auth/sign-up/email"])
    expect((await as(run, "", path, "POST", { email: "eve@example.com" })).status).not.toBe(200);
});

test("signing in, wrong passwords, and signing out", async () => {
  const run = await start();
  await setUp(run);
  const good = await form(run, "/_auth/login", { email: "OLIVE@example.com", password: PASSWORD });
  expect(good.status).toBe(303);
  const set = good.headers.getSetCookie().find((value) => value.startsWith("cms.session_token"))!;
  expect(set).toContain("HttpOnly");
  expect(set).toMatch(/SameSite=Strict/i);
  const cookie = cookieOf(good);
  expect((await as(run, cookie, "/_api/site")).status).toBe(200);

  // Another site's form cannot sign anybody in or out.
  const foreign = await fetch(`${run.url}/_auth/login`, {
    method: "POST",
    headers: { Origin: "https://evil.example" },
    body: new URLSearchParams({ email: "olive@example.com", password: PASSWORD }),
  });
  expect(foreign.status).toBe(403);

  await as(run, cookie, "/_auth/logout", "POST");
  expect((await as(run, cookie, "/_api/site")).status).toBe(401);

  // An address nobody has and a wrong password are answered alike.
  const texts = await Promise.all(
    ["olive@example.com", "nobody@example.com"].map(async (email) => {
      const bad = await form(run, "/_auth/login", { email, password: "not the password" });
      expect(bad.status).toBe(401);
      return (await bad.text()).replaceAll(email, "");
    }),
  );
  expect(texts[0]).toBe(texts[1]!);
  for (let i = 0; i < 4; i++)
    await form(run, "/_auth/login", { email: "olive@example.com", password: "not the password" });
  // After that not even the right one, from here.
  const blocked = await form(run, "/_auth/login", {
    email: "olive@example.com",
    password: PASSWORD,
  });
  expect(blocked.status).toBe(429);
});

test("each role can do its own work and nothing above it", async () => {
  const run = await start();
  const owner = await setUp(run);
  const { cookie: designer } = await join_(run, owner, "designer", "dee@example.com");
  const { cookie: editor, link } = await join_(run, owner, "editor", "ed@example.com");
  const { cookie: viewer } = await join_(run, owner, "viewer", "vi@example.com");
  // An invitation works once.
  expect((await fetch(`${run.url}${link}`)).status).toBe(410);

  await run.command("collection.create", {
    name: "Posts",
    fields: [{ name: "title", type: "text" }],
  });
  const post = (cookie: string) =>
    as(run, cookie, "/_api/commands/entry.create", "POST", {
      collectionId: "posts",
      values: { title: "Hello" },
    });
  const addPage = (cookie: string, path: string) =>
    as(run, cookie, "/_api/commands/page.create", "POST", { path, title: "Page" });
  const rename = (cookie: string) =>
    as(run, cookie, "/_api/commands/site.update", "POST", { name: "Mine" });
  const statuses = async (cookie: string, name: string) => [
    (await as(run, cookie, "/_api/site")).status,
    (await post(cookie)).status,
    (await addPage(cookie, `/${name}`)).status,
    (await rename(cookie)).status,
    (await as(run, cookie, "/_api/people")).status,
  ];
  expect(await statuses(owner, "owner")).toEqual([200, 200, 200, 200, 200]);
  expect(await statuses(designer, "designer")).toEqual([200, 200, 200, 403, 403]);
  expect(await statuses(editor, "editor")).toEqual([200, 200, 403, 403, 403]);
  expect(await statuses(viewer, "viewer")).toEqual([200, 403, 403, 403, 403]);

  // A picture for a page or a post is content; taking files away is not.
  const upload = (cookie: string) =>
    fetch(`${run.url}/_api/media/upload?name=dot.svg`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: run.url, "Content-Type": "application/octet-stream" },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    });
  expect((await upload(viewer)).status).toBe(403);
  const uploaded = await upload(editor);
  expect(uploaded.ok).toBe(true);
  const { file } = (await uploaded.json()) as { file: { name: string } };
  const gone = `/_api/media/files/${file.name}`;
  expect((await as(run, editor, gone, "DELETE")).status).toBe(403);
  expect((await as(run, designer, gone, "DELETE")).status).toBe(200);

  // What an editor saves is theirs in the history, and in the site's Git log.
  const saved = await as(run, editor, "/_api/git/commit", "POST", { message: "A post" });
  expect(await saved.json()).toMatchObject({
    committed: true,
    commit: { authorName: "The editor", authorEmail: "ed@example.com" },
  });
  expect((await as(run, editor, "/_api/git/push", "POST", {})).status).toBe(403);
});

test("nobody manages people above themselves, and a site keeps an owner", async () => {
  const run = await start();
  const owner = await setUp(run);
  const { cookie: admin } = await join_(run, owner, "admin", "ada@example.com");
  await join_(run, owner, "editor", "ed@example.com");
  const list = async () => (await run.people.list()) as { id: string; role: string }[];
  const idOf = async (role: string) => (await list()).find((person) => person.role === role)!.id;

  const invite = (role: string) =>
    as(run, admin, "/_api/people/invitations", "POST", { email: "x@example.com", role });
  expect((await invite("owner")).status).toBe(403);
  expect((await invite("boss")).status).toBe(400);
  expect((await invite("admin")).status).toBe(201);
  const ownerPath = `/_api/people/${await idOf("owner")}`;
  expect((await as(run, admin, ownerPath, "PATCH", { role: "viewer" })).status).toBe(403);
  expect((await as(run, admin, ownerPath, "DELETE")).status).toBe(403);
  expect((await as(run, admin, `${ownerPath}/reset`, "POST")).status).toBe(403);
  expect((await as(run, owner, ownerPath, "DELETE")).status).toBe(403);
  expect((await as(run, owner, ownerPath, "PATCH", { role: "admin" })).status).toBe(403);

  // A change of role counts from the next request; so does being removed.
  const editorPath = `/_api/people/${await idOf("editor")}`;
  expect((await as(run, admin, editorPath, "PATCH", { role: "designer" })).status).toBe(200);
  expect((await as(run, admin, editorPath, "DELETE")).status).toBe(200);
  expect((await list()).map((person) => person.role).sort()).toEqual(["admin", "owner"]);
});

test("a new password ends every session, and a link can set one", async () => {
  const run = await start();
  const owner = await setUp(run);
  const { cookie: editor } = await join_(run, owner, "editor", "ed@example.com");
  const change = (current: string) =>
    as(run, editor, "/_api/me/password", "POST", { current, next: "another good password" });
  expect((await change("wrong password")).status).toBe(403);
  const changed = await change(PASSWORD);
  expect(changed.status).toBe(200);
  expect((await as(run, editor, "/_api/site")).status).toBe(401);
  expect((await as(run, cookieOf(changed), "/_api/site")).status).toBe(200);

  const id = (await run.people.list()).find((person) => person.role === "editor")!.id;
  const reset = await as(run, owner, `/_api/people/${id}/reset`, "POST");
  const { link } = (await reset.json()) as { link: string };
  expect(await (await fetch(`${run.url}${link}`)).text()).toContain("Choose a new password");
  const code = new URL(link, run.url).searchParams.get("code")!;
  expect((await form(run, "/_auth/join", { code, password: "short" })).status).toBe(400);
  expect((await form(run, "/_auth/join", { code, password: PASSWORD })).status).toBe(303);
  expect((await as(run, cookieOf(changed), "/_api/site")).status).toBe(401);
  expect((await run.people.list()).find((person) => person.id === id)!.role).toBe("editor");
});

test("a person's open connection ends when their access changes", async () => {
  const run = await start();
  const owner = await setUp(run);
  const { cookie } = await join_(run, owner, "editor", "ed@example.com");
  const socket = new WebSocket(`${run.url.replace("http", "ws")}/_sync`, {
    headers: { Cookie: cookie },
  } as never);
  await new Promise((resolve, reject) => {
    socket.onmessage = resolve;
    socket.onerror = reject;
  });
  const closed = new Promise<number>((resolve) => {
    socket.onclose = (event) => resolve(event.code);
  });
  const id = (await run.people.list()).find((person) => person.role === "editor")!.id;
  await as(run, owner, `/_api/people/${id}`, "DELETE");
  expect(await closed).toBe(4001);
});

test("a public server sandboxes its pages only for a browser with a session", async () => {
  const run = await start({ sandboxPreview: false });
  const owner = await setUp(run);
  const visitor = await fetch(`${run.url}/`);
  expect(visitor.headers.get("content-security-policy")).not.toContain("sandbox");
  expect(visitor.headers.get("vary")).toContain("Cookie");
  const own = await as(run, owner, "/");
  expect(own.headers.get("content-security-policy")).toContain("sandbox");
  expect(own.headers.get("cache-control")).toBe("no-cache");
});

test("an HTML file in public/ is a page like the others, an uploaded one never is", async () => {
  const run = await start({ sandboxPreview: false });
  const owner = await setUp(run);
  for (const folder of ["demo", "uploads"]) {
    await mkdir(join(run.dir, "public", folder), { recursive: true });
    await writeFile(join(run.dir, "public", folder, "index.html"), "<h1>Hello</h1>");
  }
  const policy = async (path: string, cookie?: string) =>
    (cookie ? await as(run, cookie, path) : await fetch(run.url + path)).headers.get(
      "content-security-policy",
    );
  expect(await policy("/demo/index.html")).not.toContain("sandbox");
  expect(await policy("/demo/index.html", owner)).toContain("sandbox");
  for (const path of ["/uploads/index.html", "/UPLOADS/index.html", "/%75ploads/index.html"]) {
    // Where capitals make another folder, there is nothing at the second address.
    const response = await fetch(run.url + path);
    if (response.status === 404) expect(path).toContain("UPLOADS");
    else expect(response.headers.get("content-security-policy") ?? "sandbox").toContain("sandbox");
  }
  const folder = await fetch(`${run.url}/demo/?a=1`);
  expect(folder.url).toBe(`${run.url}/demo/index.html?a=1`);
  expect(await folder.text()).toContain("Hello");
});

test("the database gives nobody a working link, and accounts survive a restart", async () => {
  const run = await start();
  const owner = await setUp(run);
  const invited = await as(run, owner, "/_api/people/invitations", "POST", {
    email: "new@example.com",
    role: "editor",
  });
  const { link } = (await invited.json()) as { link: string };
  const code = new URL(link, run.url).searchParams.get("code")!;
  run.people.close();
  const stored = await Bun.file(run.file).text();
  expect(stored).not.toContain(code);
  expect(stored).not.toContain(PASSWORD);
  const again = new People(run.file);
  expect(await again.list()).toHaveLength(1);
  expect(await again.invitation(code)).toMatchObject({ email: "new@example.com" });
  expect((await again.principal(new Headers({ cookie: owner })))?.role).toBe("owner");
  again.close();
});
