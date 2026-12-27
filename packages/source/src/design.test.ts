import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validate } from "@pagestead/doc";
import { Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, test } from "vitest";
import { parseSite, type SiteFiles, serializeSite } from "./index.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function readSite(name: string): SiteFiles {
  const files: SiteFiles = {};
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      else
        files[prefix + entry.name] = readFileSync(join(dir, entry.name), "utf8").replace(
          /\r\n/g,
          "\n",
        );
    }
  };
  walk(join(FIXTURES, name), "");
  return files;
}

describe("design system files", () => {
  const doc = parseSite(readSite("design"));

  test("a hand-written site reads into tag sources, classes and typed tokens", () => {
    expect(validate(doc)).toEqual([]);
    const sources = Object.values(doc.styleSources).map((s) => `${s.kind} ${s.id} ${s.name}`);
    expect(sources.sort()).toEqual([
      "class btn btn",
      "class card card",
      "class h1 h1",
      "tag tag-a a",
      "tag tag-body body",
      "tag tag-h1 h1",
    ]);
    expect(doc.styles["tag-h1|mobile||font-size"]?.value).toBe("2rem");
    expect(doc.styles["tag-a|base|:hover|color"]?.value).toBe("var(--brand)");
    expect(Object.fromEntries(Object.values(doc.tokens).map((t) => [t.name, t.kind]))).toEqual({
      brand: "color",
      "font-body": "font",
      "text-lg": "font-size",
      "space-4": "spacing",
      radius: "radius",
      "shadow-sm": "shadow",
      container: "size",
      plain: "other",
    });
    // Selectors that are more than one element name stay custom CSS, word for word.
    expect(doc.site.site?.customCss.classes).toContain(
      "h1 > em { font-style: normal }\nul li { margin: 0 }",
    );
    // The heading uses the class named h1, never the tag source.
    const heading = Object.values(doc.nodes).find((n) => n.tag === "h1");
    expect(heading?.classes).toEqual(["h1"]);
    expect(doc.site.site?.settings.classOrder).toEqual(["card", "btn"]);
  });

  test("it is written in the canonical form, and that form is stable", () => {
    const written = serializeSite(doc);
    expect(written).toEqual(readSite("design.expected"));
    expect(serializeSite(parseSite(written))).toEqual(written);
    expect(parseSite(written)).toEqual(doc);
  });

  test("tag sources that the selector cannot name are spelled out with a note", () => {
    const made = emptyDocument();
    made.styleSources.x1 = { id: "x1", kind: "tag", name: "p" };
    made.styleSources.x2 = { id: "x2", kind: "tag", name: "p" };
    made.styleSources["tag-li"] = { id: "tag-li", kind: "tag", name: "li" };
    made.styleSources.p = { id: "p", kind: "class", name: "p" };
    for (const [source, value] of [
      ["x1", "1px"],
      ["x2", "2px"],
      ["p", "3px"],
    ] as const)
      made.styles[`${source}|base||margin`] = {
        id: `${source}|base||margin`,
        sourceId: source,
        breakpointId: "base",
        state: "",
        property: "margin",
        value,
      };
    const files = serializeSite(made);
    expect(files["styles/classes.css"]).toBe(
      [
        "/* cms:tag tag-li li */",
        "/* cms:tag x1 p */",
        "/* cms:tag x2 p */",
        '/* cms:style {"source":"x2","breakpoint":"base","state":"","property":"margin","value":"2px"} */',
        "p {",
        "  margin: 1px;",
        "}",
        ".p {",
        "  margin: 3px;",
        "}",
        "",
      ].join("\n"),
    );
    expect(parseSite(files)).toEqual(made);
  });

  test("every document of the format before tag sources and typed tokens is still valid", () => {
    // The change is additive: two enums gained values, nothing was renamed or removed.
    const old = parseSite(readSite("landing"));
    expect(Document.safeParse(old).success).toBe(true);
    for (const source of Object.values(old.styleSources)) expect(source.kind).toBe("class");
    expect(() => parseSite({ "styles/classes.css": "/* cms:tag bad id here */\n" })).toThrow(
      /expected/,
    );
  });
});
