import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { build as buildSite } from "./build/index.ts";
import { writeAtomic } from "./files.ts";
import { Functions } from "./functions/index.ts";
import type { Mail } from "./mail.ts";
import { Members } from "./members.ts";
import { People } from "./people.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

async function open(
  options: { mail?: boolean; studio?: boolean; files?: Record<string, string> } = {},
) {
  const dir = await tempDir("members");
  for (const [path, text] of Object.entries(options.files ?? {}))
    await writeAtomic(join(dir, path), text);
  const members = new Members(join(dir, ".cms", "members.db"));
  const mails: Mail[] = [];
  let functions: Functions | undefined;
  const run = await startEngine(dir, {
    ...(options.files
      ? {
          withSite: (site) => {
            functions = new Functions(site, { trusted: true });
            return { functions };
          },
        }
      : {}),
    engine: {
      members,
      sandboxPreview: false,
      siteUrl: "https://club.example",
      ...(options.studio ? { people: new People(join(dir, ".cms", "people.db")) } : {}),
      ...(options.mail
        ? {
            sendMail: async (mail: Mail) => {
              mails.push(mail);
            },
          }
        : {}),
    },
  });
  await functions?.ready;
  const page = async (path: string, title: string, meta = {}) => {
    const { pageId, rootNodeId } = await run.command<{ pageId: string; rootNodeId: string }>(
      "page.create",
      { path, title },
    );
    if (Object.keys(meta).length > 0) await run.command("page.update", { id: pageId, meta });
    return rootNodeId;
  };
  const add = (parentId: string, node: unknown) =>
    run.command("node.insert", { parentId, index: 0, node });
  const post = (path: string, fields: Record<string, string>, headers = {}) =>
    fetch(`${run.url}${path}`, {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams(fields),
      headers: { Origin: run.url, ...headers },
    });
  const get = (path: string, cookie?: string) =>
    fetch(`${run.url}${path}`, {
      redirect: "manual",
      headers: cookie ? { Cookie: cookie } : {},
    });
  const cookieOf = (answer: Response) => answer.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { run, members, mails, page, add, post, get, cookieOf };
}

const ADA = { name: "Ada", email: "Ada@Example.com", password: "correct horse" };

test("a page for members asks to sign in, and leads back to it", async () => {
  const { run, page, add, post, get, cookieOf } = await open();
  const inside = await page("/inside", "Inside", { "cms:access": "members" });
  await add(inside, { tag: "p", text: "The secret handshake" });
  await add(inside, { tag: "b", props: { "data-member": "name" }, text: "Somebody" });

  const asked = await get("/inside?x=1");
  expect(asked.status).toBe(302);
  expect(asked.headers.get("cache-control")).toContain("no-store");
  expect(asked.headers.get("location")).toBe("/_member/login?member=only&to=%2Finside%3Fx%3D1");
  // A cookie anybody can make up opens nothing.
  for (const cookie of ["cms_session=x", "cms.session_token=x", "cms_member=x"])
    expect((await get("/inside", cookie)).status).toBe(302);
  const form = await (await get(asked.headers.get("location")!)).text();
  expect(form).toContain("This page is for members");
  expect(form).toContain('name="to" value="/inside?x=1"');

  const joined = await post("/_member/join", { ...ADA, to: "/inside?x=1" });
  expect(joined.headers.get("location")).toBe("/inside?x=1");
  expect(joined.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Lax");
  const cookie = cookieOf(joined);
  const shown = await get("/inside", cookie);
  expect(shown.status).toBe(200);
  expect(shown.headers.get("cache-control")).toBe("private, no-store");
  const html = await shown.text();
  expect(html).toContain("The secret handshake");
  expect(html).toContain("<b>Ada</b>");

  // Nothing else gives it away.
  for (const path of ["/inside.md", "/llms.txt", "/sitemap.xml"])
    expect(await (await get(path)).text()).not.toContain("nside<");
  expect((await get("/inside.md")).status).toBe(404);
  const out = await tempDir("out");
  const built = await buildSite(
    { dir: run.site.dir, doc: run.site.doc },
    { outDir: out, target: "static" },
  );
  expect(built.warnings.join()).toContain("pages for members are left out");
  expect(await Bun.file(join(out, "inside", "index.html")).exists()).toBe(false);

  const left = await post("/_member/logout", {}, { Cookie: cookie });
  expect(left.headers.get("set-cookie")).toContain("Max-Age=0");
  expect((await get("/inside", cookie)).status).toBe(302);
});

test("wrong passwords, other sites and other places to go", async () => {
  const { post } = await open();
  await post("/_member/join", ADA);
  const to = async (path: string, fields: Record<string, string>) =>
    (await post(path, fields)).headers.get("location");
  expect(await to("/_member/join", ADA)).toBe("/_member/join?member=taken");
  expect(await to("/_member/login", { ...ADA, password: "wrong" })).toBe(
    "/_member/login?member=wrong",
  );
  expect(await to("/_member/login", { email: "no@one.example", password: "wrong" })).toBe(
    "/_member/login?member=wrong",
  );
  for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "/_studio/"])
    expect(await to("/_member/login", { ...ADA, to: bad })).toBe("/");
  expect((await post("/_member/login", ADA, { Origin: "https://evil.example" })).status).toBe(403);
  for (let i = 0; i < 9; i++) await post("/_member/login", { ...ADA, password: "wrong" });
  expect(await to("/_member/login", ADA)).toBe("/_member/login?member=many");
});

