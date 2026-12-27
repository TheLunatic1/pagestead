import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { staticFiles } from "./build/index.ts";
import { pageMarkdown, pageOfMarkdown } from "./page-markdown.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

test("a page becomes its words", () => {
  const html = `<!doctype html><html><head><title>Bakery</title></head><body>
    <nav><a href="/x">Menu</a></nav>
    <section><h2>Our <em>bread</em></h2><p>Baked <strong>daily </strong>at <a href="/shop">the shop</a>.<br>Come by.</p>
    <ul><li>Rye</li><li><p>Spelt</p><ul><li>dark</li></ul></li></ul>
    <a href="/rye"><h3>Rye loaf</h3><p>4 euros</p></a>
    <img src="/uploads/a.png" alt="A loaf"><img src="/b.png" alt="">
    <table><tr><th>Day</th><th>Open</th></tr><tr><td>Mon</td><td>8|18</td></tr></table>
    <pre><code>a  b
c</code></pre><blockquote><p>Good.</p><p>Really.</p></blockquote>
    <script>alert(1)</script><span aria-hidden="true">*</span></section>
    <footer>2026</footer></body></html>`;
  expect(pageMarkdown(html, "https://b.example").trimEnd().split("\n\n")).toEqual(
    [
      "# Bakery",
      "## Our *bread*",
      "Baked **daily** at [the shop](https://b.example/shop).  \nCome by.",
      "- Rye\n- Spelt\n\n  - dark",
      "### Rye loaf",
      "4 euros",
      "![A loaf](https://b.example/uploads/a.png)",
      "| Day | Open |\n| --- | --- |\n| Mon | 8\\|18 |",
      "```\na  b\nc\n```",
      "> Good.\n> \n> Really.",
    ]
      .join("\n\n")
      .split("\n\n"),
  );
});

test("addresses of the copies", () => {
  expect(pageOfMarkdown("/index.md")).toBe("/");
  expect(pageOfMarkdown("/blog/a.md")).toBe("/blog/a");
  expect(pageOfMarkdown("/blog/a")).toBeUndefined();
});

test("served and built alike; what hides from search is not offered; own files win", async () => {
  const run = await startEngine(await tempDir("markdown"));
  await run.command("page.create", { path: "/about", title: "About us" });
  await run.command("page.create", { path: "/quiet", title: "Quiet" });
  const page = (path: string) =>
    Object.values(run.site.server.doc.pages).find((each) => each.path === path)!;
  await run.command("page.update", {
    id: page("/about").id,
    meta: { description: "Who we are" },
  });
  await run.command("page.update", { id: page("/quiet").id, meta: { robots: "noindex" } });

  const get = async (path: string) => {
    const response = await fetch(`${run.url}${path}`);
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      text: await response.text(),
    };
  };
  const about = await get("/about.md");
  expect(about).toMatchObject({ status: 200, type: "text/markdown; charset=utf-8" });
  expect(about.text).toStartWith("# About us\n");
  expect((await get("/quiet.md")).status).toBe(404);
  expect((await get("/nothing.md")).status).toBe(404);
  const list = await get("/llms.txt");
  expect(list.status).toBe(200);
  expect(list.text).toContain("/about.md): Who we are");
  expect(list.text).toContain("/index.md)");
  expect(list.text).not.toContain("quiet");

  const source = { doc: run.site.server.doc, dir: run.site.dir } as Parameters<
    typeof staticFiles
  >[0];
  const built = (await staticFiles(source, run.url)).files;
  expect(String(built.get("about.md"))).toBe(about.text);
  expect(String(built.get("llms.txt"))).toBe(list.text);
  expect(built.has("quiet.md")).toBe(false);

  await mkdir(join(run.site.dir, "public"), { recursive: true });
  await writeFile(join(run.site.dir, "public", "llms.txt"), "mine\n");
  expect((await get("/llms.txt")).text).toBe("mine\n");
  const own = (await staticFiles(source, run.url)).files.get("llms.txt")!;
  expect(typeof own === "string" ? own : new TextDecoder().decode(own)).toBe("mine\n");

  await run.command("site.update", { set: { hideFromSearch: true } });
  expect((await get("/about.md")).status).toBe(404);
});
