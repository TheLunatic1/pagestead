import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRegistry } from "../../commands/src/index.ts";
import { renderPageToHtml } from "../../renderer/src/index.ts";
import { type Document, emptyDocument } from "../../schema/src/index.ts";
import { buildTemplate, LIBRARY, type LibraryItem, libraryNode, TEMPLATES } from "../src/index.ts";
import { token } from "../src/tokens.ts";

/**
 * Writes every built-in item and every page of every template as the HTML a visitor
 * would get, for the browser tests that measure and photograph them.
 *
 *   bun packages/library/scripts/render.ts <out dir>
 *
 * out/items/<theme>/<id>.html   one item alone on a page, in the default and a dark theme
 * out/templates/<id>/<n>.html   the pages of a template
 * out/manifest.json             what was written
 */

const out = process.argv[2];
if (!out) {
  console.error("usage: bun packages/library/scripts/render.ts <out dir>");
  process.exit(2);
}

const registry = createRegistry();
const actor = { kind: "system", id: "render" } as const;

/** A second theme, to show that nothing in an item assumes a light page. */
const DARK =
  ":root{color-scheme:dark;--color-bg:#101012;--color-surface:#1a1a1e;--color-text:#f4f4f5;--color-muted:#a1a1aa;" +
  "--color-border:#2e2e33;--color-accent:#ff8a3d;--color-accent-text:#ff8a3d;--color-on-accent:#1a1005;--radius:16px;" +
  '--font-heading:Georgia,"Times New Roman",serif}';

function pageOf(item: LibraryItem, theme: "default" | "dark"): string {
  let doc: Document = emptyDocument();
  const run = (name: string, input: unknown) => {
    const done = registry.execute(name, input, { doc, actor, permissions: "*" });
    doc = done.doc;
    return done.result;
  };
  const page = run("page.create", { path: "/", title: item.name }) as {
    pageId: string;
    rootNodeId: string;
  };
  run("style.set", {
    sourceId: page.rootNodeId,
    declarations: {
      margin: "0",
      "background-color": token("color-bg"),
      color: token("color-text"),
      "font-family": token("font-body"),
      // An element is not a full-width band: give it the room a column would.
      ...(item.category === "elements" ? { padding: "24px" } : {}),
    },
  });
  if (theme === "dark") run("site.update", { customCss: { tokens: DARK } });
  run("node.insert", { parentId: page.rootNodeId, node: libraryNode(item, doc, "t1") });
  return renderPageToHtml(doc, page.pageId, { mode: "publish" });
}

const write = (file: string, text: string) => {
  const target = path.join(out, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
};

const items = LIBRARY.map((item) => {
  for (const theme of ["default", "dark"] as const)
    write(`items/${theme}/${item.id}.html`, pageOf(item, theme));
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    group: item.group,
    family: item.family?.id ?? item.id,
    previewWidth: item.previewWidth,
  };
});

const templates = TEMPLATES.map((template) => {
  const { doc } = buildTemplate(template);
  const pages = Object.values(doc.pages)
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((page, index) => {
      write(
        `templates/${template.id}/${index}.html`,
        renderPageToHtml(doc, page.id, { mode: "publish" }),
      );
      return { path: page.path, file: `templates/${template.id}/${index}.html` };
    });
  return { id: template.id, name: template.name, pages };
});

write("manifest.json", JSON.stringify({ items, templates }, null, 2));
console.log(`${items.length} items, ${templates.length} templates`);
