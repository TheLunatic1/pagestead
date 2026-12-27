import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { children, componentOf, componentRoot, slotFills, validate } from "@pagestead/doc";
import {
  type Component,
  Document,
  emptyDocument,
  type Node,
  type StyleDecl,
  styleDeclId,
  upgradeDocument,
  variantSourceId,
} from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { canonicalize, isSiteFile, parseSite, type SiteFiles, serializeSite } from "./index.ts";

const CONFIG = `{
  "version": 1,
  "name": "Site",
  "breakpoints": [
    { "id": "base", "label": "Desktop" },
    { "id": "mobile", "label": "Mobile", "maxWidth": 767 }
  ]
}
`;

/** A site as a person or an agent would write it: no ids anywhere. */
const HAND: SiteFiles = {
  "cms.config.json": CONFIG,
  "components/card.html": `<!doctype html>
<html>
<head>
<title>Card</title>
<meta name="cms:meta" content='{"cms:component":{"props":[{"name":"heading","type":"text"},{"name":"link","type":"link"}],"slots":[{"name":"body","nodeId":"card-body"}],"variants":[{"id":"featured","name":"Featured","group":"Style","props":{}}]}}'>
</head>
<body>
  <article data-n="card-root">
    <h3><cms-text data-bind-text="props.heading">Title</cms-text></h3>
    <div data-n="card-body"><p>Default body</p></div>
    <a href="/more" data-bind-href="props.link">More</a>
  </article>
</body>
</html>
`,
  "components/card.css": `[data-n="card-root"] {
  padding: 24px;
}
[data-n="card-root.featured"] {
  background: black;
}

@media (max-width: 767px) {
  [data-n="card-root"] {
    padding: 8px;
  }
}
`,
  "pages/index.page.html": `<!doctype html>
<html>
<head><title>Home</title></head>
<body>
  <x-card heading="Hello" variant="featured">
    <cms-slot name="body"><p>Mine</p></cms-slot>
  </x-card>
  <x-other>not a component of this site</x-other>
</body>
</html>
`,
};

describe("component files", () => {
  const doc = parseSite(HAND);

  test("a hand-written component and its instance read as the model says", () => {
    expect(validate(doc)).toEqual([]);
    const card = doc.components.card!;
    expect(card).toMatchObject({ id: "card", name: "Card" });
    expect(card.props.map((p) => p.name)).toEqual(["heading", "link"]);
    expect(card.slots).toEqual([{ name: "body", nodeId: "card-body" }]);
    const root = componentRoot(doc, card)!;
    expect(root).toMatchObject({ id: "card-root", tag: "article", pageId: "card" });
    expect(doc.styles[styleDeclId("card-root.featured", "base", "", "background")]?.value).toBe(
      "black",
    );
    expect(doc.styles[styleDeclId("card-root", "mobile", "", "padding")]?.value).toBe("8px");

    const page = Object.values(doc.pages)[0]!;
    // Custom elements sit in a line of text, so the line break between the two is a space.
    const [instance, other] = children(doc, page.rootNodeId).filter((n) => n.kind !== "text") as [
      Node,
      Node,
    ];
    // The tag of a component of this site makes an instance; any other x- tag is an element.
    expect(instance).toMatchObject({
      kind: "component",
      tag: "x-card",
      props: { heading: "Hello", variant: "featured" },
    });
    expect(componentOf(doc, instance)).toBe(card);
    expect(other).toMatchObject({ kind: "element", tag: "x-other" });
    const fill = slotFills(doc, instance.id).get("body")!;
    expect(fill.kind).toBe("slot");
    expect(children(doc, fill.id)[0]?.tag).toBe("p");
  });

  test("what is written reads back the same, from the first write on", () => {
    const files = serializeSite(doc);
    expect(Object.keys(files).sort()).toEqual([
      "cms.config.json",
      "components/card.css",
      "components/card.html",
      "pages/index.page.css",
      "pages/index.page.html",
      "styles/classes.css",
      "styles/tokens.css",
    ]);
    for (const path of Object.keys(files)) expect(isSiteFile(path), path).toBe(true);
    expect(parseSite(files)).toEqual(canonicalize(doc));
    expect(serializeSite(parseSite(files))).toEqual(files);
    // An instance needs no note of its kind, and an element named like one says so.
    expect(files["pages/index.page.html"]).toMatch(
      /<x-card data-n="[^"]+" heading="Hello" variant="featured">/,
    );
    expect(files["components/card.css"]).toContain('[data-n="card-root.featured"] {');
  });

  test("an element named like a component is kept an element", () => {
    const clash = structuredClone(doc);
    const other = Object.values(clash.nodes).find((n) => n.tag === "x-other")!;
    other.tag = "x-card";
    const files = serializeSite(clash);
    expect(files["pages/index.page.html"]).toContain('data-kind="element"');
    expect(parseSite(files)).toEqual(canonicalize(clash));
  });

  test("a component file that is not one is refused with its place", () => {
    expect(() => parseSite({ ...HAND, "components/Bad Name.html": "<body></body>" })).toThrow(
      /named after its id/,
    );
    expect(() => parseSite({ ...HAND, "components/card.css": ".free { color: red }\n" })).toThrow(
      /only the rules of its own elements/,
    );
    expect(() =>
      parseSite({
        ...HAND,
        "components/card.html": HAND["components/card.html"]!.replace(
          '"type":"text"',
          '"type":"nope"',
        ),
      }),
    ).toThrow(/cms:component/);
  });
});

