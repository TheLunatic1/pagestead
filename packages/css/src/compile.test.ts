import { type Document, emptyDocument, type Node, styleDeclId } from "@pagestead/schema";
import * as csstree from "css-tree";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  classOrder,
  compileCss,
  compileCustom,
  compileFonts,
  compileSheets,
  compileSource,
  compileTokens,
  customCssNodeIds,
  inlineVar,
  isSafeValue,
  isValidState,
  nodeSelector,
  renameVar,
  sourceOrder,
  splitDeclarations,
  varRefs,
} from "./index.ts";

interface Found {
  media: string | null;
  selector: string;
  prop: string;
  value: string;
}

/** Read the sheet back with an independent, error-tolerant parser. */
function ast(css: string): csstree.CssNode {
  return csstree.parse(css, {
    parseValue: false,
    parseCustomProperty: false,
    parseRulePrelude: false,
    parseAtrulePrelude: false,
  });
}

function parse(css: string): Found[] {
  const found: Found[] = [];
  csstree.walk(ast(css), {
    visit: "Declaration",
    enter(decl) {
      const media = this.atrule?.prelude ? csstree.generate(this.atrule.prelude) : null;
      found.push({
        media: media?.replace(/:\s*/g, ": ") ?? null,
        selector: this.rule ? csstree.generate(this.rule.prelude) : "",
        prop: decl.property,
        value: csstree.generate(decl.value).trim() + (decl.important ? " !important" : ""),
      });
    },
  });
  return found;
}

function selectors(css: string): string[] {
  const out: string[] = [];
  csstree.walk(ast(css), {
    visit: "Rule",
    enter(rule) {
      out.push(csstree.generate(rule.prelude));
    },
  });
  return out;
}

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id,
    pageId: "p1",
    parentId: "root",
    order: "a0",
    kind: "element",
    tag: "div",
    props: {},
    bindings: {},
    classes: [],
    ...extra,
  };
}

function baseDoc(): Document {
  const doc = emptyDocument();
  doc.pages.p1 = { id: "p1", path: "/", title: "Home", meta: {}, rootNodeId: "root" };
  doc.nodes.root = node("root", { parentId: null, tag: "body" });
  return doc;
}

function style(
  doc: Document,
  sourceId: string,
  property: string,
  value: string,
  breakpointId = "base",
  state = "",
): void {
  const id = styleDeclId(sourceId, breakpointId, state, property);
  doc.styles[id] = { id, sourceId, breakpointId, state, property, value };
}

function sample(): Document {
  const doc = baseDoc();
  doc.styleSources.c1 = { id: "c1", kind: "class", name: "card" };
  doc.nodes.n1 = node("n1", { classes: ["c1"] });
  doc.tokens.t1 = {
    id: "t1",
    kind: "color",
    name: "brand",
    value: "#f00",
    modes: { dark: "#fff" },
  };
  style(doc, "c1", "padding", "2rem");
  style(doc, "c1", "padding", "1rem", "tablet");
  style(doc, "c1", "color", "var(--brand)", "base", ":hover");
  style(doc, "n1", "padding", "3rem");
  style(doc, "n1", "padding", "0.5rem", "mobile");
  style(doc, "n1", "content", '"x"', "base", "::before");
  return doc;
}

