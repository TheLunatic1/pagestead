import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { children, validate } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { templateDir, templateFiles } from "../../scripts/templates.ts";
import { buildTemplate, pictureFile, picturesOf, TEMPLATES } from "../index.ts";

function tagsOf(doc: Document, id: string, out: string[] = []): string[] {
  const node = doc.nodes[id];
  if (node?.kind === "element" && node.tag) out.push(node.tag);
  for (const child of children(doc, id)) tagsOf(doc, child.id, out);
  return out;
}

function hrefsOf(doc: Document): string[] {
  return Object.values(doc.nodes)
    .filter((node) => node.tag === "a" || node.tag === "x-button")
    .map((node) => node.props.href ?? node.props.link)
    .filter((href): href is string => typeof href === "string");
}

function filesIn(dir: string, base = ""): string[] {
  return readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((entry) => {
    const relative = base ? `${base}/${entry.name}` : entry.name;
    if (entry.name.startsWith(".")) return [];
    return entry.isDirectory() ? filesIn(dir, relative) : [relative];
  });
}

describe("templates", () => {
  it("there are between five and eight, with ids and names of their own", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(5);
    expect(TEMPLATES.length).toBeLessThanOrEqual(8);
    expect(new Set(TEMPLATES.map((template) => template.id)).size).toBe(TEMPLATES.length);
    expect(new Set(TEMPLATES.map((template) => template.name)).size).toBe(TEMPLATES.length);
  });

  describe.each(TEMPLATES.map((template) => [template.id, template] as const))(
    "%s",
    (_, template) => {
      const built = buildTemplate(template);

      it("builds a valid document, the same one every time", () => {
        expect(validate(built.doc)).toEqual([]);
        expect(buildTemplate(template).doc).toEqual(built.doc);
      });

      it("has a home page, and every page opens with its only h1", () => {
        expect(built.pages.map((page) => page.path)).toContain("/");
        for (const page of built.pages) {
          const record = built.doc.pages[page.pageId];
          const headings = tagsOf(built.doc, record?.rootNodeId ?? "").filter((tag) =>
            /^h[1-6]$/.test(tag),
          );
          expect(headings[0], page.path).toBe("h1");
          expect(
            headings.filter((tag) => tag === "h1"),
            page.path,
          ).toHaveLength(1);
          const levels = headings.map((tag) => Number(tag.slice(1)));
          for (const [index, level] of levels.entries())
            expect(
              level - (levels[index - 1] ?? 0),
              `${page.path} heading ${index}`,
            ).toBeLessThanOrEqual(1);
        }
      });

      it("links between pages lead to pages it has", () => {
        const paths = new Set(built.pages.map((page) => page.path));
        const internal = hrefsOf(built.doc).filter((href) => href.startsWith("/"));
        if (built.pages.length > 1) expect(internal.length).toBeGreaterThan(0);
        for (const href of internal) expect(paths, href).toContain(href.split("#")[0]);
      });

      it("says nothing of the built-in placeholder brand", () => {
        const words = Object.values(built.doc.nodes)
          .map((node) => `${node.text ?? ""} ${Object.values(node.props).join(" ")}`)
          .join("\n");
        if (template.brand) expect(words).not.toMatch(/\bacme\b/i);
      });

      it("takes the site's name when one is given", () => {
        const named = buildTemplate(template, { name: "Another name" }).doc;
        expect(named.site.site?.name).toBe("Another name");
      });

      it(`templates/${template.id} is what the template writes`, () => {
        const dir = templateDir(template.id);
        // Run `bun packages/library/scripts/templates.ts` after changing a template or a section.
        expect(existsSync(dir), dir).toBe(true);
        const files = templateFiles(template.id);
        const pictures = picturesOf(template).map((name) => `public/uploads/${pictureFile(name)}`);
        expect(filesIn(dir).sort()).toEqual([...Object.keys(files), ...pictures].sort());
        for (const [file, text] of Object.entries(files)) {
          const onDisk = readFileSync(path.join(dir, ...file.split("/")), "utf8");
          // A checkout may have turned line ends into the platform's.
          expect(onDisk.replaceAll("\r\n", "\n"), file).toBe(text.replaceAll("\r\n", "\n"));
        }
      });
    },
  );
});
