import { afterEach, beforeAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createContent } from "@pagestead/sdk/content";
import { build } from "./build/index.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";
import { isPrivateAddress, Webhooks, type WebhooksOptions } from "./webhooks.ts";

beforeAll(isolateGit);
afterEach(cleanup);

async function blog() {
  const running = await startEngine(await tempDir());
  const { command } = running;
  await command("collection.create", {
    id: "posts",
    name: "Posts",
    fields: [
      { name: "title", type: "text" },
      { name: "views", type: "number" },
    ],
  });
  const add = (slug: string, views: number, status: string) =>
    command<{ id: string }>("entry.create", {
      collectionId: "posts",
      slug,
      status,
      values: { title: slug.toUpperCase(), views },
    });
  await add("one", 1, "published");
  await add("two", 2, "published");
  await add("three", 3, "draft");
  return running;
}

test("a collection is readable by others only once it is open", async () => {
  const { url, api, command, token, site } = await blog();
  expect((await fetch(`${url}/_content/posts.json`)).status).toBe(404);
  expect((await api("/_api/content/posts", { token: null })).status).toBe(401);
  await command("collection.update", { id: "posts", open: true });

  const response = await fetch(`${url}/_content/posts.json?sort=-views&limit=1`);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  const list = (await response.json()) as { total: number; entries: { slug: string }[] };
  expect(list.total).toBe(2);
  expect(list.entries.map(({ slug }) => slug)).toEqual(["two"]);
  const slugs = async (query: string) =>
    (
      (await (await fetch(`${url}/_content/posts.json?${query}`)).json()) as typeof list
    ).entries.map(({ slug }) => slug);
  expect(await slugs("title=ONE")).toEqual(["one"]);
  expect(await slugs("views=2")).toEqual(["two"]);
  expect(await slugs("drafts=1")).toHaveLength(2);
  expect((await fetch(`${url}/_content/posts.json?nothing=1`)).status).toBe(400);

  // A program with a token sees drafts too, and the client asks the right one of the two.
  expect((await createContent({ url }).list("posts")).length).toBe(2);
  const all = createContent({ url, token, drafts: true });
  expect((await all.entry("posts", "three"))?.status).toBe("draft");

  // A static host serves the same thing at the same address.
  const outDir = join(await tempDir("out"), "out");
  await build({ dir: site.dir, doc: site.doc }, { target: "static", outDir });
  const file = JSON.parse(await readFile(join(outDir, "_content", "posts.json"), "utf8"));
  expect(file).toEqual(await (await fetch(`${url}/_content/posts.json`)).json());
  expect(existsSync(join(outDir, ".nojekyll"))).toBe(true);
  expect(await readFile(join(outDir, "_headers"), "utf8")).toContain("/_content/*");
});

interface Call {
  body: { event: string; changes?: { slug: string; change: string }[] };
  signed: boolean;
}

async function listening(options: WebhooksOptions, answer: (n: number) => number = () => 200) {
  const running = await startEngine(await tempDir());
  const { site } = running;
  const calls: Call[] = [];
  let secret = "";
  const receiver = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const text = await request.text();
      const signature = createHmac("sha256", secret).update(text).digest("hex");
      calls.push({
        body: JSON.parse(text),
        signed: request.headers.get("x-webhook-signature") === `sha256=${signature}`,
      });
      return new Response(null, { status: answer(calls.length) });
    },
  });
  const hooks = new Webhooks(site, join(site.dir, ".cms", "webhooks.json"), {
    gatherMs: 30,
    retryMs: [10, 10],
    ...options,
  });
  const until = async (count: number) => {
    for (let i = 0; i < 200 && calls.length < count; i++) await Bun.sleep(10);
    expect(calls.length).toBe(count);
  };
  return {
    ...running,
    hooks,
    calls,
    until,
    async add(events: string[]) {
      const hook = await hooks.add(`http://127.0.0.1:${receiver.port}/hook`, events);
      secret = hook.secret;
      return hook;
    },
    async done() {
      await hooks.close();
      await receiver.stop(true);
    },
  };
}

test("a webhook hears about published content, signed, and not about drafts", async () => {
  const { command, add, calls, until, hooks, done } = await listening({ allowPrivate: true });
  await add(["content"]);
  await command("collection.create", {
    id: "posts",
    name: "Posts",
    fields: [{ name: "title", type: "text" }],
  });
  const { id } = await command<{ id: string }>("entry.create", {
    collectionId: "posts",
    slug: "hello",
    status: "draft",
    values: { title: "Hello" },
  });
  await Bun.sleep(80);
  expect(calls).toHaveLength(0);
  await command("entry.update", { id, status: "published" });
  await until(1);
  expect(calls[0]).toMatchObject({
    signed: true,
    body: { event: "content", changes: [{ slug: "hello", change: "published" }] },
  });
  await command("entry.remove", { id });
  await until(2);
  expect(calls[1]?.body.changes).toMatchObject([{ slug: "hello", change: "removed" }]);
  hooks.send("form", {});
  await Bun.sleep(40);
  expect(calls).toHaveLength(2);
  await done();
});

test("a call that fails is tried again, and how it ended is kept", async () => {
  const { add, until, hooks, done } = await listening({ allowPrivate: true }, (n) =>
    n < 3 ? 500 : 200,
  );
  const { id } = await add(["publish"]);
  hooks.send("publish", {});
  await until(3);
  await Bun.sleep(30);
  expect((await hooks.list()).find((hook) => hook.id === id)?.last).toMatchObject({
    ok: true,
    status: 200,
  });
  await done();
});

test("addresses inside the server's own network are refused", async () => {
  const { add, hooks, done } = await listening({});
  expect(add(["publish"])).rejects.toThrow("own network");
  expect(hooks.add("http://[::ffff:127.0.0.1]/", ["form"])).rejects.toThrow("own network");
  expect(hooks.add("file:///etc/passwd", ["form"])).rejects.toThrow("https://");
  for (const address of ["10.1.2.3", "192.168.1.1", "169.254.169.254", "::1", "fd00::1"])
    expect(isPrivateAddress(address)).toBe(true);
  for (const address of ["::ffff:7f00:1", "::ffff:10.0.0.1"])
    expect(isPrivateAddress(address)).toBe(true);
  for (const address of ["93.184.216.34", "2606:4700::1111"])
    expect(isPrivateAddress(address)).toBe(false);
  await done();
});
