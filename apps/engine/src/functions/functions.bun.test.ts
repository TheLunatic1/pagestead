import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Mail } from "../mail.ts";
import { cleanup, isolateGit, sleep, startEngine, tempDir, until } from "../testing.ts";
import { Functions, type FunctionsView, functionEnv, isDue, parseCron } from "./index.ts";

beforeAll(isolateGit);
afterAll(cleanup);

async function start(
  files: Record<string, string>,
  options: { trusted?: boolean; requestMs?: number } = {},
) {
  const dir = await tempDir("functions");
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  const mails: Mail[] = [];
  const { requestMs, trusted = true } = options;
  const held = {} as { live: Functions };
  const run = await startEngine(dir, {
    withSite: (opened) => {
      held.live = new Functions(opened, {
        trusted,
        sendMail: async (mail) => void mails.push(mail),
        env: { FROM_HOST: "host" },
        ...(requestMs ? { requestMs } : {}),
      });
      return { functions: held.live };
    },
  });
  const { live } = held;
  await live.ready;
  const view = async () => (await (await run.api("/_api/functions")).json()) as FunctionsView;
  return { ...run, dir, live, mails, view };
}

const HELLO = `export function GET(request, { params, env, ip }) {
  return { hello: params.name, env, cookie: request.headers.get("cookie"), auth: request.headers.get("authorization"), url: request.url, secrets: Object.keys(process.env).filter((name) => name.startsWith("CMS_")) };
}
export async function POST(request) { return new Response((await request.text()).toUpperCase(), { status: 201, headers: { "Set-Cookie": "mine=1" } }); }`;

test("a file answers at its address, with nothing of the Engine's", async () => {
  process.env.CMS_TEST_SECRET = "x";
  const run = await start({
    "code/functions/hello/[name].ts": HELLO,
    "code/functions/hello/world.ts": `export const GET = () => "static first";`,
    "code/functions/broken.ts": `export function GET() { throw new Error("the password is 1234"); }`,
  });
  delete process.env.CMS_TEST_SECRET;
  const get = await fetch(`${run.url}/api/hello/J%C3%B6rg?x=1`, {
    headers: { Cookie: "cms_session=abc; theme=dark", Authorization: "Bearer owner-token" },
  });
  expect(get.status).toBe(200);
  expect(await get.json()).toEqual({
    hello: "Jörg",
    env: { FROM_HOST: "host" },
    cookie: "theme=dark",
    auth: null,
    url: `${run.url}/api/hello/J%C3%B6rg?x=1`,
    secrets: [],
  });
  // Run where the Studio is: its answers must not be a page with the Studio's rights.
  expect(get.headers.get("content-security-policy")).toStartWith("sandbox");
  expect(await (await fetch(`${run.url}/api/hello/world`)).text()).toBe("static first");
  const post = await fetch(`${run.url}/api/hello/x`, {
    method: "POST",
    body: "loud",
    headers: { Origin: "https://elsewhere.example" },
  });
  expect([post.status, await post.text(), post.headers.get("set-cookie")]).toEqual([
    201,
    "LOUD",
    "mine=1",
  ]);
  const wrong = await fetch(`${run.url}/api/hello/x`, { method: "DELETE" });
  expect([wrong.status, wrong.headers.get("allow")]).toEqual([405, "GET, POST"]);
  expect((await fetch(`${run.url}/api/nothing`)).status).toBe(404);
  const failed = await fetch(`${run.url}/api/broken`);
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain("1234");
  const log = await until(() =>
    run.live.logs().find(({ text }) => text.includes("the password is 1234")),
  );
  expect(log).toMatchObject({ level: "error" });
}, 30_000);

