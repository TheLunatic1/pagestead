import { afterAll, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "./build/index.ts";
import { isNoindex } from "./build/sitemap.ts";
import { cleanup, startEngine, tempDir } from "./testing.ts";

afterAll(cleanup);

// What the Pages panel's settings become on the published site, in a build and on the server.

async function fixture() {
  const dir = await tempDir("pages");
  await mkdir(join(dir, "public"), { recursive: true });
  await writeFile(join(dir, "public/icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  const engine = await startEngine(dir, { site: { watch: false } });
  const home = Object.values(engine.site.doc.pages)[0]!;
  await engine.command("page.update", {
    id: home.id,
    title: "Northwind",
    meta: {
      description: "Coffee, roasted <fresh>",
      lang: "de",
      "og:image": "https://example.com/card.png",
      canonical: "https://example.com/",
      "cms:head": '<script async src="https://stats.example/s.js"></script>',
      "cms:css": "h1 { letter-spacing: 1px }",
    },
  });
  const draft = await engine.command<{ pageId: string }>("page.create", {
    path: "/draft",
    title: "Draft",
  });
  await engine.command("page.update", { id: draft.pageId, meta: { robots: "noindex, nofollow" } });
  await engine.command("page.create", { path: "/about", title: "About" });
  const missing = await engine.command<{ rootNodeId: string }>("page.create", {
    path: "/404",
    title: "Nothing here",
  });
  await engine.command("node.insert", {
    parentId: missing.rootNodeId,
    node: { tag: "h1", text: "We could not find that" },
  });
  await engine.command("site.update", { set: { favicon: "/icon.svg" } });
  await engine.site.flush();
  return Object.assign(engine, { dir });
}

test("isNoindex reads the robots setting", () => {
  expect(isNoindex({ meta: { robots: "noindex" } })).toBe(true);
  expect(isNoindex({ meta: { robots: "NoIndex, nofollow" } })).toBe(true);
  expect(isNoindex({ meta: { robots: "none" } })).toBe(true);
  expect(isNoindex({ meta: { robots: "index, follow" } })).toBe(false);
  expect(isNoindex({ meta: { robots: "noindexing" } })).toBe(false);
  expect(isNoindex({ meta: { robots: true } })).toBe(false);
  expect(isNoindex({ meta: {} })).toBe(false);
});

test("a build writes the page settings, the site icon, a sitemap without hidden pages, and the designed 404", async () => {
  const site = await fixture();
  const outDir = join(await tempDir("out"), "dist");
  const result = await build(site.site, {
    target: "static",
    outDir,
    siteUrl: "https://example.com",
  });
  expect(result.files).toEqual([
    ".cms-build",
    "404.html",
    "about.md",
    "about/index.html",
    "draft/index.html",
    "icon.svg",
    "index.html",
    "index.md",
    "llms.txt",
    "robots.txt",
    "sitemap.xml",
  ]);
  expect(result.warnings).toEqual([]);

  const read = (file: string) => readFile(join(outDir, file), "utf8");
  const home = await read("index.html");
  const head = home.slice(0, home.indexOf("</head>"));
  expect(home).toStartWith('<!DOCTYPE html><html lang="de">');
  expect(head).toContain("<title>Northwind</title>");
  expect(head).toContain('<meta name="description" content="Coffee, roasted &lt;fresh&gt;"/>');
  expect(head).toContain('<meta property="og:image" content="https://example.com/card.png"/>');
  expect(head).toContain('<meta name="twitter:card" content="summary_large_image"/>');
  expect(head).toContain('<link rel="canonical" href="https://example.com/"/>');
  expect(head).toContain('<link rel="icon" href="/icon.svg"/>');
  expect(head).toContain("h1 { letter-spacing: 1px }");
  expect(head).toEndWith('<script async src="https://stats.example/s.js"></script>');
  expect(head).not.toContain("cms:");

  const draft = await read("draft/index.html");
  expect(draft).toContain('<meta name="robots" content="noindex, nofollow"/>');
  expect(draft).toContain('<link rel="icon" href="/icon.svg"/>');

  const sitemap = await read("sitemap.xml");
  expect(sitemap).toContain("<loc>https://example.com/</loc>");
  expect(sitemap).toContain("<loc>https://example.com/about</loc>");
  expect(sitemap).not.toContain("draft");
  expect(sitemap).not.toContain("404");
  expect(await read("robots.txt")).toBe(
    "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n",
  );
  expect(await read("404.html")).toContain("<h1>We could not find that</h1>");

  // The server sends the same pages and the same sitemap.
  expect(await (await fetch(`${site.url}/`)).text()).toBe(home);
  const missing = await fetch(`${site.url}/no-such-page`);
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe(await read("404.html"));
  const served = await (await fetch(`${site.url}/sitemap.xml`)).text();
  expect(served).toContain("/about</loc>");
  expect(served).not.toContain("draft");
});

test("a build says when the site icon is not a file of the site", async () => {
  const site = await fixture();
  await site.command("site.update", { set: { favicon: "/missing.png" } });
  const result = await build(site.site, {
    target: "static",
    outDir: join(await tempDir("out"), "dist"),
    siteUrl: "https://example.com",
  });
  expect(result.warnings).toEqual([
    "the site icon /missing.png is not in public/, so pages link to a file that is missing",
  ]);
  // An icon somewhere else on the web is not the build's to check.
  await site.command("site.update", { set: { favicon: "https://cdn.example/i.png" } });
  const elsewhere = await build(site.site, {
    target: "static",
    outDir: join(await tempDir("out"), "dist"),
    siteUrl: "https://example.com",
  });
  expect(elsewhere.warnings).toEqual([]);
});
