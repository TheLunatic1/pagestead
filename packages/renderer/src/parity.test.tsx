import type { NodeInput } from "@pagestead/commands";
import { compileCss, nodeSelector } from "@pagestead/css";
import { validate } from "@pagestead/doc";
import * as csstree from "css-tree";
import { describe, expect, it } from "vitest";
import { RUNTIME_CSS, renderPageToHtml } from "./index.ts";
import { parseHtml, SiteBuilder } from "./testing.ts";

/**
 * The structural half of "what you edit is what ships": for the same document, the
 * canvas and the published page must be the same tree, and their stylesheets must
 * give every element the same declarations at every breakpoint. The only permitted
 * differences are the selector hook (data-n on the canvas, a generated class when
 * published) and what moves an element under the mouse, which the canvas leaves out. Pixel comparison comes later; this must already hold.
 */

// ---------------------------------------------------------------------------
// Fixtures

function hero(): SiteBuilder {
  const site = new SiteBuilder("Hero").addClass("c-btn", "button").addClass("c-wrap", "container");
  site.style(site.rootId, { margin: "0", "font-family": "Inter, sans-serif" });
  site.insert({
    tag: "section",
    props: { id: "hero" },
    children: [
      {
        tag: "div",
        classes: ["c-wrap"],
        children: [
          { tag: "h1", props: { id: "headline" }, text: "Build it once" },
          { tag: "p", props: { id: "lede" }, text: "What you edit is what ships." },
          {
            tag: "a",
            classes: ["c-btn"],
            props: { id: "cta", href: "/start" },
            text: "Get started",
          },
          { tag: "img", props: { src: "/hero.png", alt: "Screenshot", loading: "lazy" } },
        ],
      },
    ],
  });
  site
    .style("c-wrap", { "max-width": "1120px", margin: "0 auto", padding: "0 24px" })
    .style("c-wrap", { padding: "0 16px" }, "mobile")
    .style("c-btn", { background: "#111", color: "#fff", padding: "12px 20px" })
    .style("c-btn", { background: "#333" }, "base", ":hover")
    .style("c-btn", { display: "block", "text-align": "center" }, "mobile")
    .style(site.find("hero"), { padding: "120px 0", background: "linear-gradient(#fff, #eee)" })
    .style(site.find("hero"), { padding: "80px 0" }, "tablet")
    .style(site.find("hero"), { padding: "48px 0" }, "mobile")
    .style(site.find("headline"), { "font-size": "64px", "line-height": "1.05" })
    .style(site.find("headline"), { "font-size": "44px" }, "tablet")
    .style(site.find("headline"), { "font-size": "32px" }, "mobile")
    .style(site.find("cta"), { "border-radius": "8px" })
    .style(site.find("cta"), { transform: "translateY(-1px)" }, "base", ":hover");
  return site;
}

function cardGrid(): SiteBuilder {
  const site = new SiteBuilder("Cards")
    .addClass("c-card", "card")
    .addClass("c-feat", "card--featured");
  const card = (title: string, featured = false): NodeInput => ({
    tag: "article",
    classes: featured ? ["c-card", "c-feat"] : ["c-card"],
    children: [
      { tag: "h3", text: title },
      { tag: "p", text: `${title} description with <angle> & ampersand` },
    ],
  });
  site.insert({
    tag: "main",
    props: { id: "grid" },
    children: [card("One", true), card("Two"), card("Three"), card("Four")],
  });
  site
    .style(site.find("grid"), {
      display: "grid",
      "grid-template-columns": "repeat(4, minmax(0, 1fr))",
      gap: "24px",
    })
    .style(site.find("grid"), { "grid-template-columns": "repeat(2, minmax(0, 1fr))" }, "tablet")
    .style(site.find("grid"), { "grid-template-columns": "1fr", gap: "16px" }, "mobile")
    .style("c-card", { padding: "24px", border: "1px solid #ddd", "border-radius": "12px" })
    .style("c-card", { "box-shadow": "0 8px 24px rgb(0 0 0 / 12%)" }, "base", ":hover")
    .style("c-card", { padding: "16px" }, "mobile")
    .style("c-feat", { "grid-column": "span 2", background: "#f5f5ff" })
    .style("c-feat", { "grid-column": "auto" }, "mobile")
    .style("c-feat", { background: "#ebebff" }, "base", ":hover");
  return site;
}

