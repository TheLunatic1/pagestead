import { afterAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "./build/index.ts";
import { cleanup, startEngine, tempDir } from "./testing.ts";

afterAll(cleanup);

// Old addresses, feeds and the site's own address, as visitors and hosts meet them.

async function site() {
  const dir = await tempDir("web");
  const engine = await startEngine(dir);
  const { command } = engine;
  await command("collection.create", {
    name: "Posts",
    fields: [
      { name: "title", type: "text" },
      { name: "date", type: "date" },
      { name: "summary", type: "longtext" },
    ],
  });
  const page = await command<{ pageId: string }>("page.create", {
    path: "/blog/[slug]",
    title: "{entry.title}",
  });
  await command("page.setCollection", { id: page.pageId, collectionId: "posts" });
  const add = (title: string, date: string, status = "published") =>
    command("entry.create", {
      collectionId: "posts",
      status,
      values: { title, date, summary: `All about ${title} & more` },
    });
  await add("First", "2026-01-01");
  await add("Second", "2026-02-01");
  await add("Secret", "2026-03-01", "draft");
  await command("redirect.set", { from: "/old", to: "/blog/first" });
  await command("redirect.set", { from: "/news/*", to: "/blog/*", temporary: true });
  await command("redirect.set", { from: "/away", to: "https://example.org/x" });
  await command("redirect.set", { from: "/café", to: "/" });
  // The page keeps its address, whatever a redirect says.
  await command("redirect.set", { from: "/blog/second", to: "/" });
  const get = (path: string) => fetch(`${engine.url}${path}`, { redirect: "manual" });
  return Object.assign(engine, { dir, get });
}

test("the server answers an old address with a redirect", async () => {
  const { get } = await site();
  const seen = async (path: string) => {
    const response = await get(path);
    return [response.status, response.headers.get("location")];
  };
  expect(await seen("/old?a=1")).toEqual([301, "/blog/first?a=1"]);
  expect(await seen("/old/")).toEqual([308, "/old"]);
  expect(await seen("/news/second")).toEqual([302, "/blog/second"]);
  expect(await seen("/away")).toEqual([301, "https://example.org/x"]);
  expect(await seen("/caf%C3%A9")).toEqual([301, "/"]);
  expect(await seen("/blog/second")).toEqual([200, null]);
  expect(await seen("/nowhere")).toEqual([404, null]);
});

test("a collection with dates has a feed, newest first and without drafts", async () => {
  const { get, command } = await site();
  await command("site.setUrl", { url: "https://example.com" });
  const response = await get("/blog/rss.xml");
  expect(response.headers.get("content-type")).toContain("application/rss+xml");
  const xml = await response.text();
  expect(xml.indexOf("Second")).toBeLessThan(xml.indexOf("First"));
  expect(xml).not.toContain("Secret");
  expect(xml).toContain("<link>https://example.com/blog/first</link>");
  expect(xml).toContain("<pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate>");
  expect(xml).toContain("All about First &amp; more");
  const html = await (await get("/blog/first")).text();
  expect(html).toContain('href="/blog/rss.xml"');
  expect(html).toContain('<link rel="canonical" href="https://example.com/blog/first"/>');
});

test("a site that hides from search engines says so on every page and lists none", async () => {
  const { get, command } = await site();
  await command("site.update", { set: { hideFromSearch: true } });
  expect(await (await get("/blog/first")).text()).toContain(
    '<meta name="robots" content="noindex"',
  );
  expect(await (await get("/sitemap.xml")).text()).not.toContain("<url>");
});

test("a build carries redirects and feeds to every kind of host", async () => {
  const engine = await site();
  await engine.command("site.setUrl", { url: "https://example.com" });
  const source = { dir: engine.dir, doc: engine.site.doc };
  const out = await tempDir("web-out");
  const read = (path: string) => readFile(join(out, path), "utf8");

  const plain = await build(source, { target: "static", outDir: out });
  expect(plain.warnings).toEqual([]);
  expect(await read("_redirects")).toBe(
    "/away https://example.org/x 301\n/caf%C3%A9 / 301\n/old /blog/first 301\n/news/* /blog/:splat 302\n",
  );
  expect(await read("old/index.html")).toContain('content="0; url=/blog/first"');
  expect(await read("blog/second/index.html")).toContain("<title>Second</title>");
  expect(await read("blog/rss.xml")).toContain("https://example.com/blog/second");
  expect(await read("sitemap.xml")).toContain("https://example.com/blog/second");

  await build(source, { target: "static", outDir: out, hostConfigs: ["netlify", "render"] });
  const netlify = Bun.TOML.parse(await read("netlify.toml")) as { redirects: unknown[] };
  expect(netlify.redirects[3]).toEqual({
    from: "/news/*",
    to: "/blog/:splat",
    status: 302,
    force: true,
  });
  const render = Bun.YAML.parse(await read("render.yaml")) as {
    services: { routes: unknown[] }[];
  };
  expect(render.services[0]?.routes[3]).toEqual({
    type: "redirect",
    source: "/news/*",
    destination: "/blog/*",
  });

  const vercel = await tempDir("web-vercel");
  await build(source, { target: "vercel", outDir: vercel });
  const config = JSON.parse(await readFile(join(vercel, ".vercel/output/config.json"), "utf8"));
  const route = config.routes.find((r: { src?: string }) => r.src?.startsWith("^/news"));
  expect("/news/a/b".replace(new RegExp(route.src), route.headers.Location)).toBe("/blog/a/b");
  expect(await Bun.file(join(vercel, ".vercel/output/static/old/index.html")).exists()).toBe(false);
});
