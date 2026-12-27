import { createRegistry } from "@pagestead/commands";
import { children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { expect, test } from "vitest";
import { canonicalize, parseSite, serializeSite } from "./index.ts";

// What the page and breakpoint commands produce must live in the site's files exactly.

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function run(doc: Document, name: string, input: unknown) {
  return registry.execute(name, input, { doc, actor, permissions: "*" });
}

function roundTrip(doc: Document): Record<string, string> {
  expect(validate(doc)).toEqual([]);
  const files = serializeSite(doc);
  const back = parseSite(files);
  expect(back).toEqual(canonicalize(doc));
  expect(serializeSite(back)).toEqual(files);
  return files;
}

function site(): { doc: Document; home: string; root: string } {
  const created = run(emptyDocument(), "page.create", { path: "/", title: "Home" });
  const { pageId: home, rootNodeId: root } = created.result as {
    pageId: string;
    rootNodeId: string;
  };
  const doc = run(created.doc, "node.insert", {
    parentId: root,
    node: {
      tag: "section",
      styles: { padding: "32px" },
      styleRules: [
        { breakpointId: "tablet", declarations: { padding: "16px" } },
        { breakpointId: "mobile", declarations: { padding: "8px", color: "red" } },
      ],
      children: [
        { tag: "h1", text: "Hello" },
        { tag: "p", text: "World" },
      ],
    },
  }).doc;
  return { doc, home, root };
}

test("page settings are written to the page file and read back", () => {
  const { doc, home } = site();
  const section = children(doc, doc.pages[home]!.rootNodeId)[0]!;
  const next = run(doc, "page.update", {
    id: home,
    title: "Welcome & more",
    meta: {
      description: 'Fast "and" small',
      lang: "fr",
      "og:image": "https://example.com/card.png",
      canonical: "https://example.com/",
      robots: "noindex",
      "cms:head":
        '<link rel="preconnect" href="https://fonts.example">\n<script>var a = 1 < 2;</script>',
      "cms:css": `[data-n="${section.id}"] > h1 { color: teal }\n`,
    },
  }).doc;
  const files = roundTrip(next);
  const html = files["pages/index.page.html"]!;
  expect(html).toContain('<meta name="description" content="Fast &quot;and&quot; small">');
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('<meta name="canonical" content="https://example.com/">');
  expect(html).toContain('<link rel="preconnect" href="https://fonts.example">');
  expect(files["pages/index.page.css"]).toContain("> h1 { color: teal }");
});

test("a renamed page moves to the file of its new path", () => {
  const { doc, home } = site();
  const next = run(doc, "page.update", { id: home, path: "/blog/first-post" }).doc;
  const files = roundTrip(next);
  expect(
    Object.keys(files)
      .filter((path) => path.startsWith("pages/"))
      .sort(),
  ).toEqual(["pages/blog/first-post.page.css", "pages/blog/first-post.page.html"]);
});

test("a duplicated page, a reordered list and a new home all round-trip", () => {
  let { doc, home } = site();
  const copy = run(doc, "page.duplicate", { id: home });
  doc = copy.doc;
  const copyId = (copy.result as { pageId: string }).pageId;
  doc = run(doc, "page.create", { path: "/about", title: "About" }).doc;
  roundTrip(doc);
  doc = run(doc, "page.reorder", { id: copyId, index: 0 }).doc;
  const files = roundTrip(doc);
  expect(files["pages/home-copy.page.html"]).toContain("cms:order");
  doc = run(doc, "page.setHome", { id: copyId }).doc;
  const swapped = roundTrip(doc);
  expect(swapped["pages/home-copy.page.html"]).toContain("<title>Home</title>");
  expect(swapped["pages/index.page.html"]).toContain("<title>Home copy</title>");
  doc = run(doc, "page.remove", { id: home }).doc;
  expect(Object.keys(roundTrip(doc))).not.toContain("pages/home-copy.page.html");
});

test("the copy of a page holds its text bare, like the original", () => {
  const { doc, home } = site();
  const files = roundTrip(run(doc, "page.duplicate", { id: home }).doc);
  const strip = (html: string) =>
    html
      .replace(/ data-n="[^"]*"/g, "")
      .replace(/<(title|meta name="cms:page"|link rel="stylesheet")[^\n]*\n/g, "");
  expect(strip(files["pages/home-copy.page.html"]!)).toBe(strip(files["pages/index.page.html"]!));
  expect(files["pages/home-copy.page.html"]).not.toContain("cms-text");
});

test("added, changed and removed breakpoints are the config file's list and the CSS's blocks", () => {
  let { doc } = site();
  doc = run(doc, "breakpoint.add", { label: "Small laptop", maxWidth: 1279 }).doc;
  doc = run(doc, "breakpoint.add", { label: "Wide", minWidth: 1600 }).doc;
  doc = run(doc, "breakpoint.update", { id: "tablet", label: "iPad", maxWidth: 1024 }).doc;
  let files = roundTrip(doc);
  expect(JSON.parse(files["cms.config.json"]!).breakpoints).toEqual([
    { id: "base", label: "Desktop" },
    { id: "small-laptop", label: "Small laptop", maxWidth: 1279 },
    { id: "tablet", label: "iPad", maxWidth: 1024 },
    { id: "mobile", label: "Mobile", maxWidth: 767 },
    { id: "wide", label: "Wide", minWidth: 1600 },
  ]);
  expect(files["pages/index.page.css"]).toContain("@media (max-width: 1024px)");

  doc = run(doc, "breakpoint.remove", { id: "mobile", moveStylesTo: "tablet" }).doc;
  files = roundTrip(doc);
  const css = files["pages/index.page.css"]!;
  expect(css).not.toContain("767px");
  expect(css).toMatch(/@media \(max-width: 1024px\) \{[^@]*color: red;[^@]*padding: 16px;/);

  doc = run(doc, "breakpoint.remove", { id: "tablet" }).doc;
  files = roundTrip(doc);
  expect(files["pages/index.page.css"]).not.toContain("@media");
});
