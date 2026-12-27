import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openRepo } from "@pagestead/git";
import { heldFiles } from "./components/index.ts";
import { cleanup, isolateGit, startEngine, type TestEngine, tempDir } from "./testing.ts";
import { readWordPress } from "./wordpress-file.ts";

beforeAll(isolateGit);
afterEach(async () => {
  delete process.env.CMS_ALLOW_PRIVATE_HOOKS;
  await cleanup();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const send = async (engine: TestEngine, bytes: Uint8Array | string): Promise<string> => {
  const response = await engine.api("/_api/files", { method: "POST", body: bytes as BodyInit });
  expect(response.status).toBe(201);
  return ((await response.json()) as { key: string }).key;
};
const post = (engine: TestEngine, path: string, body: unknown) =>
  engine.api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const item = (fields: Record<string, string>, more = "") =>
  `<item>${Object.entries(fields)
    .map(([name, value]) => `<${name}><![CDATA[${value}]]></${name}>`)
    .join("")}${more}</item>`;
const wxr = (url: string, items: string[]) => `<?xml version="1.0" encoding="UTF-8" ?>
<!-- generator="WordPress/6.8" -->
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel>
<title>Old &amp; Gold</title><link>${url}</link><wp:wxr_version>1.2</wp:wxr_version>
<wp:base_blog_url>${url}</wp:base_blog_url>
<wp:author><wp:author_login><![CDATA[anna]]></wp:author_login><wp:author_display_name><![CDATA[Anna Q.]]></wp:author_display_name></wp:author>
${items.join("\n")}
</channel></rss>`;

const POSTS = {
  id: "posts",
  name: "Posts",
  singular: "Post",
  fields: [
    { name: "title", type: "text", required: true },
    { name: "date", type: "date" },
    { name: "cover", type: "image" },
    { name: "excerpt", type: "longtext" },
    { name: "author", type: "reference", collection: "authors" },
    { name: "tags", type: "references", collection: "tags" },
    { name: "body", type: "richtext" },
  ],
};

async function blog(engine: TestEngine) {
  for (const id of ["authors", "tags"])
    await engine.command("collection.create", {
      id,
      name: id,
      fields: [{ name: "name", type: "text", required: true }],
    });
  await engine.command("collection.create", POSTS);
  const { pageId } = await engine.command<{ pageId: string }>("page.create", {
    path: "/blog/[slug]",
    title: "{entry.title}",
  });
  await engine.command("page.setCollection", { id: pageId, collectionId: "posts" });
}

async function bring(engine: TestEngine, file: string) {
  const response = await post(engine, "/_api/import/wordpress", {
    key: await send(engine, file),
    collection: "posts",
  });
  expect(response.status).toBe(200);
  const lines = (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return lines.at(-1);
}

describe("a WordPress export", () => {
  test("becomes entries, pages, pictures and redirects, as one step to undo", async () => {
    process.env.CMS_ALLOW_PRIVATE_HOOKS = "1";
    const old = Bun.serve({
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname.endsWith("/photo.png")
          ? new Response(PNG)
          : new Response("no", { status: 404 }),
    });
    try {
      const url = `http://localhost:${old.port}`;
      const file = wxr(url, [
        item(
          {
            title: "photo",
            "wp:post_id": "7",
            "wp:post_type": "attachment",
            "wp:status": "inherit",
            "wp:attachment_url": `${url}/wp-content/uploads/photo.png`,
          },
          "<wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value>A photo</wp:meta_value></wp:postmeta>",
        ),
        item(
          {
            title: "Hello &amp; welcome",
            link: `${url}/2020/01/hello/`,
            "dc:creator": "anna",
            "content:encoded": `First line\nsecond line\n\n<strong>Bold</strong> with a <a href="${url}/about/#team">link</a>.\n\n[caption id="x" width="300"]<img src="${url}/wp-content/uploads/photo-300x200.png" alt=""> A caption[/caption]\n\n<img src="${url}/wp-content/uploads/lost.jpg" alt="Lost">\n\n<script>alert(1)</script>[contact-form id="3"]`,
            "excerpt:encoded": "Short",
            "wp:post_id": "1",
            "wp:post_date": "2020-01-31 10:00:00",
            "wp:post_name": "hello",
            "wp:status": "publish",
            "wp:post_type": "post",
          },
          `<category domain="category" nicename="news"><![CDATA[News]]></category>
           <category domain="category" nicename="uncategorized"><![CDATA[Uncategorized]]></category>
           <wp:postmeta><wp:meta_key>_thumbnail_id</wp:meta_key><wp:meta_value>7</wp:meta_value></wp:postmeta>
           <wp:comment><wp:comment_id>1</wp:comment_id></wp:comment>`,
        ),
        item({
          title: "Not yet",
          link: `${url}/?p=2`,
          "content:encoded": "<!-- wp:paragraph --><p>Soon</p><!-- /wp:paragraph -->",
          "wp:post_id": "2",
          "wp:post_date": "0000-00-00 00:00:00",
          "wp:post_name": "",
          "wp:status": "draft",
          "wp:post_type": "post",
        }),
        item({
          title: "About us",
          link: `${url}/about/`,
          "content:encoded": `<h2>Who</h2><ul><li>One</li></ul><a href="${url}/2020/01/hello/">the post</a>`,
          "wp:post_id": "3",
          "wp:post_name": "about",
          "wp:status": "publish",
          "wp:post_type": "page",
        }),
      ]);
      const engine = await startEngine(await tempDir());
      await blog(engine);
      const looked = await post(engine, "/_api/import/wordpress/look", {
        key: await send(engine, file),
      });
      expect(await looked.json()).toEqual({
        found: {
          title: "Old & Gold",
          posts: 2,
          drafts: 1,
          pages: 1,
          images: 1,
          left: { comments: 1 },
        },
      });

      const before = engine.site.doc;
      const { report } = await bring(engine, file);
      expect(report).toMatchObject({
        posts: 2,
        pages: 1,
        images: 1,
        skipped: 0,
        codes: ["Hello & welcome"],
      });
      expect(report.missing).toHaveLength(1);
      const { doc } = engine.site;
      const entry = (slug: string) => Object.values(doc.entries).find((e) => e.slug === slug)!;
      const hello = entry("hello");
      expect(hello.status).toBe("published");
      expect(hello.values).toMatchObject({
        title: "Hello & welcome",
        date: "2020-01-31",
        excerpt: "Short",
        author: entry("anna").id,
        tags: [entry("news").id],
        cover: { src: "/uploads/photo.png", alt: "A photo" },
      });
      expect(entry("anna").values.name).toBe("Anna Q.");
      const text = hello.values.body as string;
      expect(text).toContain("First line  \nsecond line");
      expect(text).toContain("**Bold** with a [link](/about#team).");
      expect(text).toContain("![](/uploads/photo.png)");
      expect(text).toContain("*A caption*");
      expect(text).toContain(`![Lost](${url}/wp-content/uploads/lost.jpg)`);
      expect(text).not.toContain("alert");
      expect(entry("not-yet").status).toBe("draft");

      const page = await (await fetch(`${engine.url}/about`)).text();
      expect(page).toContain("About us");
      expect(page).toContain('href="/blog/hello"');
      const moved = await fetch(`${engine.url}/2020/01/hello`, { redirect: "manual" });
      expect(moved.status).toBe(301);
      expect(moved.headers.get("Location")).toBe("/blog/hello");

      // Again: nothing comes twice.
      expect((await bring(engine, file)).report).toMatchObject({ posts: 0, pages: 0, skipped: 3 });
      expect(Object.keys(before.entries)).toHaveLength(0);
    } finally {
      old.stop(true);
    }
  });

  test("of a thousand posts does not take long", async () => {
    const url = "https://old.example";
    const file = wxr(
      url,
      Array.from({ length: 1000 }, (_, i) =>
        item({
          title: `Post ${i}`,
          link: `${url}/2020/${i}/`,
          "dc:creator": "anna",
          "content:encoded": "<p>Some words.</p>".repeat(30),
          "wp:post_date": "2020-01-31 10:00:00",
          "wp:post_name": `post-${i}`,
          "wp:status": "publish",
          "wp:post_type": "post",
        }),
      ),
    );
    const engine = await startEngine(await tempDir());
    await blog(engine);
    const started = performance.now();
    expect((await bring(engine, file)).report).toMatchObject({ posts: 1000, redirects: 1000 });
    const took = performance.now() - started;
    console.log(`1000 posts: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(20_000);
  }, 60_000);

  test("says what is wrong with another file", () => {
    expect(() => readWordPress("<rss><channel></channel></rss>")).toThrow("not an export");
    expect(() => readWordPress("PK\u0003\u0004")).toThrow("not an export");
  });
});

const BLOCK = {
  name: "Price box",
  category: "Prices",
  node: { tag: "section", children: [{ tag: "img", props: { src: "/uploads/box.png", alt: "" } }] },
};
const BADGE = "export default function Badge() {\n  return <b>New</b>;\n}\n";

describe("packs", () => {
  test("are made, looked at, installed, brought up to date and taken out", async () => {
    const maker = await startEngine(await tempDir("maker"));
    const block = await maker.api("/_api/library/items/price-box", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(BLOCK),
    });
    expect(block.ok).toBe(true);
    await mkdir(join(maker.site.dir, "public", "uploads"), { recursive: true });
    await writeFile(join(maker.site.dir, "public", "uploads", "box.png"), PNG);
    await mkdir(join(maker.site.dir, "code", "components"), { recursive: true });
    await writeFile(join(maker.site.dir, "code", "components", "Badge.tsx"), BADGE);
    const make = async (version: string, code: string[]) => {
      const response = await post(maker, "/_api/packs/make", {
        id: "prices",
        name: "Prices",
        version,
        blocks: ["price-box"],
        code,
      });
      expect(response.headers.get("Content-Type")).toBe("application/zip");
      return new Uint8Array(await response.arrayBuffer());
    };
    const first = await make("1.0", ["code/components/Badge.tsx"]);

    const taker = await startEngine(await tempDir("taker"));
    // Another picture has the name already.
    await mkdir(join(taker.site.dir, "public", "uploads"), { recursive: true });
    await writeFile(
      join(taker.site.dir, "public", "uploads", "box.png"),
      Buffer.concat([PNG, PNG]),
    );
    const key = await send(taker, first);
    const looked = (await (await post(taker, "/_api/packs/look", { key })).json()) as any;
    expect(looked.pack).toMatchObject({
      name: "Prices",
      blocks: [{ name: "Price box", category: "Prices" }],
      code: [{ path: "code/components/Badge.tsx", text: BADGE }],
      images: 1,
      taken: [],
    });
    expect((await post(taker, "/_api/packs", { key })).status).toBe(201);
    const { dir } = taker.site;
    const item = await readFile(join(dir, "library", "price-box.json"), "utf8");
    expect(item).toContain("/uploads/box-2.png");
    // Nobody has allowed its code yet.
    expect(Object.keys(await heldFiles(dir))).toEqual(["code/components/Badge.tsx"]);

    // The next version has no Badge.
    const second = await send(taker, await make("1.1", []));
    expect((await post(taker, "/_api/packs", { key: second })).status).toBe(201);
    expect(await Bun.file(join(dir, "code", "components", "Badge.tsx")).exists()).toBe(false);
    expect(await heldFiles(dir)).toEqual({});
    const list = (await (await taker.api("/_api/packs")).json()) as any;
    expect(list.packs).toMatchObject([{ id: "prices", version: "1.1" }]);

    // Changed since: it stays, and another install would not write over it.
    await writeFile(join(dir, "library", "price-box.json"), item.replace("Price box", "Mine"));
    const third = await send(taker, first);
    const refused = await post(taker, "/_api/packs", { key: third });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("library/price-box.json");
    const gone = await taker.api("/_api/packs/prices", { method: "DELETE" });
    expect(await gone.json()).toEqual({ kept: ["library/price-box.json"] });
    expect(await Bun.file(join(dir, "cms.packs.json")).exists()).toBe(false);
  });

  test("that are none are refused", async () => {
    const engine = await startEngine(await tempDir());
    const key = await send(engine, "not a zip");
    const response = await post(engine, "/_api/packs/look", { key });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("not a zip");
    const inside = await post(engine, "/_api/packs/look", { url: "https://127.0.0.1/x.git" });
    expect(inside.status).toBe(400);
    expect(await inside.text()).toContain("own network");
  });
});

describe("templates", () => {
  test("carry the site, not its owner, and their code waits", async () => {
    const parent = await tempDir("parent");
    const dir = join(parent, "one");
    await mkdir(dir);
    const engine = await startEngine(dir);
    await engine.command("site.update", {
      set: {
        siteUrl: "https://mine.example",
        brief: "Secret plan",
        forms: { a: { to: ["me@example.com"], thanks: "Hi" } },
      },
    });
    await mkdir(join(dir, "code", "components"), { recursive: true });
    await writeFile(join(dir, "code", "components", "Badge.tsx"), BADGE);
    await writeFile(join(dir, ".env"), "KEY=1");
    await engine.site.flush();
    const zip = new Uint8Array(await (await engine.api("/_api/template")).arrayBuffer());
    const text = new TextDecoder("latin1").decode(zip);
    expect(text).toContain("pages/index.page.html");
    expect(text).not.toContain(".env");
    const made = await post(engine, "/_api/sites", {
      name: "Two",
      from: { key: await send(engine, zip) },
    });
    expect(await made.json()).toMatchObject({ site: { id: "two", name: "Two" } });
    const config = await readFile(join(parent, "two", "cms.config.json"), "utf8");
    expect(config).not.toMatch(/example|Secret/);
    expect(config).toContain("Hi");
    expect(Object.keys(await heldFiles(join(parent, "two")))).toEqual([
      "code/components/Badge.tsx",
    ]);

    // Something else in a zip makes no site, and leaves no folder.
    const bad = await post(engine, "/_api/sites", {
      name: "Three",
      from: { key: await send(engine, "nothing") },
    });
    expect(bad.status).toBe(400);
    expect(await Bun.file(join(parent, "three", "cms.config.json")).exists()).toBe(false);
  });

  test("come from a Git repository too", async () => {
    process.env.CMS_ALLOW_PRIVATE_HOOKS = "1";
    const parent = await tempDir("parent");
    const dir = join(parent, "one");
    await mkdir(dir);
    const engine = await startEngine(dir);
    await engine.site.flush();
    const repo = openRepo(dir);
    await repo.init();
    await repo.commit({ message: "All of it" });
    const made = await post(engine, "/_api/sites", {
      name: "From git",
      from: { url: `file:///${dir.replaceAll("\\", "/")}` },
    });
    expect(made.status, await made.clone().text()).toBe(201);
  });
});