test("with email an address is confirmed, and a password can be asked for", async () => {
  const { post, get, mails } = await open({ mail: true });
  const linkIn = (mail: Mail | undefined) => {
    const url = new URL(mail!.text.match(/https:\/\/\S+/)![0]);
    expect(url.origin).toBe("https://club.example");
    return url.pathname + url.search;
  };
  const joined = await post("/_member/join", ADA);
  expect(joined.headers.get("location")).toBe("/_member/join?member=mail");
  expect(joined.headers.get("set-cookie")).toBeNull();
  expect((await post("/_member/login", ADA)).headers.get("location")).toContain("unconfirmed");
  // Joining again says the same to whoever tries, and something else to whose address it is.
  expect((await get(linkIn(mails.at(-1)))).headers.get("location")).toContain("confirmed");
  expect((await post("/_member/join", ADA)).headers.get("location")).toBe(
    "/_member/join?member=mail",
  );
  expect(mails.at(-1)?.text).toContain("You have an account already");

  const count = mails.length;
  const nobody = await post("/_member/forgot", { email: "no@one.example" });
  const known = await post("/_member/forgot", { email: ADA.email });
  expect(nobody.headers.get("location")).toBe(known.headers.get("location"));
  expect(mails).toHaveLength(count + 1);
  const link = linkIn(mails.at(-1));
  const code = new URLSearchParams(link.split("?")[1]).get("code")!;
  const session = (await post("/_member/login", ADA)).headers.get("set-cookie")!.split(";")[0]!;
  expect(await (await get(link)).text()).toContain("Choose a new password");
  const reset = await post("/_member/reset", { code, password: "a new password" });
  expect(reset.headers.get("location")).toContain("changed");
  expect((await get(link)).status).toBe(404);
  expect((await get("/_member/login", session)).status).toBe(200);
  expect((await post("/_member/login", ADA)).headers.get("location")).toContain("wrong");
  expect(
    (await post("/_member/login", { ...ADA, password: "a new password" })).headers.get("location"),
  ).toBe("/");
});