describe("compileCss", () => {
  it("keeps things still under the mouse on the canvas, and draws other states whole", () => {
    const doc = sample();
    style(doc, "n1", "transform", "scale(2)", "base", ":hover");
    style(doc, "n1", "transform", "translateX(20px)", "base", ":checked");
    const drawn = compileCss(doc, { mode: "canvas" });
    expect(drawn).not.toContain("scale(2)");
    expect(drawn).toContain("translateX(20px)");
    expect(compileCss(doc, { mode: "publish" })).toContain("scale(2)");
  });

  it("prints tokens, classes and local styles in canvas mode", () => {
    expect(compileCss(sample(), { mode: "canvas" })).toBe(
      [
        ":root {",
        "  color-scheme: light;",
        "  --brand: #f00;",
        "}",
        "@media (prefers-color-scheme: dark) {",
        "  :root:not([data-theme]) {",
        "    color-scheme: dark;",
        "    --brand: #fff;",
        "  }",
        "}",
        '[data-theme="dark"] {',
        "  color-scheme: dark;",
        "  --brand: #fff;",
        "}",
        '[data-theme="light"] {',
        "  color-scheme: light;",
        "  --brand: #f00;",
        "}",
        ".card {",
        "  padding: 2rem;",
        "}",
        ".card:hover {",
        "  color: var(--brand);",
        "}",
        "@media (max-width: 991px) {",
        "  .card {",
        "    padding: 1rem;",
        "  }",
        "}",
        '[data-n="n1"] {',
        "  padding: 3rem;",
        "}",
        '[data-n="n1"]::before {',
        '  content: "x";',
        "}",
        "@media (max-width: 767px) {",
        '  [data-n="n1"] {',
        "    padding: 0.5rem;",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("uses a generated class and no data-n in publish mode", () => {
    const css = compileCss(sample(), { mode: "publish" });
    expect(css).not.toContain("data-n");
    expect(css).toContain(".n\\:n1 {");
    expect(css).toContain(".n\\:n1::before {");
  });

  it("minifies to the same declarations", () => {
    const doc = sample();
    const min = compileCss(doc, { mode: "publish", minify: true });
    expect(min).not.toContain("\n");
    expect(min).toContain(".card{padding:2rem}");
    expect(min).toContain("@media (max-width:991px){.card{padding:1rem}}");
    expect(parse(min)).toEqual(parse(compileCss(doc, { mode: "publish" })));
  });

  it("is exactly the token sheet followed by each source in sourceOrder", () => {
    const doc = sample();
    for (const mode of ["canvas", "publish"] as const) {
      const pieces = sourceOrder(doc).map((id) => compileSource(doc, id, mode));
      expect(compileTokens(doc) + pieces.join("")).toBe(compileCss(doc, { mode }));
    }
  });

  it("puts every class before every local style, so local wins at equal specificity", () => {
    const css = compileCss(sample(), { mode: "canvas" });
    const lastClass = css.lastIndexOf(".card");
    const firstLocal = css.indexOf('[data-n="n1"]');
    expect(css.indexOf(":root")).toBeLessThan(css.indexOf(".card"));
    expect(lastClass).toBeLessThan(firstLocal);
  });

  it("orders max-width queries wide to narrow, then min-width narrow to wide", () => {
    const doc = baseDoc();
    doc.breakpoints.wide = { id: "wide", label: "Wide", minWidth: 1440 };
    doc.breakpoints.large = { id: "large", label: "Large", minWidth: 1280 };
    doc.breakpoints.small = { id: "small", label: "Small", maxWidth: 479 };
    doc.nodes.n1 = node("n1");
    for (const bp of ["wide", "small", "mobile", "base", "large", "tablet"])
      style(doc, "n1", "gap", "1px", bp);
    const css = compileCss(doc, { mode: "canvas" });
    const order = [...css.matchAll(/@media ([^{]+) \{/g)].map((m) => m[1]);
    expect(order).toEqual([
      "(max-width: 991px)",
      "(max-width: 767px)",
      "(max-width: 479px)",
      "(min-width: 1280px)",
      "(min-width: 1440px)",
    ]);
    expect(css.indexOf('[data-n="n1"] {')).toBeLessThan(css.indexOf("@media"));
  });

  it("prints classes in the order nodes list them", () => {
    const doc = baseDoc();
    doc.styleSources.a = { id: "a", kind: "class", name: "zebra" };
    doc.styleSources.b = { id: "b", kind: "class", name: "apple" };
    doc.styleSources.c = { id: "c", kind: "class", name: "mango" };
    for (const id of ["a", "b", "c"]) style(doc, id, "color", "red");
    expect(selectors(compileCss(doc, { mode: "publish" }))).toEqual([".apple", ".mango", ".zebra"]);
    // zebra is the base class and apple its modifier on this node, so apple must come later.
    doc.nodes.n1 = node("n1", { classes: ["a", "b"] });
    expect(selectors(compileCss(doc, { mode: "publish" }))).toEqual([".mango", ".zebra", ".apple"]);
    // A contradiction between nodes must still give a stable answer.
    doc.nodes.n2 = node("n2", { classes: ["b", "a"] });
    expect(selectors(compileCss(doc, { mode: "publish" }))).toEqual([".mango", ".apple", ".zebra"]);
  });

  it("keeps only the requested page's local styles", () => {
    const doc = sample();
    doc.pages.p2 = { id: "p2", path: "/b", title: "B", meta: {}, rootNodeId: "root2" };
    doc.nodes.root2 = node("root2", { pageId: "p2", parentId: null, tag: "body" });
    doc.nodes.n2 = node("n2", { pageId: "p2", parentId: "root2" });
    style(doc, "n2", "color", "blue");
    const one = compileCss(doc, { mode: "canvas", pageId: "p1" });
    expect(one).toContain('[data-n="n1"]');
    expect(one).not.toContain('[data-n="n2"]');
    expect(one).toContain(".card");
    expect(one).toContain("--brand");
    const all = compileCss(doc, { mode: "canvas" });
    expect(all).toContain('[data-n="n2"]');
  });

  it("sorts declarations by name, with detached shorthands before their longhands", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    for (const p of ["top", "margin-top", "inset", "align-items", "margin", "place-items", "all"])
      style(doc, "n1", p, "0");
    expect(parse(compileCss(doc, { mode: "canvas" })).map((f) => f.prop)).toEqual([
      "all",
      "inset",
      "place-items",
      "align-items",
      "margin",
      "margin-top",
      "top",
    ]);
  });

  it("orders link states so they override each other the usual way", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    for (const state of [":active", "::after", ":hover", "", ":focus", ":visited"])
      style(doc, "n1", "color", "red", "base", state);
    expect(selectors(compileCss(doc, { mode: "publish" }))).toEqual([
      ".n\\:n1",
      ".n\\:n1:visited",
      ".n\\:n1:hover",
      ".n\\:n1:focus",
      ".n\\:n1:active",
      ".n\\:n1::after",
    ]);
  });

  it("ignores declarations whose source or breakpoint does not exist", () => {
    const doc = baseDoc();
    style(doc, "ghost", "color", "red");
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "color", "red", "nowhere");
    expect(compileCss(doc, { mode: "canvas" })).toBe("");
  });
});

describe("containment", () => {
  const attacks = [
    "red; } body { display: none",
    "red } * { color: blue",
    "red; background: url(x)",
    "</style><script>alert(1)</script>",
    "red /* open comment",
    '"unterminated',
    "url(unterminated",
    "calc((1px",
    "red)",
    "red\\",
    "x{} body{display:none}",
    "hover{display:none}",
    "u\\72l(a(b) ; x)",
    'red;}</STYLE><img src=x onerror="alert(1)">',
    "'a\nb'; } html { display: none",
  ];

  it.each(attacks)("keeps %j inside its declaration", (value) => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "color", value);
    style(doc, "n1", "width", "10px");
    for (const minify of [false, true]) {
      const css = compileCss(doc, { mode: "canvas", minify });
      expect(css.toLowerCase()).not.toContain("</style");
      const found = parse(css);
      expect(selectors(css)).toEqual(['[data-n="n1"]']);
      expect(found.map((f) => f.prop)).toEqual(["color", "width"]);
      expect(found[1]!.value).toBe("10px");
    }
  });

  const verbatim = [
    "url(data:image/png;base64,AAA=)",
    '"a;}b"',
    "calc((1px + 2px) * 2)",
    "url(//example.com/*.png)",
    'url("a b.png") no-repeat',
    "red !important",
    "'Fira Code', monospace",
    "rgb(0 0 0 / 50%)",
    "Font\\ Name",
    "[a-start] 1fr [a-end]",
  ];

  it.each(verbatim)("prints %j untouched", (value) => {
    expect(isSafeValue(value)).toBe(true);
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "background", value);
    expect(compileCss(doc, { mode: "canvas" })).toContain(`  background: ${value};\n`);
  });

  it("allows a block value only in a custom property", () => {
    expect(isSafeValue("{ a: b; }", true)).toBe(true);
    expect(isSafeValue("{ a: b; }")).toBe(false);
  });

  it("keeps a style-closing sequence from ending the sheet, without changing the string", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "content", '"</style>"', "base", "::before");
    const css = compileCss(doc, { mode: "canvas" });
    expect(css).toContain('content: "<\\/style>";');
  });

  it("drops rules whose state is not a pseudo suffix", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "color", "red", "base", ":hover, body");
    style(doc, "n1", "color", "red", "base", " > a");
    style(doc, "n1", "color", "red", "base", ":not([a");
    style(doc, "n1", "color", "red", "base", ":hover{}body");
    style(doc, "n1", "color", "blue", "base", ":nth-child(2n + 1)");
    style(doc, "n1", "color", "green", "base", ":not(.a, .b)");
    expect(selectors(compileCss(doc, { mode: "canvas" }))).toEqual([
      '[data-n="n1"]:not(.a, .b)',
      '[data-n="n1"]:nth-child(2n + 1)',
    ]);
    expect(isValidState("::before")).toBe(true);
    expect(isValidState("hover")).toBe(false);
  });

  it("escapes property, token and mode names that are not identifiers", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    style(doc, "n1", "color: red; } body { x", "y");
    doc.tokens.t = { id: "t", kind: "other", name: "a", value: "1", modes: { 'x"] *, [y="': "2" } };
    const css = compileCss(doc, { mode: "canvas" });
    const rules = selectors(css);
    expect(rules).toHaveLength(3);
    expect(rules[0]).toBe(":root");
    expect(rules[1]).toMatch(/^\[data-theme="[^"]*"\]$/);
    expect(rules[2]).toBe('[data-n="n1"]');
  });
});