function navAndFooter(): SiteBuilder {
  const site = new SiteBuilder("Nav").addClass("c-link", "nav-link");
  const link = (text: string, href: string): NodeInput => ({
    tag: "li",
    children: [{ tag: "a", classes: ["c-link"], props: { href }, text }],
  });
  site.insert({
    tag: "header",
    props: { id: "top", role: "banner" },
    children: [
      { tag: "a", props: { href: "/", "aria-label": "Home" }, text: "Brand" },
      {
        tag: "nav",
        props: { id: "nav", "aria-label": "Main" },
        children: [
          {
            tag: "ul",
            props: { id: "menu" },
            children: [link("Docs", "/docs"), link("Pricing", "/pricing"), link("Blog", "/blog")],
          },
        ],
      },
      {
        tag: "button",
        props: { id: "burger", type: "button", "aria-expanded": false },
        text: "Menu",
      },
    ],
  });
  site.insert({ tag: "main", children: [{ tag: "p", text: "Content" }] });
  site.insert({
    tag: "footer",
    props: { id: "foot" },
    children: [
      { tag: "small", text: "© 2026 Example" },
      { tag: "a", classes: ["c-link"], props: { href: "/privacy" }, text: "Privacy" },
    ],
  });
  site
    .style(site.find("top"), {
      display: "flex",
      "justify-content": "space-between",
      "align-items": "center",
      position: "sticky",
      top: "0",
    })
    .style(site.find("menu"), { display: "flex", gap: "24px", "list-style": "none" })
    .style(site.find("menu"), { gap: "12px" }, "tablet")
    .style(site.find("menu"), { display: "none" }, "mobile")
    .style(site.find("burger"), { display: "none" })
    .style(site.find("burger"), { display: "inline-flex" }, "mobile")
    .style(site.find("burger"), { opacity: "0.7" }, "base", ":hover")
    .style("c-link", { color: "inherit", "text-decoration": "none" })
    .style("c-link", { "text-decoration": "underline" }, "base", ":hover")
    .style("c-link", { "font-size": "14px" }, "tablet")
    .style(site.find("foot"), { display: "flex", gap: "16px", padding: "32px" })
    .style(site.find("foot"), { padding: "24px" }, "tablet")
    .style(site.find("foot"), { "flex-direction": "column", padding: "16px" }, "mobile");
  return site;
}

function typography(): SiteBuilder {
  const site = new SiteBuilder("Type").addClass("c-prose", "prose");
  site.insert({
    tag: "article",
    classes: ["c-prose"],
    props: { id: "article", lang: "en" },
    children: [
      { tag: "h1", props: { id: "t1" }, text: "A heading" },
      { tag: "h2", text: "A subheading" },
      {
        tag: "p",
        props: { id: "para" },
        children: [
          { text: "Plain text, " },
          { tag: "strong", text: "strong" },
          { text: ", " },
          { tag: "em", text: "emphasis" },
          { text: " and a " },
          { tag: "a", props: { id: "inline-link", href: "#ref" }, text: "link" },
          { text: "." },
        ],
      },
      { tag: "blockquote", props: { id: "quote", cite: "https://example.com" }, text: "“Quoted.”" },
      {
        tag: "ul",
        children: [
          { tag: "li", text: "one" },
          { tag: "li", text: "two" },
        ],
      },
      { tag: "pre", children: [{ tag: "code", text: "const a = 1 < 2 && 3 > 2;\n  indented();" }] },
      { tag: "hr" },
    ],
  });
  site
    .style("c-prose", { "max-width": "65ch", "font-size": "18px", "line-height": "1.6" })
    .style("c-prose", { "font-size": "17px" }, "tablet")
    .style("c-prose", { "font-size": "16px" }, "mobile")
    .style(site.find("t1"), { "font-size": "3rem", "letter-spacing": "-0.02em" })
    .style(site.find("t1"), { "font-size": "2.25rem" }, "tablet")
    .style(site.find("t1"), { "font-size": "1.75rem" }, "mobile")
    .style(site.find("inline-link"), { color: "#0645ad" })
    .style(site.find("inline-link"), { color: "#0b0080" }, "base", ":hover")
    .style(site.find("quote"), { "border-left": "4px solid #ccc", "padding-left": "1em" })
    .style(site.find("quote"), { content: '"\\201C"', "font-size": "3em" }, "base", "::before")
    .style(site.find("quote"), { "padding-left": "0.5em" }, "mobile");
  return site;
}

