import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build as buildSite } from "./build/index.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

async function open() {
  const dir = await tempDir("languages");
  const run = await startEngine(dir, {
    engine: { sandboxPreview: false, siteUrl: "https://two.example" },
  });
  await run.command("site.setUrl", { url: "https://two.example" });
  const page = async (path: string, title: string) =>
    (await run.command<{ rootNodeId: string }>("page.create", { path, title })).rootNodeId;
  const add = (parentId: string, node: unknown) =>
    run.command("node.insert", { parentId, index: 0, node });
  const get = async (path: string) => {
    const answer = await fetch(`${run.url}${path}`, { redirect: "manual" });
    return { status: answer.status, html: await answer.text(), headers: answer.headers };
  };
  return { dir, run, page, add, get };
}

test("a second language has every page at its own address", async () => {
  const { dir, run, page, add, get } = await open();
  const about = await page("/about", "About us");
  await add(about, {
    tag: "nav",
    props: { "data-languages": "" },
    children: [{ tag: "a", props: { href: "/" }, text: "English" }],
  });
  await add(about, { tag: "img", props: { src: "/x.png", alt: "A red boat" } });
  await add(about, { tag: "a", props: { href: "/about?a=1#b" }, text: "Read more" });
  await add(about, { tag: "a", props: { href: "/files/menu.pdf" }, text: "Menu" });
  await run.command("languages.set", { others: ["fr"] });
  await run.command("translation.set", {
    language: "fr",
    texts: [
      { text: "About us", translation: "À propos" },
      { text: "Read more", translation: "Lire la suite" },
      { text: "A red boat", translation: "Un bateau rouge" },
    ],
  });

  const main = await get("/about");
  expect(main.html).toContain('<html lang="en">');
  expect(main.html).toContain("Read more");
  expect(main.html).toMatch(
    /<link rel="alternate" hreflang="fr" href="https:\/\/two.example\/fr\/about"/i,
  );
  expect(main.html).toContain('<a href="/fr/about" hreflang="fr" lang="fr">Français</a>');
  expect(main.html).toMatch(
    /<a href="\/about" hreflang="en" lang="en" aria-current="true">English/,
  );

  const other = await get("/fr/about");
  expect(other.status).toBe(200);
  expect(other.html).toContain('<html lang="fr">');
  expect(other.html).toContain("<title>À propos</title>");
  expect(other.html).toContain('alt="Un bateau rouge"');
  expect(other.html).toMatch(/<a href="\/fr\/about\?a=1#b"[^>]*>Lire la suite<\/a>/);
  // Files are the same for everybody, and what has no translation stays as it is.
  expect(other.html).toMatch(/<a href="\/files\/menu.pdf"[^>]*>Menu<\/a>/);
  expect(other.html).toContain('rel="canonical" href="https://two.example/fr/about"');
  expect((await get("/fr")).status).toBe(200);
  expect((await get("/fr/")).headers.get("location")).toBe("/fr");
  expect((await get("/fr/nothing")).status).toBe(404);
  expect((await get("/de/about")).status).toBe(404);
  expect((await get("/sitemap.xml")).html).toContain("<loc>https://two.example/fr/about</loc>");

  // The files are what a translator knows, and a fresh copy has them.
  await run.site.flush();
  const file = JSON.parse(await readFile(join(dir, "languages", "fr.json"), "utf8"));
  expect(file).toEqual({
    "A red boat": "Un bateau rouge",
    "About us": "À propos",
    "Read more": "Lire la suite",
  });
  const out = await tempDir("languages-out");
  await buildSite({ dir: run.site.dir, doc: run.site.doc }, { target: "static", outDir: out });
  expect(await readFile(join(out, "fr", "about", "index.html"), "utf8")).toContain("Lire la suite");

  await run.command("languages.set", { others: [] });
  expect((await get("/fr/about")).status).toBe(404);
});

test("what comes from other companies waits for the visitor's yes", async () => {
  const { run, page, add, get } = await open();
  const film = await page("/film", "Film");
  await add(film, { tag: "iframe", props: { src: "https://video.example/1", title: "Film" } });
  const { id } = Object.values(run.site.doc.pages).find(({ path }) => path === "/film")!;
  await run.command("page.update", {
    id,
    meta: {
      "cms:head":
        '<script src="https://count.example/a.js" async></script><script data-necessary>keep()</script><script type="application/ld+json">{}</script>',
    },
  });
  expect((await get("/film")).html).toContain('src="https://video.example/1"');
  await run.command("site.update", { set: { consent: { on: true, text: "Cookies </script>?" } } });
  const { html } = await get("/film");
  expect(html).toContain('data-consent-src="https://video.example/1"');
  expect(html).not.toMatch(/ src="https:\/\/video/);
  expect(html).toMatch(
    /<script src="https:\/\/count.example\/a.js" async="" data-consent-type="" type="text\/plain">/,
  );
  expect(html).toContain('<script data-necessary="">keep()</script>');
  expect(html).toContain('<script type="application/ld+json">{}</script>');
  expect(html).toContain("Cookies \\u003c/script>?");
  // A page with nothing to ask about does not ask.
  expect((await get("/")).html).not.toContain("cms-consent");
});