test("functions read and write content, send mail and keep values", async () => {
  const run = await start({
    "code/functions/orders.ts": `export async function POST(request, { content, email, store }) {
      const { title } = await request.json();
      const { id } = await content.create("orders", { title }, { publish: true });
      await email.send({ to: "a@example.com", subject: "Order", text: title });
      const count = await store.add("orders");
      await store.set("last", { title });
      const entries = await content.list("orders");
      return { id, count, last: await store.get("last"), none: await store.get("nope"), keys: await store.keys("la"), titles: entries.map((each) => each.title) };
    }
    export async function DELETE(request, { content }) {
      await content.remove("no-such-entry");
    }`,
  });
  await run.command("collection.create", {
    id: "orders",
    name: "Orders",
    fields: [{ name: "title", type: "text", label: "Title" }],
  });
  const order = () =>
    fetch(`${run.url}/api/orders`, { method: "POST", body: JSON.stringify({ title: "Rye" }) });
  const first = (await (await order()).json()) as Record<string, unknown>;
  expect(first).toMatchObject({
    count: 1,
    last: { title: "Rye" },
    none: null,
    keys: ["last"],
    titles: ["Rye"],
  });
  expect(((await (await order()).json()) as { count: number }).count).toBe(2);
  expect(run.mails[0]).toEqual({ to: ["a@example.com"], subject: "Order", text: "Rye" });
  // What the site refuses is an error in the function, not the end of it.
  expect((await fetch(`${run.url}/api/orders`, { method: "DELETE" })).status).toBe(500);
  expect((await order()).status).toBe(200);
}, 30_000);

test("code runs only when an admin has allowed exactly this code", async () => {
  const run = await start(
    {
      "code/functions/a.ts": `import { word } from "../lib/word.ts"; export const GET = () => word;`,
      "code/lib/word.ts": `export const word = "one";`,
    },
    { trusted: false },
  );
  const get = async () => {
    const response = await fetch(`${run.url}/api/a`);
    return response.status === 200 ? await response.text() : response.status;
  };
  expect(await get()).toBe(503);
  const before = await run.view();
  expect(before.waiting).toEqual(["code/functions/a.ts", "code/lib/word.ts"]);
  expect(before.functions).toMatchObject([
    { route: "/api/a", file: "code/functions/a.ts", methods: ["GET"] },
  ]);
  const allow = (seen: string) =>
    run.api("/_api/functions/allow", { method: "POST", body: JSON.stringify({ seen }) });
  expect((await allow("something else")).status).toBe(409);
  expect((await allow(before.state)).status).toBe(200);
  expect(await get()).toBe("one");

  // Changed outside the Studio, by an agent for one: it waits again.
  await writeFile(join(run.dir, "code", "lib", "word.ts"), `export const word = "two, and more";`);
  await until(async () => (await run.view()).waiting.length === 1, 8000);
  expect(await get()).toBe("one");

  // What an admin writes in the Studio runs, but only that file.
  const file = "code/lib/word.ts";
  const read = (await (await run.api(`/_api/code/file?path=${file}`)).json()) as {
    version: string;
  };
  const saved = await run.api("/_api/code/file", {
    method: "PUT",
    body: JSON.stringify({
      path: file,
      text: `export const word = "three";`,
      version: read.version,
    }),
  });
  expect(saved.status).toBe(200);
  expect(await get()).toBe("three");
}, 30_000);

test("a loop, a crash and code that does not build take nothing with them", async () => {
  const run = await start(
    {
      "code/functions/loop.ts": `export const GET = () => { for (;;); };`,
      "code/functions/crash.ts": `export const GET = () => { process.exit(3); };`,
      "code/functions/ok.ts": `export const GET = () => "fine";`,
    },
    { requestMs: 700 },
  );
  const ok = async () => (await fetch(`${run.url}/api/ok`)).status;
  expect(await ok()).toBe(200);
  expect((await fetch(`${run.url}/api/crash`)).status).toBe(502);
  await until(async () => (await ok()) === 200, 8000);
  expect((await fetch(`${run.url}/api/loop`)).status).toBe(504);
  await until(async () => (await ok()) === 200, 8000);
  await writeFile(join(run.dir, "code", "functions", "ok.ts"), "export const GET = (");
  const broken = await until(async () => {
    const view = await run.view();
    return view.problems.length > 0 ? view : undefined;
  }, 8000);
  expect(broken!.problems[0]).toMatchObject({ file: "code/functions/ok.ts", line: 1 });
}, 40_000);