function nestedFlex(): SiteBuilder {
  const site = new SiteBuilder("Flex").addClass("c-row", "row").addClass("c-col", "col");
  site.style(site.rootId, { display: "flex", "flex-direction": "column", "min-height": "100vh" });
  site.style(site.rootId, { "font-size": "15px" }, "mobile");
  const col = (id: string, children: NodeInput[]): NodeInput => ({
    tag: "div",
    classes: ["c-col"],
    props: { id },
    children,
  });
  site.insert({
    tag: "div",
    classes: ["c-row"],
    props: { id: "outer" },
    children: [
      col("side", [{ tag: "p", text: "Sidebar" }]),
      col("mainCol", [
        {
          tag: "div",
          classes: ["c-row"],
          props: { id: "inner" },
          children: [
            col("a", [{ text: "A" }]),
            col("b", [
              {
                tag: "div",
                classes: ["c-row"],
                props: { id: "deep" },
                children: [col("b1", [{ text: "B1" }]), col("b2", [{ text: "B2" }])],
              },
            ]),
          ],
        },
      ]),
    ],
  });
  site
    .style("c-row", { display: "flex", gap: "16px" })
    .style("c-row", { gap: "12px" }, "tablet")
    .style("c-row", { "flex-direction": "column", gap: "8px" }, "mobile")
    .style("c-col", { flex: "1 1 0", "min-width": "0" })
    .style("c-col", { outline: "1px solid #09f" }, "base", ":hover")
    .style(site.find("outer"), { flex: "1", padding: "24px" })
    .style(site.find("outer"), { padding: "16px" }, "tablet")
    .style(site.find("outer"), { padding: "8px" }, "mobile")
    .style(site.find("side"), { flex: "0 0 240px" })
    .style(site.find("side"), { flex: "0 0 180px" }, "tablet")
    .style(site.find("side"), { flex: "none", order: "2" }, "mobile")
    .style(site.find("deep"), { "align-items": "stretch" })
    .style(site.find("b1"), { background: "#eee" })
    .style(site.find("b1"), { background: "#ddd" }, "base", ":hover");
  return site;
}

const fixtures: [string, () => SiteBuilder][] = [
  ["hero section", hero],
  ["grid of cards", cardGrid],
  ["nav and footer", navAndFooter],
  ["typography page", typography],
  ["nested flex layout", nestedFlex],
];

// ---------------------------------------------------------------------------
// Normalisation

type Tree =
  string | { tag: string; attrs: [string, string][]; hook: string | null; children: Tree[] };

/** The DOM as plain data, with the selector hook lifted out of the attributes. */
function tree(element: Element, mode: "canvas" | "publish"): Tree {
  let hook: string | null = null;
  const attrs: [string, string][] = [];
  for (const name of element.getAttributeNames().sort()) {
    const value = element.getAttribute(name) ?? "";
    if (mode === "canvas" && name === "data-n") hook = value;
    else if (name === "class") {
      const kept = value.split(/\s+/).filter((token) => {
        if (mode === "publish" && token.startsWith("n:")) hook = token.slice(2);
        return token !== "" && !token.startsWith("n:");
      });
      if (kept.length > 0) attrs.push(["class", kept.join(" ")]);
    } else attrs.push([name, value]);
  }
  const children: Tree[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === 3) children.push(child.textContent ?? "");
    else if (child.nodeType === 1) children.push(tree(child as Element, mode));
  }
  return { tag: element.localName, attrs, hook, children };
}

/** Same tree with the hook removed, plus the hooks in document order. */
function split(
  node: Tree,
  hooks: (string | null)[] = [],
): { shape: unknown; hooks: (string | null)[] } {
  if (typeof node === "string") return { shape: node, hooks };
  hooks.push(node.hook);
  const children = node.children.map((child) => split(child, hooks).shape);
  return { shape: { tag: node.tag, attrs: node.attrs, children }, hooks };
}