describe("custom CSS", () => {
  function withCustom(): Document {
    const doc = sample();
    doc.site.site!.customCss = {
      tokens: "@font-face { font-family: Inter; src: url(/inter.woff2); }\n",
      classes: ".card > img { width: 100%; }",
    };
    doc.pages.p1!.meta["cms:css"] = '[data-n="n1"] > p { color: red; }\n';
    doc.pages.p2 = { id: "p2", path: "/b", title: "B", meta: {}, rootNodeId: "root2" };
    doc.nodes.root2 = node("root2", { pageId: "p2", parentId: null, tag: "body" });
    doc.pages.p2.meta["cms:css"] = "body { margin: 0; }\n";
    return doc;
  }

  it("ships each block where it belongs in the cascade, as written", () => {
    const css = compileCss(withCustom(), { mode: "canvas", pageId: "p1" });
    const marks = [
      ":root {",
      "@font-face { font-family: Inter; src: url(/inter.woff2); }\n",
      ".card {",
      ".card > img { width: 100%; }\n",
      '[data-n="n1"] {',
      '[data-n="n1"] > p { color: red; }\n',
    ];
    const at = marks.map((mark) => css.indexOf(mark));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(css).not.toContain("margin: 0");
  });

  it("includes every page's block when no page is named", () => {
    const css = compileCss(withCustom(), { mode: "canvas" });
    expect(css).toContain('[data-n="n1"] > p { color: red; }\n');
    expect(css.endsWith("body { margin: 0; }\n")).toBe(true);
  });

  it("is left alone by minify", () => {
    const css = compileCss(withCustom(), { mode: "publish", pageId: "p1", minify: true });
    expect(css).toContain(".card > img { width: 100%; }\n");
    expect(css).toContain(".n\\:n1 > p { color: red; }\n");
  });

  it("is the join of independent sheets, and of the pieces the canvas keeps", () => {
    const doc = withCustom();
    for (const mode of ["canvas", "publish"] as const) {
      const sheets = compileSheets(doc, { mode, pageId: "p1" });
      expect(sheets).toHaveLength(6);
      expect(sheets.join("")).toBe(compileCss(doc, { mode, pageId: "p1" }));
      const order = sourceOrder(doc, "p1");
      const pieces = [
        compileTokens(doc),
        compileCustom(doc, "tokens", mode),
        ...order.filter((id) => doc.styleSources[id]).map((id) => compileSource(doc, id, mode)),
        compileCustom(doc, "classes", mode),
        ...order.filter((id) => !doc.styleSources[id]).map((id) => compileSource(doc, id, mode)),
        compileCustom(doc, { pageId: "p1" }, mode),
      ];
      expect(pieces.join("")).toBe(sheets.join(""));
    }
  });

  it("cannot close the style element it is inlined in", () => {
    const doc = baseDoc();
    doc.site.site!.customCss = { classes: 'a::after { content: "</style><script>x</script>"; }' };
    doc.pages.p1!.meta["cms:css"] = "/* </STYLE> */ b { color: red }";
    for (const mode of ["canvas", "publish"] as const) {
      const css = compileCss(doc, { mode });
      expect(css.toLowerCase()).not.toContain("</style");
      expect(css).toContain('content: "<\\/style><script>x</script>"');
      expect(parse(css).map((f) => f.selector)).toEqual(["a::after", "b"]);
    }
  });

  it("points [data-n] selectors of a page's block at the publish hook", () => {
    const doc = baseDoc();
    doc.nodes.n1 = node("n1");
    doc.nodes["n1.a0"] = node("n1.a0", { parentId: "n1" });
    const written = [
      '[data-n="n1"] { color: red }',
      "[data-n=n1]:hover > [data-n='n1.a0'] { color: blue }",
      '@media (max-width: 600px) { a:is([data-n="n1"], .x) { color: green } }',
      // Not selectors, or not a whole id: left as written.
      "p::before { content: '[data-n=\"n1\"]' }",
      '/* [data-n="n1"] */',
      '[data-n^="n"] { color: gray }',
      '[data-nx="n1"] { color: gray }',
      '[data-n="not an id"] { color: gray }',
    ].join("\n");
    doc.pages.p1!.meta["cms:css"] = written;
    doc.site.site!.customCss = { classes: '[data-n="n1"] { top: 0 }' };

    expect(compileCustom(doc, { pageId: "p1" }, "canvas")).toBe(`${written}\n`);
    expect(compileCustom(doc, { pageId: "p1" }, "publish")).toBe(
      `${[
        ".n\\:n1 { color: red }",
        ".n\\:n1:hover > .n\\:n1\\.a0 { color: blue }",
        "@media (max-width: 600px) { a:is(.n\\:n1, .x) { color: green } }",
        "p::before { content: '[data-n=\"n1\"]' }",
        '/* [data-n="n1"] */',
        '[data-n^="n"] { color: gray }',
        '[data-nx="n1"] { color: gray }',
        '[data-n="not an id"] { color: gray }',
      ].join("\n")}\n`,
    );
    // Site CSS may name a node too; it has to keep matching once data-n is stripped.
    expect(compileCustom(doc, "classes", "canvas")).toBe('[data-n="n1"] { top: 0 }\n');
    expect(compileCustom(doc, "classes", "publish")).toBe(".n\\:n1 { top: 0 }\n");
    expect([...customCssNodeIds(doc, "p1")].sort()).toEqual(["n1", "n1.a0"]);
    expect(customCssNodeIds(doc, "nope").size).toBe(0);
  });

  const broken = [
    "a { color: red",
    "a { color: red; /* never closed",
    'a { content: "never closed',
    "a { background: url(never-closed",
    "@media (max-width: 1px) { a { color: red }",
    "}",
    "a { color: red } }",
    "b, ",
    "@import url(x.css)",
    "@media screen",
    "a { width: calc((1px",
    "a[href",
    "trailing backslash \\",
    'a { content: "x\\',
    "<!-- a { color: red } -->",
    "",
  ];

  it.each(broken)("keeps %j from swallowing the rules after it", (text) => {
    for (const mode of ["canvas", "publish"] as const) {
      const doc = baseDoc();
      doc.styleSources.c1 = { id: "c1", kind: "class", name: "card" };
      doc.nodes.n1 = node("n1");
      style(doc, "c1", "padding", "1px");
      style(doc, "n1", "width", "10px");
      doc.site.site!.customCss = { tokens: text, classes: text };
      doc.pages.p1!.meta["cms:css"] = text;
      const css = compileCss(doc, { mode });
      const found = parse(css).map((f) => `${f.selector} ${f.prop}: ${f.value}`);
      expect(found).toContain(".card padding: 1px");
      expect(found).toContain(`${nodeSelector("n1", mode).selector} width: 10px`);
      // A whole sheet: appending a rule to it still gives that rule.
      expect(parse(`${css}z { top: 0 }`).at(-1)).toMatchObject({ selector: "z", prop: "top" });
    }
  });

  it("leaves well-formed text exactly as written", () => {
    const fine = [
      "a { color: red }\n",
      "@import url(x.css);\n",
      '@charset "utf-8";\n',
      "a { b: url( 'x)' ) }\n@media print { a { c: d } }\n",
      "a { background: url(data:image/svg+xml;base64,AA==) }\n",
      "/* note { */\n",
      'a[title="}"] { content: "\\"{" }\n',
    ];
    const doc = baseDoc();
    for (const text of fine) {
      doc.site.site!.customCss = { classes: text };
      expect(compileCustom(doc, "classes", "publish")).toBe(text);
    }
  });
});