test("events and schedules start functions", async () => {
  const run = await start({
    "code/functions/watch.ts": `export const on = ["form"];
      export const event = async ({ name, data }, { store }) => store.set("seen", { name, data });
      export const schedule = "*/5 8 * * *";
      export const scheduled = async ({ store }) => { await store.add("runs"); };
      export const GET = async (_, { store }) => ({ seen: await store.get("seen"), runs: await store.get("runs") });`,
  });
  const read = async () =>
    (await (await fetch(`${run.url}/api/watch`)).json()) as { seen: unknown; runs: number | null };
  run.live.event("content", {});
  run.live.event("form", { page: "/" });
  await until(async () => (await read()).seen !== null);
  expect((await read()).seen).toEqual({ name: "form", data: { page: "/" } });
  await run.live.tick(new Date("2026-05-01T08:04:10Z"));
  await run.live.tick(new Date("2026-05-01T08:05:10Z"));
  await run.live.tick(new Date("2026-05-01T08:05:50Z"));
  await until(async () => (await read()).runs !== null);
  await sleep(50);
  expect((await read()).runs).toBe(1);
}, 30_000);

test("secrets are given to the code and shown to nobody", async () => {
  const run = await start({ "code/functions/env.ts": `export const GET = (_, { env }) => env;` });
  const set = (name: string, value: string | null) =>
    run.api("/_api/functions/env", { method: "PUT", body: JSON.stringify({ name, value }) });
  const answer = await set("STRIPE_KEY", "sk_test_123");
  const text = await answer.text();
  expect(text).toContain("STRIPE_KEY");
  expect(text).not.toContain("sk_test_123");
  expect(await (await fetch(`${run.url}/api/env`)).json()).toEqual({
    FROM_HOST: "host",
    STRIPE_KEY: "sk_test_123",
  });
  expect((await set("CMS_TOKEN", "x")).status).toBe(400);
  await set("STRIPE_KEY", null);
  expect(await (await fetch(`${run.url}/api/env`)).json()).toEqual({ FROM_HOST: "host" });
  expect(functionEnv({ CMS_FUNCTION_ENV: "A, B", A: "1", C: "3" })).toEqual({ A: "1" });
  expect(() => functionEnv({ CMS_FUNCTION_ENV: "CMS_TOKEN" })).toThrow();
}, 30_000);

test("the editor's files: kept inside code/, and never written over what changed", async () => {
  const run = await start({ "code/components/Hi.tsx": "export default () => null;" });
  const put = (body: object) =>
    run.api("/_api/code/file", { method: "PUT", body: JSON.stringify(body) });
  for (const path of ["../x.ts", "code/../x.ts", "code/a/../../x.ts", "package.json", "code/x.exe"])
    expect((await put({ path, text: "x" })).status).toBe(400);
  expect((await put({ path: "code/components/Hi.tsx", text: "x" })).status).toBe(409);
  expect(
    (await put({ path: "code/components/New.tsx", text: "export default () => 1;" })).status,
  ).toBe(200);
  const list = (await (await run.api("/_api/code")).json()) as { files: { path: string }[] };
  expect(list.files.map(({ path }) => path)).toEqual([
    "code/components/Hi.tsx",
    "code/components/New.tsx",
  ]);
  const renamed = await run.api("/_api/code/rename", {
    method: "POST",
    body: JSON.stringify({ from: "code/components/New.tsx", to: "code/components/Two.tsx" }),
  });
  expect(renamed.status).toBe(200);
  expect(await readFile(join(run.dir, "code", "components", "Two.tsx"), "utf8")).toContain("1");
  const gone = await run.api("/_api/code/file?path=code/components/Two.tsx", { method: "DELETE" });
  expect(gone.status).toBe(200);
}, 30_000);

test("schedules are read as cron reads them", () => {
  const due = (text: string, at: string) => isDue(parseCron(text)!, new Date(at));
  expect(due("0 8 * * *", "2026-01-05T08:00:30Z")).toBe(true);
  expect(due("0 8 * * *", "2026-01-05T09:00:00Z")).toBe(false);
  expect(due("*/15 9-17 * * 1-5", "2026-01-05T09:45:00Z")).toBe(true);
  expect(due("*/15 9-17 * * 1-5", "2026-01-04T09:45:00Z")).toBe(false);
  expect(due("0 0 1 * 7", "2026-01-04T00:00:00Z")).toBe(true);
  expect(due("0 0 1 * 7", "2026-01-01T00:00:00Z")).toBe(true);
  for (const bad of ["", "* * * *", "60 * * * *", "a * * * *", "5-1 * * * *", "*/0 * * * *"])
    expect(parseCron(bad)).toBeUndefined();
});
