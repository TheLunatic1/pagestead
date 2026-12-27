import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openSite } from "../site.ts";
import { cleanup, isolateGit, tempDir } from "../testing.ts";
import { build } from "./index.ts";

/** What each host is given is run the way the host runs it, in Node where that is what it is. */
beforeAll(isolateGit);
afterAll(cleanup);

async function site() {
  const dir = await tempDir("hosted");
  await mkdir(join(dir, "code", "functions"), { recursive: true });
  await writeFile(
    join(dir, "code", "functions", "[name].ts"),
    `export const GET = async (request: Request, { params, env, content, ip }) =>
      Response.json({ hello: params.name, key: env.SHOP_KEY, ip, titles: (await content.list("news")).map((each) => each.title) }, { headers: { "Set-Cookie": "a=1" } });
    export const POST = async (request: Request) => (await request.text()).toUpperCase();
    export const DELETE = (_: Request, { store }) => store.get("x");
    export const schedule = "0 8 * * *";
    export const scheduled = () => { console.log("ran on schedule"); };`,
  );
  const opened = await openSite(dir, { watch: false });
  const run = (name: string, input: unknown) =>
    opened.server.execute(
      { actor: { kind: "user", id: "test" }, permissions: "*" } as never,
      name,
      input,
    );
  run("collection.create", {
    id: "news",
    name: "News",
    fields: [{ name: "title", type: "text", label: "Title" }],
  });
  run("entry.create", { collectionId: "news", values: { title: "Open" }, status: "published" });
  run("entry.create", { collectionId: "news", values: { title: "Secret plan" } });
  const source = { dir, doc: opened.server.doc };
  await opened.close();
  return source;
}
const out = async () => join(await tempDir("out"), "out");
const HELLO = { hello: "ann", key: "k", titles: ["Open"] };

async function node(script: string): Promise<any> {
  const file = join(await tempDir("node"), "run.mjs");
  await writeFile(file, script);
  const child = Bun.spawn(["node", file], {
    env: { ...process.env, SHOP_KEY: "k", CRON_SECRET: "s" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [text, errors] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if ((await child.exited) !== 0) throw new Error(errors);
  return JSON.parse(text.trim().split("\n").at(-1)!);
}
const url = (path: string) => JSON.stringify(Bun.pathToFileURL(path).href);

test("Vercel", async () => {
  const outDir = await out();
  const result = await build(await site(), { target: "vercel", outDir });
  expect(result.warnings.some((line) => line.includes("CRON_SECRET"))).toBe(true);
  const root = join(outDir, ".vercel", "output");
  const config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  expect(config.routes).toContainEqual({ src: "^/api/.*$", dest: "/api" });
  expect(config.crons).toEqual([
    { path: "/api/_scheduled?route=%2Fapi%2F%5Bname%5D", schedule: "0 8 * * *" },
  ]);
  const said = await node(`
    import { createServer } from "node:http";
    import handler from ${url(join(root, "functions", "api.func", "index.mjs"))};
    const server = createServer(handler).listen(0, "127.0.0.1", async () => {
      const at = "http://127.0.0.1:" + server.address().port;
      const get = await fetch(at + "/api/ann");
      const post = await fetch(at + "/api/ann", { method: "POST", body: "loud" });
      const store = await fetch(at + "/api/ann", { method: "DELETE" });
      const none = await fetch(at + "/api/a/b");
      const cron = ${JSON.stringify(config.crons[0].path)};
      const open = await fetch(at + cron);
      const signed = await fetch(at + cron, { headers: { Authorization: "Bearer s" } });
      console.log(JSON.stringify({ get: await get.json(), cookie: get.headers.get("set-cookie"), post: await post.text(), codes: [store.status, none.status, open.status, signed.status] }));
      server.close();
      server.closeAllConnections();
    });`);
  expect(said).toMatchObject({
    get: HELLO,
    cookie: "a=1",
    post: "LOUD",
    codes: [500, 404, 404, 204],
  });
}, 30_000);

test("Netlify, Cloudflare and AWS", async () => {
  const outDir = await out();
  await build(await site(), {
    target: "static",
    outDir,
    hostConfigs: ["netlify", "cloudflare", "aws"],
  });
  expect(await readFile(join(outDir, "netlify.toml"), "utf8")).toContain('from = "/netlify/*"');
  const functions = join(outDir, "netlify", "functions");
  const netlify = await node(`
    import api, { config } from ${url(join(functions, "api.mjs"))};
    import tick, { config as when } from ${url(join(functions, "scheduled-1.mjs"))};
    const get = await api(new Request("https://x.example/api/ann"), { ip: "1.2.3.4" });
    await tick();
    console.log(JSON.stringify({ get: await get.json(), config, when }));`);
  expect(netlify).toEqual({
    get: { ...HELLO, ip: "1.2.3.4" },
    config: { path: "/api/*" },
    when: { schedule: "0 8 * * *" },
  });
  const worker = await node(`
    import worker from ${url(join(outDir, "_worker.js"))};
    const env = { SHOP_KEY: "k", ASSETS: { fetch: async () => new Response("a page") } };
    const get = await worker.fetch(new Request("https://x.example/api/ann"), env);
    const page = await worker.fetch(new Request("https://x.example/about"), env);
    console.log(JSON.stringify({ get: await get.json(), page: await page.text() }));`);
  expect(worker).toMatchObject({ get: HELLO, page: "a page" });
  const aws = await node(`
    import { handler } from ${url(join(outDir, "aws", "index.mjs"))};
    const event = (method, more) => ({ requestContext: { domainName: "x.example", http: { method, sourceIp: "1.2.3.4" } }, rawPath: "/api/ann", rawQueryString: "", headers: {}, ...more });
    const read = (answer) => Buffer.from(answer.body, "base64").toString();
    const get = await handler(event("GET"));
    const post = await handler(event("POST", { body: Buffer.from("loud").toString("base64"), isBase64Encoded: true }));
    await handler({ scheduled: "/api/[name]" });
    console.log(JSON.stringify({ get: JSON.parse(read(get)), cookies: get.cookies, post: read(post) }));`);
  expect(aws).toEqual({ get: { ...HELLO, ip: "1.2.3.4" }, cookies: ["a=1"], post: "LOUD" });
}, 30_000);

test("a plain static build says that the functions stay behind", async () => {
  const outDir = await out();
  const { warnings } = await build(await site(), { target: "static", outDir });
  expect(warnings.some((line) => line.startsWith("1 server function is left out"))).toBe(true);
  expect(existsSync(join(outDir, "_worker.js"))).toBe(false);
}, 30_000);