interface Declaration {
  /** Media query, or "" for base. */
  media: string;
  /** Selector with the node hook replaced by `node(<id>)`. */
  selector: string;
  property: string;
  value: string;
}

function declarations(css: string, mode: "canvas" | "publish"): Declaration[] {
  const out: Declaration[] = [];
  const ast = csstree.parse(css, {
    parseValue: false,
    parseCustomProperty: false,
    parseRulePrelude: false,
    parseAtrulePrelude: false,
  });
  csstree.walk(ast, {
    visit: "Declaration",
    enter(decl) {
      const raw = this.rule ? csstree.generate(this.rule.prelude) : "";
      const selector =
        mode === "canvas"
          ? raw.replace(/\[data-n="([^"]+)"\]/, "node($1)")
          : raw.replace(/\.n\\:([A-Za-z0-9_-]+)/, "node($1)");
      if (/:(hover|active)\b/.test(selector) && decl.property === "transform") {
        expect(mode).toBe("publish");
        return;
      }
      out.push({
        media: this.atrule?.prelude
          ? csstree.generate(this.atrule.prelude).replace(/\s+/g, "")
          : "",
        selector,
        property: decl.property,
        value: csstree.generate(decl.value).trim(),
      });
    },
  });
  return out;
}

function styleSheet(doc: Document): string {
  const sheets = doc.querySelectorAll("style");
  expect(sheets.length).toBe(1);
  return sheets[0]!.textContent ?? "";
}

// ---------------------------------------------------------------------------

describe.each(fixtures)("parity: %s", (_name, build) => {
  const site = build();
  const canvasHtml = renderPageToHtml(site.doc, site.pageId, { mode: "canvas" });
  const publishHtml = renderPageToHtml(site.doc, site.pageId, { mode: "publish" });
  const canvasDoc = parseHtml(canvasHtml);
  const publishDoc = parseHtml(publishHtml);

  it("is a valid document with tablet, mobile and :hover styles", () => {
    expect(validate(site.doc)).toEqual([]);
    const styles = Object.values(site.doc.styles);
    for (const breakpoint of ["base", "tablet", "mobile"])
      expect(styles.some((s) => s.breakpointId === breakpoint)).toBe(true);
    expect(styles.some((s) => s.state === ":hover")).toBe(true);
    expect(styles.some((s) => site.doc.nodes[s.sourceId])).toBe(true);
    expect(styles.some((s) => site.doc.styleSources[s.sourceId])).toBe(true);
  });

  it("renders the same DOM in canvas and publish mode", () => {
    const onCanvas = split(tree(canvasDoc.body, "canvas"));
    const published = split(tree(publishDoc.body, "publish"));
    expect(published.shape).toEqual(onCanvas.shape);
    expect(JSON.stringify(onCanvas.shape).length).toBeGreaterThan(200);

    // Every canvas element is addressable; a published element carries a hook only
    // when it has local styles, and then it is the hook of the very same node.
    const styled = new Set(Object.values(site.doc.styles).map((s) => s.sourceId));
    expect(published.hooks.length).toBe(onCanvas.hooks.length);
    onCanvas.hooks.forEach((id, i) => {
      expect(id).not.toBeNull();
      expect(site.doc.nodes[id!]).toBeDefined();
      expect(published.hooks[i]).toBe(styled.has(id!) ? id : null);
    });
    expect(publishHtml).not.toContain("data-n");
  });

  it("compiles the same declarations per element per breakpoint", () => {
    const onCanvas = declarations(styleSheet(canvasDoc), "canvas");
    const published = declarations(styleSheet(publishDoc), "publish");
    // Same declarations in the same order: the cascade resolves identically.
    expect(published).toEqual(onCanvas);

    // And they are exactly the document's declarations, each under its own element or class.
    const media: Record<string, string> = {
      base: "",
      tablet: "(max-width:991px)",
      mobile: "(max-width:767px)",
    };
    const under = (s: { state: string; property: string }) =>
      s.state === ":hover" && s.property === "transform";
    const expected = Object.values(site.doc.styles)
      .filter((s) => !under(s))
      .map((s) => {
        const source = site.doc.styleSources[s.sourceId];
        return JSON.stringify([
          media[s.breakpointId],
          (source ? `.${source.name}` : `node(${s.sourceId})`) + s.state,
          s.property,
          s.value,
        ]);
      });
    // The renderer's one fixed rule (component wrappers generate no box) leads both sheets.
    expected.push(JSON.stringify(["", "cms-island,cms-slot", "display", "contents"]));
    expect(RUNTIME_CSS).toBe("cms-island,cms-slot{display:contents}");
    const actual = published.map((d) => JSON.stringify([d.media, d.selector, d.property, d.value]));
    expect([...actual].sort()).toEqual([...expected].sort());
  });

  it("uses selectors the markup actually carries", () => {
    for (const [doc, mode] of [
      [canvasDoc, "canvas"],
      [publishDoc, "publish"],
    ] as const) {
      const css = compileCss(site.doc, { mode, pageId: site.pageId });
      for (const sourceId of new Set(Object.values(site.doc.styles).map((s) => s.sourceId))) {
        if (site.doc.styleSources[sourceId]) continue;
        const { selector, attr, className } = nodeSelector(sourceId, mode);
        expect(css).toContain(selector);
        const matches = [doc.body, ...doc.body.querySelectorAll("*")].filter((element) =>
          attr ? element.getAttribute(attr[0]) === attr[1] : element.classList.contains(className!),
        );
        expect(matches).toHaveLength(1);
      }
    }
  });
});