describe("nodeSelector", () => {
  it("agrees with the compiled sheet in both modes", () => {
    expect(nodeSelector("abc", "canvas")).toEqual({
      attr: ["data-n", "abc"],
      selector: '[data-n="abc"]',
    });
    expect(nodeSelector("abc", "publish")).toEqual({ className: "n:abc", selector: ".n\\:abc" });
  });
});

describe("splitDeclarations", () => {
  it("splits on top-level semicolons only", () => {
    expect(
      splitDeclarations(
        "color: red; background: url(data:image/png;base64,AA==) ; --x: 'a;b'; width:1px!important",
      ),
    ).toEqual([
      { property: "color", value: "red", important: false },
      { property: "background", value: "url(data:image/png;base64,AA==)", important: false },
      { property: "--x", value: "'a;b'", important: false },
      { property: "width", value: "1px", important: true },
    ]);
    expect(splitDeclarations("nonsense")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Properties

const CLASS_IDS = ["c1", "c2", "c3"];
const NODE_IDS = ["n1", "n2", "n3", "n4"];
const BREAKPOINTS = ["base", "tablet", "mobile", "wide"];
const STATES = ["", ":hover", ":focus", "::before"];
const PROPERTIES = ["color", "margin", "margin-top", "inset", "top", "--gap", "display", "font"];
const SAFE_VALUES = [
  "red",
  "1px solid #000",
  "url(data:image/png;base64,AAA=)",
  '"a;}b"',
  "calc((1px + 2px) * 2)",
  "var(--gap, 4px)",
  "rgb(0 0 0 / 50%)",
  "'x y', serif",
];

interface DeclSpec {
  sourceId: string;
  breakpointId: string;
  state: string;
  property: string;
  value: string;
}

const declSpec = (value: fc.Arbitrary<string>): fc.Arbitrary<DeclSpec> =>
  fc.record({
    sourceId: fc.constantFrom(...CLASS_IDS, ...NODE_IDS),
    breakpointId: fc.constantFrom(...BREAKPOINTS),
    state: fc.constantFrom(...STATES),
    property: fc.constantFrom(...PROPERTIES),
    value,
  });

function build(specs: DeclSpec[], classLists: string[][]): Document {
  const doc = baseDoc();
  doc.breakpoints.wide = { id: "wide", label: "Wide", minWidth: 1440 };
  CLASS_IDS.forEach((id, i) => {
    doc.styleSources[id] = { id, kind: "class", name: `class-${i}` };
  });
  NODE_IDS.forEach((id, i) => {
    doc.nodes[id] = node(id, { classes: classLists[i] ?? [] });
  });
  for (const s of specs) style(doc, s.sourceId, s.property, s.value, s.breakpointId, s.state);
  return doc;
}

/** The same document with every table's keys inserted in another order. */
function shuffled(doc: Document, seed: number): Document {
  const mix = <T>(table: Record<string, T>): Record<string, T> => {
    const keys = Object.keys(table);
    const rotated = keys.map((_, i) => keys[(i * 7 + seed) % keys.length]!);
    const order = [...new Set([...rotated, ...keys.reverse()])];
    return Object.fromEntries(order.map((k) => [k, table[k]!]));
  };
  return {
    ...doc,
    nodes: mix(doc.nodes),
    styleSources: mix(doc.styleSources),
    styles: mix(doc.styles),
    breakpoints: mix(doc.breakpoints),
    tokens: mix(doc.tokens),
  };
}

const MEDIA: Record<string, string | null> = {
  base: null,
  tablet: "(max-width: 991px)",
  mobile: "(max-width: 767px)",
  wide: "(min-width: 1440px)",
};

function expectedSelector(doc: Document, sourceId: string, mode: "canvas" | "publish"): string {
  const source = doc.styleSources[sourceId];
  return source ? `.${source.name}` : nodeSelector(sourceId, mode).selector;
}

const key = (f: Found) => JSON.stringify([f.media, f.selector, f.prop, f.value]);
const classLists = fc.array(fc.uniqueArray(fc.constantFrom(...CLASS_IDS)), { maxLength: 4 });

describe("properties", () => {
  // fc.assert returns a promise in this fast-check; unawaited, a failure would not fail the test.
  it("is deterministic and prints every declaration exactly once in the right block", async () => {
    await fc.assert(
      fc.property(
        fc.array(declSpec(fc.constantFrom(...SAFE_VALUES)), { maxLength: 40 }),
        classLists,
        fc.constantFrom("canvas" as const, "publish" as const),
        fc.boolean(),
        fc.nat(20),
        (specs, lists, mode, minify, seed) => {
          const doc = build(specs, lists);
          const css = compileCss(doc, { mode, minify });
          expect(compileCss(doc, { mode, minify })).toBe(css);
          expect(compileCss(shuffled(doc, seed), { mode, minify })).toBe(css);

          const expected = Object.values(doc.styles).map((d) =>
            key({
              media: MEDIA[d.breakpointId]!,
              selector: expectedSelector(doc, d.sourceId, mode) + d.state,
              prop: d.property,
              value: d.value,
            }),
          );
          const actual = parse(css).map(key);
          expect([...actual].sort()).toEqual([...expected].sort());
          expect(new Set(actual).size).toBe(actual.length);
        },
      ),
    );
  });

  it("never lets a value create, remove or move a rule, or touch a neighbouring declaration", async () => {
    const hostile = fc.oneof(
      fc.string({ minLength: 1 }),
      fc
        .array(
          fc.constantFrom(
            ..."{}()[];:\"'\\/*<>! \n",
            "red",
            "url(",
            "</style>",
            "/*",
            "*/",
            "!important",
            "body",
          ),
          { minLength: 1, maxLength: 12 },
        )
        .map((parts) => parts.join("")),
    );
    const spec = fc.record({
      sourceId: fc.constantFrom(...CLASS_IDS, ...NODE_IDS),
      breakpointId: fc.constantFrom(...BREAKPOINTS),
      state: fc.constantFrom(...STATES),
      property: fc.constantFrom("color", "--gap", "display"),
      value: hostile,
    });
    await fc.assert(
      fc.property(
        fc.array(spec, { minLength: 1, maxLength: 12 }),
        fc.boolean(),
        (specs, minify) => {
          // A sentinel sorts after the hostile declaration in every rule: if a value
          // could swallow what follows it, or end its rule, the sentinel goes missing.
          const sentinels = specs.map((s) => ({ ...s, property: "z-index", value: "7" }));
          const doc = build([...specs, ...sentinels], []);
          const css = compileCss(doc, { mode: "publish", minify });
          expect(css.toLowerCase()).not.toContain("</style");

          const block = (media: string | null, selector: string) =>
            JSON.stringify([media, selector]);
          const expected = new Map<string, Set<string>>();
          for (const d of Object.values(doc.styles)) {
            const at = block(
              MEDIA[d.breakpointId]!,
              expectedSelector(doc, d.sourceId, "publish") + d.state,
            );
            expected.set(at, (expected.get(at) ?? new Set()).add(d.property));
          }
          const actual = new Map<string, Found[]>();
          for (const f of parse(css)) {
            const at = block(f.media, f.selector);
            actual.set(at, [...(actual.get(at) ?? []), f]);
          }
          expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
          expect(selectors(css)).toHaveLength(expected.size);
          for (const [at, found] of actual) {
            const props = found.map((f) => f.prop);
            expect(new Set(props).size).toBe(props.length);
            for (const prop of props) expect(expected.get(at)!.has(prop)).toBe(true);
            expect(found.filter((f) => f.prop === "z-index").map((f) => f.value)).toEqual(["7"]);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});

describe("design system", () => {
  const withSettings = (doc: Document, settings: Document["site"][string]["settings"]) => {
    doc.site.site = { ...doc.site.site!, settings };
    return doc;
  };

  it("leaves a sheet without a dark mode as plain variables", () => {
    const doc = baseDoc();
    doc.tokens.a = { id: "a", kind: "spacing", name: "gap", value: "8px", modes: { wide: "16px" } };
    expect(compileTokens(doc)).toBe(
      ':root {\n  --gap: 8px;\n}\n[data-theme="wide"] {\n  --gap: 16px;\n}\n',
    );
  });

  it("follows the system only when the site lets it", () => {
    const doc = withSettings(sample(), { darkMode: "manual" });
    const css = compileTokens(doc);
    expect(css).not.toContain("prefers-color-scheme");
    expect(css).toContain('[data-theme="dark"] {\n  color-scheme: dark;\n  --brand: #fff;\n}');
    expect(compileTokens(sample(), true)).toContain(
      "@media (prefers-color-scheme:dark){:root:not([data-theme]){color-scheme:dark;--brand:#fff}}",
    );
  });

  it("keeps a token's own light override and restates the others", () => {
    const doc = sample();
    doc.tokens.t2 = {
      id: "t2",
      kind: "color",
      name: "ink",
      value: "#111",
      modes: { light: "#222" },
    };
    doc.tokens.t3 = { id: "t3", kind: "other", name: "plain", value: "1", modes: {} };
    expect(compileTokens(doc)).toContain(
      '[data-theme="light"] {\n  color-scheme: light;\n  --brand: #f00;\n  --ink: #222;\n}',
    );
  });

  it("declares self-hosted fonts before the tokens, and ignores what is not a font", () => {
    const doc = withSettings(sample(), {
      fonts: [
        {
          family: "Inter",
          fallback: "sans-serif",
          source: "catalog",
          faces: [
            {
              file: "inter-latin-wght-normal.woff2",
              weight: "100 900",
              style: "normal",
              format: "woff2",
              axes: [{ tag: "wdth", min: 75, max: 125, default: 100 }],
            },
            { file: "../secret.woff2", weight: "400", style: "normal", format: "woff2" },
            { file: "a.woff2", weight: "400;}", style: "normal", format: "woff2" },
          ],
        },
        {
          family: 'Bad"}body{color:red',
          faces: [{ file: "b.ttf", weight: "400", style: "italic", format: "truetype" }],
        },
        "nonsense",
      ],
    });
    const css = compileFonts(doc);
    expect(css).toBe(
      [
        "@font-face {",
        '  font-family: "Inter";',
        "  font-style: normal;",
        "  font-weight: 100 900;",
        "  font-stretch: 75% 125%;",
        "  font-display: swap;",
        '  src: url("/fonts/inter-latin-wght-normal.woff2") format("woff2");',
        "}",
        "@font-face {",
        '  font-family: "Bad\\22 \\7d body\\7b color:red";',
        "  font-style: italic;",
        "  font-weight: 400;",
        "  font-display: swap;",
        '  src: url("/fonts/b.ttf") format("truetype");',
        "}",
        "",
      ].join("\n"),
    );
    expect(compileTokens(doc).startsWith(css)).toBe(true);
    expect(compileCss(doc, { mode: "publish" }).startsWith(css)).toBe(true);
    expect(css).not.toContain("secret");
  });

  it("prints base element styles as type selectors before every class", () => {
    const doc = sample();
    doc.styleSources["tag-h1"] = { id: "tag-h1", kind: "tag", name: "h1" };
    doc.styleSources["tag-a"] = { id: "tag-a", kind: "tag", name: "a" };
    style(doc, "tag-h1", "font-size", "3rem");
    style(doc, "tag-h1", "font-size", "2rem", "mobile");
    style(doc, "tag-a", "color", "red", "base", ":hover");
    expect(sourceOrder(doc)).toEqual(["tag-a", "tag-h1", "c1", "n1"]);
    for (const mode of ["canvas", "publish"] as const) {
      const css = compileCss(doc, { mode });
      expect(css).toContain("a:hover {\n  color: red;\n}\nh1 {\n  font-size: 3rem;\n}");
      expect(css).toContain(
        "@media (max-width: 767px) {\n  h1 {\n    font-size: 2rem;\n  }\n}\n.card {",
      );
      expect(
        sourceOrder(doc)
          .map((id) => compileSource(doc, id, mode))
          .join(""),
      ).toBe(css.slice(compileTokens(doc).length));
    }
  });

  it("orders classes by what nodes say, then by what the site asked for, then by name", () => {
    const doc = baseDoc();
    for (const name of ["a", "b", "c", "d"])
      doc.styleSources[name] = { id: name, kind: "class", name };
    doc.styleSources.tag = { id: "tag", kind: "tag", name: "p" };
    expect(classOrder(doc)).toEqual(["a", "b", "c", "d"]);
    withSettings(doc, { classOrder: ["d", "b", "gone", 7] });
    expect(classOrder(doc)).toEqual(["d", "b", "a", "c"]);
    // A node that uses b before d pins d after b, whatever the site's list says.
    doc.nodes.n1 = node("n1", { classes: ["b", "d"] });
    expect(classOrder(doc)).toEqual(["b", "d", "a", "c"]);
  });

  it("finds, renames and inlines var() references without touching look-alikes", () => {
    const value =
      'var(--a) var( --a , var(--ab)) "var(--a)" /* var(--a) */ url(var(--a)) xvar(--a)';
    expect(varRefs(value)).toEqual(["a", "a", "ab"]);
    expect(renameVar(value, "a", "z")).toBe(
      'var(--z) var( --z , var(--ab)) "var(--a)" /* var(--a) */ url(var(--a)) xvar(--a)',
    );
    expect(renameVar("var(--ab)", "a", "z")).toBe("var(--ab)");
    expect(inlineVar("calc(var(--a) * 2) var(--a, var(--b, 1px)) var(--b)", "a", "4px")).toBe(
      "calc(4px * 2) 4px var(--b)",
    );
  });
});