describe("sites saved before components existed", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "pre-components");
  const read = (name: string) => readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n");

  test("files: the site opens, is valid, and is written back byte for byte", () => {
    const files: SiteFiles = {
      "cms.config.json": read("cms.config.json"),
      "styles/tokens.css": read("tokens.css"),
      "styles/classes.css": read("classes.css"),
      "pages/index.page.html": read("index.page.html"),
      "pages/index.page.css": read("index.page.css"),
    };
    const doc = parseSite(files);
    expect(validate(doc)).toEqual([]);
    expect(doc.components).toEqual({});
    // What looked like an instance or a slot before still is what it was: plain nodes.
    const kinds = Object.values(doc.nodes).map((n) => `${n.kind}:${n.tag ?? ""}`);
    expect(kinds).toContain("element:x-widget");
    expect(kinds).toContain("component:div");
    expect(kinds).toContain("slot:");
    expect(serializeSite(doc)).toEqual(files);
  });

  test("a stored document: the missing table reads as empty and nothing else changes", () => {
    const stored = JSON.parse(read("document.json")) as Record<string, unknown>;
    expect(stored.components).toBeUndefined();
    // As stored, it already passes: the Engine validates before it upgrades.
    expect(validate(stored as unknown as Document)).toEqual([]);
    const parsed = Document.parse(stored);
    expect(parsed).toEqual({ ...stored, components: {}, collections: {}, entries: {} });
    expect(upgradeDocument(stored)).toEqual(parsed);
    expect(validate(parsed)).toEqual([]);
    expect(parseSite(serializeSite(parsed))).toEqual(canonicalize(parsed));
  });
});

// ---------------------------------------------------------------------------

const text = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom("", " ", "a\nb", `"q" & 'p' <b>`, "{props.x}", "é ü 漢", "</title>", "-->"),
);
const partName = fc.constantFrom("a", "b", "label", "href-2", "x9");
const propType = fc.constantFrom("text", "richtext", "image", "link", "boolean", "select", "color");

