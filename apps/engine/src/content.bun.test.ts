import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "./build/index.ts";
import { cleanup, startEngine, tempDir, until } from "./testing.ts";

afterAll(cleanup);

// A blog as a visitor and as a person with a text editor meet it: files, pages, a build.

async function blog(watch = false) {
  const dir = await tempDir("content");
  const engine = await startEngine(dir, { site: { watch } });
  const { command } = engine;
  await command("collection.create", {
    name: "Posts",
    fields: [
      { name: "title", type: "text", required: true },
      { name: "body", type: "richtext" },
    ],
  });
  const page = await command<{ pageId: string; rootNodeId: string }>("page.create", {
    path: "/blog/[slug]",
    title: "{entry.title}",
  });
  await command("page.setCollection", { id: page.pageId, collectionId: "posts" });
  await command("node.insert", {
    parentId: page.rootNodeId,
    node: { tag: "article", bindings: { "cms:html": "entry.body" } },
  });
  const add = (title: string, status = "published") =>
    command<{ id: string; slug: string }>("entry.create", {
      collectionId: "posts",
      status,
      values: { title, body: `About **${title}**` },
    });
  return Object.assign(engine, { dir, add });
}

test("an entry is a file, a page, and a line in the sitemap; a draft is only a file", async () => {
  const site = await blog();
  const hello = await site.add("Héllo");
  await site.add("Later", "draft");
  await site.site.flush();
  expect(await readFile(join(site.dir, "content/posts/later.md"), "utf8")).toContain(
    "status: draft",
  );
  const get = (path: string) => fetch(`${site.url}${path}`);
  const page = await get(`/blog/${encodeURIComponent("héllo")}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("<title>Héllo</title>");
  expect(html).toContain("<p>About <strong>Héllo</strong></p>");
  expect((await get("/blog/later")).status).toBe(404);
  expect((await get("/blog/nope")).status).toBe(404);
  const map = await (await get("/sitemap.xml")).text();
  expect(map).toContain("/blog/h%C3%A9llo<");
  expect(map).not.toContain("later");

  // Another address is another file, and the old one goes.
  await site.command("entry.update", { id: hello.id, slug: "hello" });
  await site.site.flush();
  expect(existsSync(join(site.dir, "content/posts/hello.md"))).toBe(true);
  expect(existsSync(join(site.dir, "content/posts/héllo.md"))).toBe(false);

  const outDir = join(await tempDir("out"), "dist");
  const result = await build(site.site, { target: "static", outDir, siteUrl: "https://a.example" });
  expect(result.files).toContain("blog/hello/index.html");
  expect(result.files.join()).not.toContain("later");
  expect(result.warnings).toEqual([]);
  expect(await readFile(join(outDir, "blog/hello/index.html"), "utf8")).toBe(
    await (await get("/blog/hello")).text(),
  );
});

test("a post written in a text editor appears, and a broken one says where", async () => {
  const site = await blog(true);
  await site.add("First");
  await site.site.flush();
  const file = join(site.dir, "content/posts/by-hand.md");
  await mkdir(join(site.dir, "content/posts"), { recursive: true });
  await writeFile(file, "---\ntitle: By hand\n---\n\nTyped.\n");
  await until(async () => (await fetch(`${site.url}/blog/by-hand`)).status === 200);
  // The Engine puts the id into the file; nobody types the next change before that is done.
  await site.site.flush();
  await writeFile(file, "---\ntitle: [\n---\n");
  await until(() => site.site.problems.some((problem) => /by-hand\.md/.test(problem.file ?? "")));
  // What was there stays up while the file is broken.
  expect((await fetch(`${site.url}/blog/by-hand`)).status).toBe(200);
});

test("entries that were in the folder before its collection are taken in, never written over", async () => {
  const dir = await tempDir("adopt");
  await mkdir(join(dir, "content/posts"), { recursive: true });
  await mkdir(join(dir, "content/notes"), { recursive: true });
  await writeFile(join(dir, "content/posts/mine.md"), "Mine.\n");
  await writeFile(join(dir, "content/notes/mine.md"), "Not the site's.\n");
  const site = await startEngine(dir, { site: { watch: false } });
  await site.command("collection.create", {
    name: "Posts",
    fields: [
      { name: "title", type: "text" },
      { name: "body", type: "richtext" },
    ],
  });
  await site.site.flush();
  expect(Object.values(site.site.doc.entries)).toMatchObject([
    { slug: "mine", values: { body: "Mine." } },
  ]);
  expect(await readFile(join(dir, "content/posts/mine.md"), "utf8")).toEndWith("---\n\nMine.\n");
  await site.command("collection.remove", { id: "posts" });
  await site.site.flush();
  expect(existsSync(join(dir, "content/posts"))).toBe(false);
  expect(await readFile(join(dir, "content/notes/mine.md"), "utf8")).toBe("Not the site's.\n");
});