describe("parity: custom CSS", () => {
  const site = hero();
  const headline = site.find("headline");
  // The lede has no local style: only the page's custom CSS points at it.
  const lede = site.find("lede");
  site.run("site.update", {
    customCss: {
      tokens: "@font-face { font-family: Inter; src: url(/inter.woff2); }\n",
      classes: ".container > img { max-width: 100%; }\n",
    },
  });
  site.doc = {
    ...site.doc,
    pages: {
      ...site.doc.pages,
      [site.pageId]: {
        ...site.doc.pages[site.pageId]!,
        meta: {
          "cms:css": `[data-n="${headline}"]::first-line { color: teal; }\n[data-n="${lede}"] { opacity: 0.8; }\n`,
        },
      },
    },
  };
  const canvasDoc = parseHtml(renderPageToHtml(site.doc, site.pageId, { mode: "canvas" }));
  const publishHtml = renderPageToHtml(site.doc, site.pageId, { mode: "publish" });
  const publishDoc = parseHtml(publishHtml);
  const sheets = (doc: Document) =>
    [...doc.querySelectorAll("style")].map((style) => style.textContent ?? "");

  it("ships the same sheets in the same order", () => {
    expect(validate(site.doc)).toEqual([]);
    const onCanvas = sheets(canvasDoc);
    const published = sheets(publishDoc);
    // The renderer's own rule, then each block of custom CSS with the generated rules between.
    expect(onCanvas).toHaveLength(6);
    expect(published).toHaveLength(6);
    expect(onCanvas[0]).toBe(RUNTIME_CSS);
    expect(published[0]).toBe(RUNTIME_CSS);
    expect(published.map((css) => declarations(css, "publish"))).toEqual(
      onCanvas.map((css) => declarations(css, "canvas")),
    );
    const custom = onCanvas.flatMap((css) => declarations(css, "canvas"));
    for (const expected of [
      { media: "", selector: "", property: "font-family", value: "Inter" },
      { media: "", selector: ".container > img", property: "max-width", value: "100%" },
      { media: "", selector: `node(${headline})::first-line`, property: "color", value: "teal" },
      { media: "", selector: `node(${lede})`, property: "opacity", value: "0.8" },
    ])
      expect(custom).toContainEqual(expected);
    expect(publishHtml).not.toContain("data-n");
  });

  it("gives a node that only custom CSS selects its hook when published", () => {
    for (const id of [headline, lede]) {
      const onCanvas = canvasDoc.querySelectorAll(nodeSelector(id, "canvas").selector);
      const published = publishDoc.querySelectorAll(nodeSelector(id, "publish").selector);
      expect(onCanvas).toHaveLength(1);
      expect(published).toHaveLength(1);
      expect(published[0]!.textContent).toBe(onCanvas[0]!.textContent);
    }
  });
});