test("the people of the site approve, group and remove members", async () => {
  const { run, page, post, get, cookieOf, members } = await open();
  await run.command("site.update", { set: { members: { join: "approve", groups: ["Gold"] } } });
  await page("/gold", "Gold", { "cms:access": "group:Gold" });
  expect((await post("/_member/join", ADA)).headers.get("location")).toContain("asked");
  expect((await post("/_member/login", ADA)).headers.get("location")).toContain("waiting");
  const list = await (await run.api("/_api/members")).json();
  expect(list).toMatchObject({ on: true, total: 1, waiting: 1 });
  const { id } = list.members[0];
  expect(JSON.stringify(list)).not.toContain("argon2");
  const patch = (body: unknown) =>
    run.api(`/_api/members/${id}`, { method: "PATCH", body: JSON.stringify(body) });
  expect((await patch({ groups: ["a:b"] })).status).toBe(400);
  expect((await patch({ status: "active" })).status).toBe(200);
  const cookie = cookieOf(await post("/_member/login", ADA));
  expect((await get("/gold", cookie)).status).toBe(403);
  await patch({ groups: ["Gold"] });
  expect((await get("/gold", cookie)).status).toBe(200);
  await patch({ status: "blocked" });
  expect((await get("/gold", cookie)).status).toBe(302);
  const made = await run.api("/_api/members", {
    method: "POST",
    body: JSON.stringify({ name: "Grace", email: "grace@example.com" }),
  });
  expect((await made.json()).link).toMatch(/^https:\/\/club\.example\/_member\/reset\?code=/);
  expect(await (await run.api("/_api/members.csv")).text()).toContain("grace@example.com");
  expect((await run.api(`/_api/members/${id}`, { method: "DELETE" })).status).toBe(200);
  expect(members.counts().total).toBe(1);
  expect((await fetch(`${run.url}/_api/members`)).status).toBe(401);
});

test("a page finds what the site says, on the server and as a copy", async () => {
  const { run, page, add, get } = await open();
  await add(await page("/bread", "Our bread"), {
    tag: "main",
    children: [{ tag: "p", text: "Sourdough, baked every Müsli morning before six." }],
  });
  await add(await page("/hidden", "Hidden bread", { robots: "noindex" }), {
    tag: "p",
    text: "Sourdough",
  });
  await add(await page("/club", "Club bread", { "cms:access": "members" }), {
    tag: "p",
    text: "Sourdough",
  });
  const find = await page("/find", "Find");
  await add(find, { tag: "p", props: { "data-search-empty": "" }, text: "Nothing" });
  await add(find, {
    tag: "ul",
    props: { "data-search-results": "" },
    children: [
      {
        tag: "li",
        children: [
          { tag: "a", props: { href: "#", "data-result": "title" }, text: "Sample" },
          { tag: "p", props: { "data-result": "text" }, text: "Sample" },
        ],
      },
    ],
  });
  const search = async (query: string) => await (await get(`/find${query}`)).text();
  const found = await search("?q=musli+BREA");
  expect(found).toContain('<a href="/bread">Our bread</a>');
  expect(found).toContain("baked every Müsli");
  expect(found).not.toContain("Sample");
  expect(found).not.toContain("Nothing");
  expect(found).not.toContain("Hidden bread");
  expect(found).not.toContain("Club bread");
  expect(await search("?q=unicorn")).toContain("Nothing");
  expect(await search("?q=%3Cscript%3E")).not.toContain("<script>");
  const quiet = await search("");
  expect(quiet).not.toContain("Sample");
  expect(quiet).not.toContain("Nothing");

  const out = await tempDir("out");
  await buildSite({ dir: run.site.dir, doc: run.site.doc }, { outDir: out, target: "static" });
  const index = await Bun.file(join(out, "search.json")).json();
  expect(index.map(({ url }: { url: string }) => url)).toContain("/bread");
  expect(JSON.stringify(index)).not.toContain("Hidden bread");
  expect(await Bun.file(join(out, "find", "index.html")).text()).toContain('src="/search.js"');
  expect(await Bun.file(join(out, "bread", "index.html")).text()).not.toContain("search.js");
});

test("a server function is told which member asks", async () => {
  const { get, post, cookieOf } = await open({
    files: { "code/functions/me.ts": "export const GET = (_, { member }) => ({ member });" },
  });
  expect(await (await get("/api/me")).json()).toEqual({ member: null });
  const cookie = cookieOf(await post("/_member/join", { ...ADA, name: "Ada Łö" }));
  const { member } = (await (await get("/api/me", cookie)).json()) as { member: object };
  expect(member).toEqual({
    id: expect.any(String),
    name: "Ada Łö",
    email: "ada@example.com",
    groups: [],
  });
  // Nobody becomes one by saying so.
  const said = await fetch(
    new Request((await get("/api/me")).url, {
      headers: { "x-cms-functions-member": encodeURIComponent('{"id":"1"}') },
    }),
  );
  expect(await said.json()).toEqual({ member: null });
});