const componentSite = fc
  .record({
    name: text.filter((s) => s.length > 0),
    props: fc.uniqueArray(
      fc.record(
        {
          name: partName,
          type: propType,
          label: text,
          default: text,
          options: fc.array(text, { maxLength: 3 }),
        },
        { requiredKeys: ["name", "type"] },
      ),
      { selector: (p) => p.name, maxLength: 4 },
    ),
    variants: fc.uniqueArray(
      fc.record({
        id: partName,
        name: text,
        group: text,
        props: fc.dictionary(partName, text, { maxKeys: 2 }),
      }),
      { selector: (v) => v.id, maxLength: 3 },
    ),
    slot: fc.boolean(),
    values: fc.dictionary(partName, text, { maxKeys: 3 }),
    variant: fc.array(partName, { maxLength: 3 }),
    value: text.filter((s) => s.length > 0),
    fill: fc.boolean(),
  })
  .map((r) => {
    const doc = emptyDocument();
    const node = (n: Partial<Node> & Pick<Node, "id" | "pageId" | "parentId" | "order">): Node => ({
      kind: "element",
      tag: "div",
      props: {},
      bindings: {},
      classes: [],
      ...n,
    });
    const add = (n: Node) => {
      doc.nodes[n.id] = n;
    };
    doc.pages.home = { id: "home", path: "/", title: "Home", meta: {}, rootNodeId: "body" };
    add(node({ id: "body", pageId: "home", parentId: null, order: "a0", tag: "body" }));
    add(node({ id: "frame", pageId: "btn", parentId: null, order: "a0", tag: "body" }));
    add(node({ id: "root", pageId: "btn", parentId: "frame", order: "a0", tag: "a" }));
    add(
      node({
        id: "label",
        pageId: "btn",
        parentId: "root",
        order: "a0",
        tag: "span",
        bindings: { "cms:html": "props.a", "cms:if": "props.b", title: "props.label" },
      }),
    );
    add({
      ...node({ id: "label.a0", pageId: "btn", parentId: "label", order: "a0" }),
      kind: "text",
      tag: undefined,
      text: r.value,
      bindings: { text: "props.label" },
    } as Node);
    add(node({ id: "inner", pageId: "btn", parentId: "root", order: "a1" }));
    const component: Component = {
      id: "btn",
      name: r.name,
      rootNodeId: "frame",
      props: r.props as Component["props"],
      variants: r.variants,
      slots: r.slot ? [{ name: "content", nodeId: "inner" }] : [],
    };
    doc.components.btn = component;
    const style = (sourceId: string, breakpointId: string, value: string) => {
      const d: StyleDecl = {
        id: styleDeclId(sourceId, breakpointId, "", "color"),
        sourceId,
        breakpointId,
        state: "",
        property: "color",
        value,
      };
      doc.styles[d.id] = d;
    };
    style("root", "base", "red");
    for (const variant of r.variants) {
      style(variantSourceId("root", variant.id), "base", "blue");
      style(variantSourceId("inner", variant.id), "mobile", "green");
    }
    const props: Record<string, string> = { ...r.values };
    if (r.variant.length > 0) props.variant = r.variant.join(" ");
    add({
      ...node({ id: "i1", pageId: "home", parentId: "body", order: "a0", tag: "x-btn", props }),
      kind: "component",
    });
    style("i1", "mobile", "black");
    if (r.slot && r.fill) {
      add({
        ...node({
          id: "s1",
          pageId: "home",
          parentId: "i1",
          order: "a0",
          props: { name: "content" },
        }),
        kind: "slot",
        tag: undefined,
      } as Node);
      add(node({ id: "p1", pageId: "home", parentId: "s1", order: "a0", tag: "p" }));
    }
    return JSON.parse(JSON.stringify(doc)) as Document;
  });

test("model -> files -> model is the identity for sites with components", async () => {
  await fc.assert(
    fc.property(componentSite, (doc) => {
      expect(validate(doc)).toEqual([]);
      const files = serializeSite(doc);
      const back = parseSite(files);
      expect(back).toEqual(canonicalize(doc));
      expect(validate(back)).toEqual([]);
      expect(serializeSite(back)).toEqual(files);
    }),
    { numRuns: 500 },
  );
}, 120_000);
