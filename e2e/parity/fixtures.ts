import { createRegistry, type NodeInput } from "../../packages/commands/src/index.ts";
import { apply, validate } from "../../packages/doc/src/index.ts";
import { LIBRARY, libraryNode } from "../../packages/library/src/index.ts";
import {
  type Change,
  type Document,
  emptyDocument,
  type JsonValue,
  type NodeKind,
  PAGE_CUSTOM_CSS,
} from "../../packages/schema/src/index.ts";
import { COMPONENT_TAG } from "./component.ts";

/**
 * The pages the parity gate draws twice. One site holds them all, as a real site would:
 * classes, tokens and site CSS are shared, and each page must only get its own local
 * rules. Everything is made through the command layer except the two things it has no
 * command for yet (tokens and a page's own CSS), which are applied as validated changes.
 */

export interface Fixture {
  /** Also the file name of the published page and the test title. */
  id: string;
  pageId: string;
  /** The page holds code components, so the canvas has to import them before capture. */
  components: boolean;
}

export interface FixtureSite {
  doc: Document;
  fixtures: Fixture[];
}

/** The font every fixture is set in. Served by the test's own server, never the system's. */
export const FONT_FAMILY = "Geist Parity";
export const FONT_URL = "/parity-assets/geist.woff2";

type Styles = Record<string, string>;
type Kid = NodeInput | string;

interface Options {
  s?: Styles;
  tablet?: Styles;
  mobile?: Styles;
  hover?: Styles;
  focus?: Styles;
  p?: Record<string, JsonValue>;
  c?: string[];
  k?: Kid[];
  kind?: NodeKind;
}

function n(tag: string, options: Options = {}): NodeInput {
  const node: NodeInput = { tag };
  if (options.kind) node.kind = options.kind;
  if (options.s) node.styles = options.s;
  if (options.p) node.props = options.p;
  if (options.c) node.classes = options.c;
  const rules: NonNullable<NodeInput["styleRules"]> = [];
  if (options.hover) rules.push({ state: ":hover", declarations: options.hover });
  if (options.focus) rules.push({ state: ":focus", declarations: options.focus });
  if (options.tablet) rules.push({ breakpointId: "tablet", declarations: options.tablet });
  if (options.mobile) rules.push({ breakpointId: "mobile", declarations: options.mobile });
  if (rules.length > 0) node.styleRules = rules;
  if (options.k)
    node.children = options.k.map((kid) =>
      typeof kid === "string" ? { kind: "text", text: kid } : kid,
    );
  return node;
}

function svgUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const PHOTO = svgUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#fed7aa"/><stop offset="1" stop-color="#7c2d12"/></linearGradient></defs>' +
    '<rect width="600" height="400" fill="url(#g)"/>' +
    '<circle cx="450" cy="110" r="56" fill="#fff7ed"/>' +
    '<path d="M0 400l180-190 110 100 120-150 190 240z" fill="#431407"/></svg>',
);
const BADGE = svgUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    '<rect width="64" height="64" rx="14" fill="#1d4ed8"/>' +
    '<path d="M18 33l10 10 18-22" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);
const TILE = svgUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">' +
    '<rect width="12" height="12" fill="#e7e5e4"/><rect x="12" y="12" width="12" height="12" fill="#e7e5e4"/></svg>',
);

const LONG =
  "A page builder earns trust in small moments: the heading that wraps where you expected, " +
  "the margin that survives publishing, the link that keeps its color. None of it is " +
  "remarkable on its own, and all of it is noticed the first time it goes wrong. This " +
  "paragraph is long on purpose, so that line breaking, justification and hyphenation have " +
  "enough text to disagree about if the two renderings ever lay it out differently.";
const LONGER = `${LONG} It carries on for a second stretch with a very long unbroken token, pneumonoultramicroscopicsilicovolcanoconiosis-and-then-some-more-characters-without-any-spaces, to see how overflow and wrapping are handled when a word does not fit its column at narrow widths.`;

class Builder {
  doc: Document = emptyDocument();
  readonly fixtures: Fixture[] = [];
  private readonly registry = createRegistry();
  private counter = 0;

  /** Ids are a counter, so every run builds the same site and failures can name nodes. */
  private readonly newId = (): string => `n${(this.counter++).toString(36)}`;

  run(name: string, input: unknown): JsonValue | undefined {
    const done = this.registry.execute(name, input, {
      doc: this.doc,
      actor: { kind: "system", id: "parity" },
      permissions: "*",
      newId: this.newId,
    });
    this.doc = done.doc;
    return done.result;
  }

  /** For records no command writes yet. Held to the same invariants a command is. */
  change(changes: Change[]): void {
    const next = apply(this.doc, changes);
    const issues = validate(next);
    if (issues.length > 0) throw new Error(`invalid fixture: ${JSON.stringify(issues)}`);
    this.doc = next;
  }

  token(name: string, kind: "color" | "size" | "font" | "other", value: string, dark?: string) {
    const id = `t-${name}`;
    this.change([
      {
        op: "put",
        table: "tokens",
        id,
        value: { id, kind, name, value, modes: dark === undefined ? {} : { dark } },
      },
    ]);
  }

  createClass(name: string, declarations: Styles): string {
    const result = this.run("class.create", { name, declarations }) as { id: string };
    return result.id;
  }

  style(sourceId: string, declarations: Styles, breakpointId = "base", state = ""): void {
    this.run("style.set", { sourceId, breakpointId, state, declarations });
  }

  /** A page whose body starts from the same reset, plus `body` styles of its own. */
  page(id: string, body: Styles = {}, options: { components?: boolean } = {}): string {
    const result = this.run("page.create", { path: `/${id}`, title: id }) as {
      pageId: string;
      rootNodeId: string;
    };
    this.style(result.rootNodeId, {
      margin: "0",
      "font-family": "var(--font-body)",
      "font-size": "16px",
      "line-height": "1.5",
      color: "var(--color-text)",
      "background-color": "var(--color-bg)",
      ...body,
    });
    this.fixtures.push({ id, pageId: result.pageId, components: options.components ?? false });
    return result.rootNodeId;
  }

  insert(parentId: string, node: NodeInput): string {
    const result = this.run("node.insert", { parentId, node }) as { id: string };
    return result.id;
  }

  pageMeta(rootId: string, key: string, value: string): void {
    const pageId = this.doc.nodes[rootId]!.pageId;
    this.change([
      { op: "patch", table: "pages", id: pageId, set: { [`meta.${key}`]: value }, unset: [] },
    ]);
  }

  pageCss(rootId: string, css: string): void {
    const pageId = this.doc.nodes[rootId]!.pageId;
    this.change([
      {
        op: "patch",
        table: "pages",
        id: pageId,
        set: { [`meta.${PAGE_CUSTOM_CSS}`]: css },
        unset: [],
      },
    ]);
  }
}

function site(b: Builder): { card: string; accent: string; muted: string; stack: string } {
  b.token("color-accent", "color", "#c2410c", "#fdba74");
  b.token("color-text", "color", "#17171a", "#f4f4f1");
  b.token("color-muted", "color", "#5f6368", "#a8a8a3");
  b.token("color-bg", "color", "#ffffff", "#101014");
  b.token("color-surface", "color", "#f4f3ef", "#1c1c22");
  b.token("color-border", "color", "#dedcd5", "#34343c");
  b.token("color-on-accent", "color", "#ffffff", "#1c1008");
  b.token("font-body", "font", `"${FONT_FAMILY}", sans-serif`);
  b.token("font-heading", "font", `"${FONT_FAMILY}", sans-serif`);
  b.token("radius", "size", "12px");
  b.token("space", "size", "24px");

  b.run("site.update", {
    name: "Parity",
    customCss: {
      tokens:
        `@font-face {\n  font-family: "${FONT_FAMILY}";\n  src: url("${FONT_URL}") format("woff2");\n` +
        "  font-weight: 100 900;\n  font-display: block;\n}\n" +
        ":root { --site-rule: 3px; }\n",
      classes:
        '.parity-note::before { content: "Note: "; font-weight: 700; }\n' +
        ".card.parity-note { border-left-width: calc(var(--site-rule) * 2); }\n" +
        "@media (max-width: 767px) {\n  .parity-note { font-style: italic; }\n}\n",
    },
  });

  const card = b.createClass("card", {
    "box-sizing": "border-box",
    padding: "var(--space)",
    border: "1px solid var(--color-border)",
    "border-radius": "var(--radius)",
    "background-color": "var(--color-surface)",
    color: "var(--color-text)",
  });
  b.style(card, { padding: "18px" }, "tablet");
  b.style(card, { padding: "12px", "border-radius": "6px" }, "mobile");
  b.style(card, { "border-color": "var(--color-accent)" }, "base", ":hover");
  b.style(card, { outline: "2px solid var(--color-accent)" }, "base", ":focus");

  const accent = b.createClass("card-accent", {
    "border-color": "var(--color-accent)",
    "background-color": "color-mix(in srgb, var(--color-accent) 12%, var(--color-bg))",
    "border-width": "2px",
  });
  b.style(accent, { "border-style": "dashed" }, "mobile");

  const muted = b.createClass("text-muted", { color: "var(--color-muted)", "font-size": "14px" });
  const stack = b.createClass("stack", {
    display: "flex",
    "flex-direction": "column",
    gap: "16px",
  });
  b.style(stack, { gap: "10px" }, "mobile");
  return { card, accent, muted, stack };
}

function libraryPages(b: Builder): void {
  // Iterated, never named: an item added to the library is covered the day it lands.
  for (const item of LIBRARY.filter((entry) => entry.category === "sections")) {
    const root = b.page(`section-${item.id}`);
    b.insert(root, libraryNode(item, b.doc));
  }
  const root = b.page("library-elements", {
    display: "flex",
    "flex-direction": "column",
    gap: "24px",
    padding: "24px",
  });
  for (const item of LIBRARY.filter((entry) => entry.category === "elements"))
    b.insert(root, libraryNode(item, b.doc));
}

function layoutPage(b: Builder): void {
  const root = b.page("layout", { padding: "32px" });
  const box = (label: string, s: Styles = {}, extra: Options = {}): NodeInput =>
    n("div", {
      ...extra,
      s: {
        "box-sizing": "border-box",
        padding: "12px 16px",
        "background-color": "#e0e7ff",
        border: "1px solid #6366f1",
        "border-radius": "6px",
        ...s,
      },
      k: [label],
    });
  b.insert(
    root,
    n("section", {
      s: { display: "flex", "flex-wrap": "wrap", gap: "16px 24px", "align-items": "stretch" },
      tablet: { gap: "12px" },
      mobile: { "flex-direction": "column" },
      k: [
        box("grow 2", { flex: "2 1 240px" }),
        box("grow 1", { flex: "1 1 120px", "align-self": "center" }),
        box("fixed 180", { flex: "0 0 180px", order: "-1" }, { mobile: { order: "0" } }),
        n("div", {
          s: {
            flex: "1 1 100%",
            display: "flex",
            "justify-content": "space-between",
            "align-items": "flex-end",
            gap: "8px",
            padding: "12px",
            "background-color": "#f1f5f9",
          },
          k: [
            box("a", { height: "40px" }),
            box("b", { height: "72px" }),
            n("div", {
              s: { display: "flex", "flex-direction": "column", gap: "6px", "flex-grow": "1" },
              k: [box("nested 1"), box("nested 2", { "align-self": "flex-end", width: "50%" })],
            }),
            box("c", { height: "56px", "margin-left": "auto" }),
          ],
        }),
      ],
    }),
  );
  b.insert(
    root,
    n("section", {
      s: {
        display: "grid",
        "grid-template-columns": "repeat(4, minmax(0, 1fr))",
        "grid-auto-rows": "minmax(64px, auto)",
        gap: "16px",
        "margin-top": "32px",
      },
      tablet: { "grid-template-columns": "repeat(2, minmax(0, 1fr))" },
      mobile: { "grid-template-columns": "minmax(0, 1fr)", gap: "8px" },
      k: [
        box("span 2", { "grid-column": "span 2" }, { mobile: { "grid-column": "auto" } }),
        box("one"),
        box("tall", { "grid-row": "span 2" }),
        box("two"),
        n("div", {
          s: {
            "grid-column": "span 2",
            display: "grid",
            "grid-template-columns": "repeat(auto-fit, minmax(90px, 1fr))",
            gap: "6px",
          },
          mobile: { "grid-column": "auto" },
          k: ["i", "ii", "iii", "iv", "v"].map((label) => box(label, { padding: "6px" })),
        }),
        box("end", { "justify-self": "end", "align-self": "end" }),
      ],
    }),
  );
  b.insert(
    root,
    n("section", {
      s: {
        display: "grid",
        "grid-template-areas": '"head head" "side main" "foot foot"',
        "grid-template-columns": "200px 1fr",
        gap: "12px",
        "margin-top": "32px",
      },
      mobile: {
        "grid-template-areas": '"head" "main" "side" "foot"',
        "grid-template-columns": "1fr",
      },
      k: [
        box("head", { "grid-area": "head" }),
        box("side", { "grid-area": "side" }),
        n("div", {
          s: {
            "grid-area": "main",
            position: "relative",
            "min-height": "160px",
            overflow: "hidden",
            "background-color": "#fef9c3",
          },
          k: [
            box("pinned", { position: "absolute", top: "12px", right: "12px", "z-index": "2" }),
            box("under", {
              position: "absolute",
              top: "28px",
              right: "40px",
              "z-index": "1",
              "background-color": "#fecaca",
            }),
            box("clipped", { position: "absolute", bottom: "-18px", left: "-10px" }),
            n("div", {
              s: {
                width: "40%",
                "aspect-ratio": "16 / 9",
                margin: "24px",
                "background-color": "#bbf7d0",
              },
            }),
          ],
        }),
        box("foot", { "grid-area": "foot", "text-align": "center" }),
      ],
    }),
  );
}

function typographyPage(b: Builder): void {
  const root = b.page("typography", { padding: "40px 32px" });
  const article = b.insert(
    root,
    n("article", {
      s: { "max-width": "720px", margin: "0 auto" },
      mobile: { "max-width": "none" },
    }),
  );
  const sizes = ["40px", "32px", "26px", "21px", "18px", "15px"];
  sizes.forEach((size, i) => {
    b.insert(
      article,
      n(`h${i + 1}`, {
        s: {
          "font-size": size,
          "line-height": "1.15",
          "font-weight": String(800 - i * 100),
          "letter-spacing": i < 2 ? "-0.02em" : "0",
          margin: "0 0 0.5em",
        },
        mobile: i < 2 ? { "font-size": "28px" } : undefined,
        k: [`Heading level ${i + 1}: what you edit is what ships`],
      }),
    );
  });
  b.insert(article, n("p", { s: { margin: "0 0 1em" }, k: [LONG] }));
  b.insert(
    article,
    n("p", {
      s: { margin: "0 0 1em", "text-align": "justify", hyphens: "auto", "font-weight": "300" },
      k: [LONGER],
    }),
  );
  b.insert(
    article,
    n("p", {
      s: { margin: "0 0 1em" },
      k: [
        "Inline run: ",
        n("strong", { k: ["strong"] }),
        ", ",
        n("em", { k: ["emphasis"] }),
        ", ",
        n("code", { s: { "background-color": "#f1f5f9", padding: "1px 4px" }, k: ["code()"] }),
        ", ",
        n("mark", { k: ["marked"] }),
        ", ",
        n("small", { k: ["small"] }),
        ", H",
        n("sub", { k: ["2"] }),
        "O, E=mc",
        n("sup", { k: ["2"] }),
        ", ",
        n("abbr", { p: { title: "Cascading Style Sheets" }, k: ["CSS"] }),
        ", ",
        n("kbd", { s: { border: "1px solid #94a3b8", padding: "0 4px" }, k: ["Ctrl"] }),
        ", ",
        n("s", { k: ["struck"] }),
        ", ",
        n("u", { k: ["underlined"] }),
        " and a ",
        n("a", {
          p: { href: "#elsewhere" },
          s: { color: "var(--color-accent)", "text-decoration": "underline" },
          hover: { color: "#000000", "text-decoration": "none" },
          focus: { outline: "2px solid var(--color-accent)" },
          k: ["link with hover and focus rules"],
        }),
        ".",
        n("br"),
        "A line after a break,",
        n("br"),
        n("br"),
        "and one after two.",
      ],
    }),
  );
  b.insert(
    article,
    n("ul", {
      s: { margin: "0 0 1em", "padding-left": "24px" },
      k: [
        n("li", { k: ["First bullet"] }),
        n("li", {
          k: [
            "Second bullet with a nested list",
            n("ol", {
              s: { "list-style-type": "lower-roman" },
              k: [n("li", { k: ["Nested one"] }), n("li", { k: ["Nested two"] })],
            }),
          ],
        }),
        n("li", { s: { "list-style-type": "square" }, k: ["Third, square"] }),
      ],
    }),
  );
  b.insert(
    article,
    n("ol", {
      p: { start: "4", reversed: true },
      s: { margin: "0 0 1em" },
      k: [n("li", { k: ["Counting down"] }), n("li", { k: ["Still counting"] })],
    }),
  );
  b.insert(
    article,
    n("blockquote", {
      s: {
        margin: "0 0 1em",
        padding: "8px 20px",
        "border-left": "4px solid var(--color-accent)",
        "font-style": "italic",
        "font-size": "20px",
      },
      mobile: { "font-size": "17px", padding: "4px 12px" },
      k: ["The published page is the canvas, minus the handles."],
    }),
  );
  b.insert(
    article,
    n("pre", {
      s: {
        margin: "0 0 1em",
        padding: "12px",
        overflow: "hidden",
        "background-color": "#0f172a",
        color: "#e2e8f0",
        "font-family": "var(--font-body)",
        "font-size": "13px",
        "tab-size": "4",
      },
      k: ["function parity() {\n\treturn canvas === published;\n}\n\n  // two leading spaces kept"],
    }),
  );
  b.insert(
    article,
    n("p", {
      s: {
        margin: "0 0 1em",
        "text-transform": "uppercase",
        "letter-spacing": "0.18em",
        "word-spacing": "0.3em",
        "font-size": "12px",
        "text-align": "center",
      },
      tablet: { "text-align": "right" },
      k: ["Spaced capitals, centred then right"],
    }),
  );
  b.insert(
    article,
    n("p", {
      s: {
        margin: "0 0 1em",
        "white-space": "nowrap",
        overflow: "hidden",
        "text-overflow": "ellipsis",
        "max-width": "320px",
      },
      k: [LONG],
    }),
  );
  b.insert(
    article,
    n("div", {
      s: { "column-count": "2", "column-gap": "32px", "column-rule": "1px solid #cbd5e1" },
      mobile: { "column-count": "1" },
      k: [n("p", { s: { margin: "0" }, k: [LONGER] })],
    }),
  );
  b.insert(
    article,
    n("hr", { s: { margin: "24px 0", border: "0", "border-top": "1px solid #94a3b8" } }),
  );
  b.insert(
    article,
    n("table", {
      s: { width: "100%", "border-collapse": "collapse", "font-size": "14px" },
      k: [
        n("thead", {
          k: [
            n("tr", {
              k: ["Plan", "Seats", "Price"].map((label) =>
                n("th", {
                  s: { "text-align": "left", padding: "6px", "border-bottom": "2px solid #334155" },
                  k: [label],
                }),
              ),
            }),
          ],
        }),
        n("tbody", {
          k: [
            ["Solo", "1", "Free"],
            ["Team", "10", "49"],
          ].map((row) =>
            n("tr", {
              k: row.map((cell) =>
                n("td", { s: { padding: "6px", "border-bottom": "1px solid #cbd5e1" }, k: [cell] }),
              ),
            }),
          ),
        }),
      ],
    }),
  );
}

function decorationPage(b: Builder): void {
  const root = b.page("decoration", { padding: "32px" });
  const swatch = (label: string, s: Styles, extra: Options = {}): NodeInput =>
    n("div", {
      ...extra,
      s: {
        "box-sizing": "border-box",
        height: "120px",
        padding: "12px",
        "font-size": "13px",
        "font-weight": "600",
        ...s,
      },
      k: [label],
    });
  b.insert(
    root,
    n("div", {
      s: { display: "grid", "grid-template-columns": "repeat(4, minmax(0, 1fr))", gap: "28px" },
      tablet: { "grid-template-columns": "repeat(3, minmax(0, 1fr))" },
      mobile: { "grid-template-columns": "repeat(2, minmax(0, 1fr))", gap: "16px" },
      k: [
        swatch("linear", {
          "background-image": "linear-gradient(135deg, #f97316, #7c3aed)",
          color: "#fff",
        }),
        swatch("radial", {
          "background-image": "radial-gradient(circle at 30% 30%, #fde68a, #b45309 70%)",
        }),
        swatch("conic", {
          "background-image": "conic-gradient(from 45deg, #22d3ee, #a3e635, #22d3ee)",
        }),
        swatch("layers", {
          "background-image": `linear-gradient(rgba(255,255,255,0.6), rgba(255,255,255,0)), url("${TILE}")`,
          "background-size": "auto, 24px 24px",
          "background-color": "#fafaf9",
        }),
        swatch("image cover", {
          "background-image": `url("${PHOTO}")`,
          "background-size": "cover",
          "background-position": "center",
          color: "#fff",
        }),
        swatch("dashed", { border: "3px dashed #0f766e" }),
        swatch("dotted double", {
          "border-top": "4px dotted #be123c",
          "border-bottom": "6px double #1d4ed8",
          "border-left": "1px solid #111",
        }),
        swatch("radius mix", {
          "border-radius": "40px 8px 24px 0",
          "background-color": "#ddd6fe",
          border: "2px solid #6d28d9",
        }),
        swatch("ellipse", { "border-radius": "50% / 30%", "background-color": "#bae6fd" }),
        swatch("shadow", {
          "box-shadow": "0 1px 2px rgba(0,0,0,0.2), 0 12px 28px rgba(15,23,42,0.25)",
          "background-color": "#fff",
          "border-radius": "10px",
        }),
        swatch("inset", {
          "box-shadow": "inset 0 0 0 4px #f59e0b, inset 0 -24px 24px -12px rgba(0,0,0,0.3)",
          "background-color": "#fffbeb",
        }),
        swatch("opacity", { opacity: "0.45", "background-color": "#be185d", color: "#fff" }),
        swatch("rotate", { transform: "rotate(-6deg)", "background-color": "#a7f3d0" }),
        swatch("scale skew", {
          transform: "scale(0.85) skewX(-8deg)",
          "transform-origin": "top left",
          "background-color": "#fecdd3",
        }),
        swatch("translate", { transform: "translate(10px, 14px)", "background-color": "#e9d5ff" }),
        swatch("outline", {
          outline: "3px solid #2563eb",
          "outline-offset": "4px",
          "background-color": "#eff6ff",
        }),
        swatch("clip", {
          "clip-path": "polygon(0 0, 100% 0, 100% 70%, 50% 100%, 0 70%)",
          "background-color": "#4d7c0f",
          color: "#fff",
        }),
        swatch("filter", {
          filter: "saturate(0.3) contrast(1.2)",
          "background-image": `url("${PHOTO}")`,
          "background-size": "cover",
        }),
        swatch("text shadow", {
          "text-shadow": "1px 1px 0 #fff, 3px 3px 0 #f97316",
          "font-size": "22px",
          "background-color": "#1e293b",
          color: "#fde68a",
        }),
        // An inline style attribute: the published page prints it, the canvas hands it to React.
        swatch(
          "inline wins",
          { "background-color": "#fee2e2", color: "#111" },
          {
            p: { style: "background-color: #166534 !important; color: #fff; border-radius: 18px" },
          },
        ),
      ],
    }),
  );
}

function cascadePage(b: Builder, cls: ReturnType<typeof site>): void {
  const root = b.page("cascade", { padding: "32px" });
  const wrap = b.insert(root, n("main", { c: [cls.stack] }));
  b.insert(wrap, n("div", { c: [cls.card], k: ["Class only"] }));
  b.insert(
    wrap,
    n("div", {
      c: [cls.card],
      s: { padding: "40px", "background-color": "#ecfeff" },
      mobile: { padding: "4px" },
      k: ["Class with a local override of padding and background"],
    }),
  );
  b.insert(wrap, n("div", { c: [cls.card, cls.accent], k: ["card then card-accent"] }));
  b.insert(
    wrap,
    n("div", { c: [cls.accent, cls.card], k: ["card-accent then card, same sheet order"] }),
  );
  b.insert(
    wrap,
    n("div", {
      c: [cls.card, cls.accent, cls.muted],
      s: { "border-width": "6px" },
      tablet: { "border-color": "#0ea5e9" },
      hover: { "background-color": "#fde68a" },
      focus: { "background-color": "#bbf7d0" },
      p: { tabindex: "0" },
      k: ["Three classes, local width, tablet color, hover and focus rules that must stay idle"],
    }),
  );
  b.insert(
    wrap,
    n("p", {
      c: [cls.card, cls.muted],
      p: { class: "parity-note extra-static" },
      k: ["Site CSS adds a prefix here"],
    }),
  );
  b.insert(
    wrap,
    n("a", {
      c: [cls.muted],
      p: { href: "#" },
      s: { color: "#1d4ed8", "align-self": "flex-start" },
      hover: { color: "#b91c1c" },
      k: ["A local color beats the class color"],
    }),
  );
  b.insert(
    wrap,
    n("button", {
      c: [cls.card],
      p: { type: "button" },
      s: { font: "inherit", cursor: "pointer", "align-self": "flex-start" },
      focus: { "box-shadow": "0 0 0 4px rgba(194,65,12,0.4)" },
      k: ["A classed button"],
    }),
  );
}

function tokenPages(b: Builder, cls: ReturnType<typeof site>): void {
  const panel = (label: string, dark: boolean): NodeInput =>
    n("section", {
      p: dark ? { "data-theme": "dark" } : {},
      s: {
        padding: "var(--space)",
        "background-color": "var(--color-bg)",
        color: "var(--color-text)",
        border: "1px solid var(--color-border)",
        "border-radius": "calc(var(--radius) * 2)",
      },
      k: [
        n("h2", { s: { margin: "0 0 8px", color: "var(--color-accent)" }, k: [label] }),
        n("p", { s: { margin: "0 0 16px", color: "var(--color-muted)" }, k: [LONG] }),
        n("div", { c: [cls.card], k: ["A card on the surface color of this theme"] }),
        n("a", {
          p: { href: "#" },
          s: {
            display: "inline-block",
            "margin-top": "16px",
            padding: "10px 18px",
            "border-radius": "var(--radius)",
            "background-color": "var(--color-accent)",
            color: "var(--color-on-accent)",
            "text-decoration": "none",
            "font-weight": "600",
          },
          k: ["Accent button"],
        }),
      ],
    });
  const light = b.page("tokens", { padding: "32px" });
  b.insert(
    light,
    n("div", {
      s: { display: "grid", "grid-template-columns": "1fr 1fr", gap: "var(--space)" },
      mobile: { "grid-template-columns": "1fr" },
      k: [panel("Light, from :root", false), panel("Dark, from data-theme on this panel", true)],
    }),
  );
  // The theme attribute on the page root has to reach the real <body> on both sides.
  const dark = b.page("tokens-dark-body", { padding: "32px" });
  b.run("node.setProps", { id: dark, set: { "data-theme": "dark" } });
  b.insert(dark, panel("Dark, from data-theme on the body", false));
}

function customCssPage(b: Builder): void {
  const root = b.page("custom-css", { padding: "32px" });
  const main = b.insert(root, n("main", { s: { display: "grid", gap: "16px" } }));
  b.insert(main, { kind: "comment", text: " a note for whoever reads the page file " });
  const plain = b.insert(
    main,
    n("div", { k: [n("p", { k: ["No local style, styled by page CSS alone"] })] }),
  );
  const styled = b.insert(
    main,
    n("div", {
      s: { padding: "8px", "background-color": "#e2e8f0" },
      k: [
        n("p", { k: ["Local padding that page CSS overrides"] }),
        n("p", { k: ["Second paragraph"] }),
      ],
    }),
  );
  const list = b.insert(
    main,
    n("ul", { k: ["one", "two", "three", "four"].map((label) => n("li", { k: [label] })) }),
  );
  b.insert(main, { kind: "comment", text: "between the list and the heading" });
  b.insert(main, n("h2", { k: ["Styled through a tag selector"] }));
  b.pageCss(
    root,
    [
      `[data-n="${plain}"] { padding: 24px; border: 2px solid #7c3aed; border-radius: 12px; }`,
      `[data-n="${plain}"]:hover { background: #ede9fe; }`,
      `[data-n="${plain}"] > p { margin: 0; font-weight: 700; color: #5b21b6; }`,
      `[data-n="${styled}"] { padding: 32px; }`,
      `[data-n="${styled}"] p + p { margin-top: 4px; text-decoration: underline; }`,
      `[data-n="${list}"] { list-style: none; padding: 0; display: flex; gap: 8px; }`,
      `[data-n="${list}"] > li { padding: 4px 12px; background: #fef3c7; }`,
      `[data-n="${list}"] > li:nth-child(2n) { background: #fde68a; }`,
      `[data-n="${list}"] > li::before { content: "#"; opacity: 0.5; }`,
      "main h2 { margin: 0; font-size: 28px; border-bottom: 3px double currentColor; }",
      "@media (max-width: 991px) {",
      `  [data-n="${styled}"] { padding: 16px; background-color: #fecdd3; }`,
      "}",
      "@media (max-width: 767px) {",
      `  [data-n="${list}"] { flex-direction: column; }`,
      "  main h2 { font-size: 20px; }",
      "}",
      "",
    ].join("\n"),
  );
}

function imagesPage(b: Builder): void {
  const root = b.page("images", { padding: "32px" });
  b.insert(
    root,
    n("div", {
      s: { display: "grid", "grid-template-columns": "repeat(3, minmax(0, 1fr))", gap: "24px" },
      mobile: { "grid-template-columns": "minmax(0, 1fr)" },
      k: [
        n("img", {
          p: { src: PHOTO, alt: "Hills", width: "600", height: "400" },
          s: { "max-width": "100%", height: "auto" },
        }),
        n("img", {
          p: { src: PHOTO, alt: "Cropped hills" },
          s: {
            width: "100%",
            height: "220px",
            "object-fit": "cover",
            "object-position": "right top",
            "border-radius": "16px",
          },
          tablet: { height: "140px" },
        }),
        n("img", {
          p: { src: PHOTO, alt: "Contained hills" },
          s: {
            width: "100%",
            height: "220px",
            "object-fit": "contain",
            "background-color": "#0f172a",
          },
        }),
        n("figure", {
          s: { margin: "0" },
          k: [
            n("img", {
              p: { src: BADGE, alt: "Badge", width: "64", height: "64" },
              s: { display: "block" },
            }),
            n("figcaption", {
              s: { "font-size": "13px", color: "var(--color-muted)" },
              k: ["A fixed-size badge"],
            }),
          ],
        }),
        n("p", {
          s: { margin: "0" },
          k: [
            "Text with an inline ",
            n("img", {
              p: { src: BADGE, alt: "" },
              s: { width: "1em", height: "1em", "vertical-align": "-0.15em" },
            }),
            " image on the baseline.",
          ],
        }),
        // Inline SVG as page nodes: attribute casing and hyphenated names go through React on the canvas only.
        n("svg", {
          p: {
            viewBox: "0 0 120 80",
            width: "240",
            height: "160",
            role: "img",
            "aria-label": "Chart",
          },
          s: { "max-width": "100%", height: "auto" },
          k: [
            n("rect", {
              p: { x: "0", y: "0", width: "120", height: "80", rx: "8", fill: "#f1f5f9" },
            }),
            n("path", {
              p: {
                d: "M10 60 L40 30 L65 45 L110 12",
                fill: "none",
                stroke: "#c2410c",
                "stroke-width": "4",
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
                "stroke-dasharray": "1 7",
              },
            }),
            n("circle", {
              p: { cx: "110", cy: "12", r: "6", fill: "#c2410c", "fill-opacity": "0.5" },
            }),
            n("text", {
              p: { x: "10", y: "74", "font-size": "9", "text-anchor": "start", fill: "#334155" },
              k: ["weekly"],
            }),
          ],
        }),
      ],
    }),
  );
}

function componentPage(b: Builder): void {
  const root = b.page("code-component", { padding: "32px" }, { components: true });
  b.insert(
    root,
    n("div", {
      s: { display: "grid", "grid-template-columns": "repeat(3, minmax(0, 1fr))", gap: "20px" },
      tablet: { "grid-template-columns": "repeat(2, minmax(0, 1fr))" },
      mobile: { "grid-template-columns": "minmax(0, 1fr)" },
      k: [
        {
          kind: "code-component",
          tag: COMPONENT_TAG,
          props: { label: "Visitors", value: "1,204" },
        },
        {
          kind: "code-component",
          tag: COMPONENT_TAG,
          props: { label: "Orders", value: "88", tone: "dark" },
        },
        {
          kind: "code-component",
          tag: COMPONENT_TAG,
          props: { label: "With page children", value: "3" },
          children: [
            n("p", {
              s: { margin: "0", "font-size": "14px" },
              k: ["A paragraph from the page, in the slot."],
            }),
            n("a", { p: { href: "#" }, s: { color: "#c2410c" }, k: ["And a link"] }),
          ],
        },
        // A local style on the component node: its wrapper stops being display: contents.
        {
          kind: "code-component",
          tag: COMPONENT_TAG,
          props: { label: "Styled wrapper", value: "7" },
          styles: { display: "block", padding: "12px", "background-color": "#fde68a" },
          styleRules: [{ breakpointId: "mobile", declarations: { padding: "4px" } }],
        },
      ],
    }),
  );
}

function responsivePage(b: Builder): void {
  const root = b.page("responsive", { padding: "48px" });
  b.style(root, { padding: "28px", "background-color": "#f0f9ff" }, "tablet");
  b.style(root, { padding: "12px", "background-color": "#fdf2f8", "font-size": "15px" }, "mobile");
  b.insert(
    root,
    n("header", {
      s: {
        display: "flex",
        "justify-content": "space-between",
        "align-items": "center",
        "margin-bottom": "32px",
      },
      mobile: {
        "flex-direction": "column",
        "align-items": "flex-start",
        gap: "8px",
        "margin-bottom": "16px",
      },
      k: [
        n("strong", { s: { "font-size": "24px" }, mobile: { "font-size": "18px" }, k: ["Brand"] }),
        n("nav", {
          s: { display: "flex", gap: "24px" },
          tablet: { gap: "12px" },
          mobile: { display: "none" },
          k: ["Work", "Pricing", "About"].map((label) => n("a", { p: { href: "#" }, k: [label] })),
        }),
        n("button", {
          p: { type: "button" },
          s: { display: "none", font: "inherit" },
          mobile: { display: "block" },
          k: ["Menu"],
        }),
      ],
    }),
  );
  b.insert(
    root,
    n("main", {
      s: { display: "grid", "grid-template-columns": "2fr 1fr", gap: "32px" },
      tablet: { "grid-template-columns": "1fr 1fr", gap: "20px" },
      mobile: { display: "flex", "flex-direction": "column-reverse", gap: "12px" },
      k: [
        n("div", {
          k: [
            n("h1", {
              s: { "font-size": "52px", "line-height": "1.05", margin: "0 0 16px" },
              tablet: { "font-size": "38px" },
              mobile: { "font-size": "28px", "text-align": "center" },
              k: ["One page, three widths"],
            }),
            n("p", {
              s: { margin: "0", "max-width": "48ch" },
              mobile: { "max-width": "none" },
              k: [LONG],
            }),
          ],
        }),
        n("aside", {
          s: {
            padding: "24px",
            "background-color": "#1e293b",
            color: "#fff",
            "border-radius": "16px",
          },
          tablet: { padding: "16px", "border-radius": "8px" },
          mobile: { "border-radius": "0", margin: "0 -12px" },
          k: [
            n("p", {
              s: { margin: "0" },
              k: ["Desktop and tablet sidebar; on a phone it moves above the text."],
            }),
            n("p", {
              s: { display: "none" },
              tablet: { display: "block", margin: "8px 0 0" },
              mobile: { display: "none" },
              k: ["Only at tablet width."],
            }),
          ],
        }),
      ],
    }),
  );
}

function formsPage(b: Builder): void {
  const root = b.page("forms", { padding: "32px" });
  const control: Styles = {
    "box-sizing": "border-box",
    font: "inherit",
    padding: "8px 10px",
    border: "1px solid #94a3b8",
    "border-radius": "6px",
    width: "100%",
  };
  b.insert(
    root,
    n("form", {
      p: { action: "/submit", method: "post", novalidate: true },
      s: { display: "grid", gap: "14px", "max-width": "520px" },
      k: [
        n("label", { p: { for: "f-name" }, k: ["Name"] }),
        n("input", {
          p: { id: "f-name", type: "text", value: "Ada Lovelace", autocomplete: "name" },
          s: control,
        }),
        n("input", {
          p: { type: "email", placeholder: "you@example.com", required: true },
          s: control,
          focus: { "border-color": "#2563eb" },
        }),
        n("input", {
          p: { type: "text", value: "Read only", readonly: true, disabled: true },
          s: control,
        }),
        n("select", {
          s: control,
          k: [
            n("option", { p: { value: "a" }, k: ["First choice"] }),
            n("option", { p: { value: "b", selected: true }, k: ["Second choice, selected"] }),
          ],
        }),
        n("textarea", {
          p: { rows: "3", maxlength: "200" },
          s: control,
          k: ["Text that is already\nin the box"],
        }),
        n("label", {
          s: { display: "flex", gap: "8px", "align-items": "center" },
          k: [n("input", { p: { type: "checkbox", checked: true } }), "Checked box"],
        }),
        n("label", {
          s: { display: "flex", gap: "8px", "align-items": "center" },
          k: [n("input", { p: { type: "radio", name: "r" } }), "Unchecked radio"],
        }),
        n("fieldset", {
          s: { border: "1px solid #cbd5e1", padding: "12px" },
          k: [
            n("legend", { k: ["Group"] }),
            n("progress", { p: { value: "40", max: "100" }, s: { width: "100%" } }),
            n("meter", { p: { value: "0.7" }, s: { width: "100%" } }),
          ],
        }),
        n("details", {
          p: { open: true },
          k: [
            n("summary", { k: ["Open details"] }),
            n("p", { s: { margin: "8px 0 0" }, k: ["Revealed content."] }),
          ],
        }),
        n("details", {
          k: [n("summary", { k: ["Closed details"] }), n("p", { k: ["Hidden content."] })],
        }),
        n("div", {
          s: { display: "flex", gap: "12px" },
          k: [
            n("button", {
              p: { type: "submit" },
              s: { font: "inherit", padding: "8px 16px" },
              k: ["Send"],
            }),
            n("button", {
              p: { type: "button", disabled: true },
              s: { font: "inherit", padding: "8px 16px" },
              k: ["Disabled"],
            }),
          ],
        }),
      ],
    }),
  );
}

function htmlBlockPage(b: Builder): void {
  const root = b.page("html-block", { padding: "32px" });
  b.insert(root, n("h2", { s: { margin: "0 0 16px" }, k: ["Before the embed"] }));
  b.insert(root, {
    kind: "html-block",
    tag: "div",
    styles: { padding: "20px", border: "2px solid #0891b2", "border-radius": "10px" },
    props: {
      html:
        '<h3 style="margin:0 0 8px;color:#0e7490">Pasted markup</h3>' +
        '<p>Raw <b>HTML</b> with a <a href="#x">link</a>, an entity &amp; a list:</p>' +
        '<ul><li>alpha</li><li class="second" style="font-weight:700">beta</li></ul>' +
        '<table border="1" cellpadding="4"><tr><td>cell</td><td>cell</td></tr></table>',
    },
  });
  b.insert(root, n("p", { s: { margin: "16px 0 0" }, k: ["After the embed"] }));
}

function rootBodyPage(b: Builder, cls: ReturnType<typeof site>): void {
  // The page root is the real <body> on the published page and a mirrored one on the canvas:
  // its layout, viewport height and classes only match if the mirroring is exact.
  const root = b.page("root-body", {
    display: "grid",
    "grid-template-rows": "auto 1fr auto",
    gap: "16px",
    padding: "24px",
    "min-height": "100vh",
    "box-sizing": "border-box",
    "background-image": "linear-gradient(180deg, #fff7ed, #ffedd5)",
  });
  b.style(root, { padding: "12px", gap: "8px" }, "mobile");
  b.run("node.setClasses", { id: root, classes: [cls.muted] });
  b.run("node.setProps", {
    id: root,
    set: {
      class: "parity-root",
      "data-section": "home",
      lang: "en-GB",
      style:
        "border-top: 8px solid #c2410c; outline: 2px dashed #7c2d12 !important; outline-offset: -12px",
    },
  });
  b.insert(root, n("header", { c: [cls.card], k: ["Header row, sized by its content"] }));
  b.insert(
    root,
    n("main", { c: [cls.card, cls.accent], k: ["Main row takes the height that is left"] }),
  );
  b.insert(
    root,
    n("footer", {
      c: [cls.card],
      s: { "text-align": "center" },
      k: ["Footer row at the bottom of the viewport"],
    }),
  );
}

/** Page CSS that reaches the top-level nodes through their parent, the page root. */
function bodyChildPage(b: Builder): void {
  const root = b.page("custom-css-body-child", { padding: "32px" });
  b.insert(root, n("main", { k: [n("h2", { k: ["A child of the body"] })] }));
  b.insert(root, n("footer", { k: ["The last child of the body"] }));
  b.pageCss(
    root,
    [
      "body > main { padding: 24px; background: #dcfce7; border: 2px solid #15803d; }",
      "body > main > h2 { margin: 0; }",
      `[data-n="${root}"] > footer { margin-top: 16px; padding: 12px; background: #dbeafe; }`,
      "",
    ].join("\n"),
  );
}

/** The site's own CSS naming one node by its id, as the canvas shows every node. */
function siteNodeSelectorPage(b: Builder): void {
  const root = b.page("site-css-node-selector", { padding: "32px" });
  const target = b.insert(
    root,
    n("p", { s: { margin: "0" }, k: ["Selected by id from the site's CSS"] }),
  );
  const before = b.doc.site.site?.customCss.classes ?? "";
  b.run("site.update", {
    customCss: {
      classes: `${before}[data-n="${target}"] { padding: 24px; background: #fae8ff; border: 2px solid #a21caf; }\n`,
    },
  });
}

function overflowPage(b: Builder): void {
  const root = b.page("overflow-x", { padding: "32px" });
  b.insert(
    root,
    n("p", {
      s: { margin: "0 0 16px" },
      k: ["The band below is wider than any of the viewports."],
    }),
  );
  b.insert(
    root,
    n("div", {
      s: {
        width: "1600px",
        height: "80px",
        "background-image": "linear-gradient(90deg, #fde68a, #f97316 50%, #7c2d12)",
      },
    }),
  );
  b.insert(root, n("p", { s: { margin: "16px 0 0", "white-space": "nowrap" }, k: [LONGER] }));
}

/** Elements the editing surface has rules of its own for. */
function editableAttributePage(b: Builder): void {
  const root = b.page("contenteditable-attribute", { padding: "32px" });
  b.insert(
    root,
    n("div", {
      p: { contenteditable: "true" },
      s: { padding: "16px", "background-color": "#f1f5f9" },
      k: ["An element the page itself makes editable, outlined by a tag rule in the page CSS."],
    }),
  );
  b.pageCss(root, "div { outline: 4px solid #be123c; outline-offset: 4px; }\n");
}

function embeddedStylePage(b: Builder): void {
  const root = b.page("embedded-style", { padding: "32px" });
  b.insert(
    root,
    n("style", {
      k: [
        ".tile { float: left; width: 30%; margin-right: 3%; padding: 20px; background: #e0f2fe; border: 4px solid #0369a1; }\n" +
          '.tile > b::after { content: " > {braces} & <angles>"; font-weight: 400; }\n' +
          ".clear { clear: both; padding-top: 16px; }\n",
      ],
    }),
  );
  for (const label of ["First", "Second", "Third"])
    b.insert(root, n("div", { p: { class: "tile" }, k: [n("b", { k: [label] })] }));
  b.insert(root, n("p", { p: { class: "clear" }, k: ["Cleared paragraph after the floats."] }));
  // A reset of the kind most sites start with: it also matches whatever the editor adds to the document.
  b.pageCss(
    root,
    "*, *::before, *::after { box-sizing: border-box; }\n* { margin: 0; }\nbody * + * { margin-top: 8px; }\n",
  );
}

function languagePage(b: Builder): void {
  const root = b.page("lang-de", { padding: "32px" });
  b.pageMeta(root, "lang", "de");
  b.insert(
    root,
    n("p", {
      s: { margin: "0", "font-size": "24px" },
      k: [
        "Sie sagte: ",
        n("q", { k: ["Was man bearbeitet, wird veröffentlicht"] }),
        ", und meinte es so.",
      ],
    }),
  );
}

function positionedPage(b: Builder): void {
  const root = b.page("positioned", { padding: "0" });
  b.insert(
    root,
    n("header", {
      s: {
        position: "sticky",
        top: "0",
        padding: "16px 32px",
        "background-color": "#111827",
        color: "#fff",
        "z-index": "2",
      },
      k: ["Sticky header"],
    }),
  );
  b.insert(
    root,
    n("main", {
      s: { padding: "32px", "min-height": "420px" },
      k: [n("p", { s: { margin: "0" }, k: [LONG] })],
    }),
  );
  b.insert(
    root,
    n("div", {
      s: {
        position: "fixed",
        right: "24px",
        bottom: "24px",
        padding: "12px 16px",
        "border-radius": "999px",
        "background-color": "#c2410c",
        color: "#fff",
        "box-shadow": "0 8px 24px rgba(0,0,0,0.3)",
      },
      mobile: { right: "8px", bottom: "8px" },
      k: ["Fixed to the viewport corner"],
    }),
  );
}

/**
 * The design system: base styles of bare elements (with a breakpoint and a state of their
 * own), a class over one of them, and a light island inside a dark region.
 */
function designSystemPage(b: Builder, cls: ReturnType<typeof site>): void {
  b.run("baseStyle.set", {
    tag: "h6",
    declarations: {
      margin: "0 0 12px",
      "font-size": "22px",
      "letter-spacing": "0.04em",
      "text-transform": "uppercase",
      color: "var(--color-accent)",
    },
  });
  b.run("baseStyle.set", {
    tag: "h6",
    breakpointId: "mobile",
    declarations: { "font-size": "17px" },
  });
  b.run("baseStyle.set", {
    tag: "blockquote",
    declarations: {
      margin: "0 0 16px",
      padding: "8px 16px",
      "border-left": "4px solid var(--color-border)",
      color: "var(--color-muted)",
    },
  });
  b.run("baseStyle.set", {
    tag: "blockquote",
    state: ":hover",
    declarations: { "border-left-color": "var(--color-accent)" },
  });
  const region = (theme: string, kids: Kid[]): NodeInput =>
    n("section", {
      p: { "data-theme": theme },
      s: {
        padding: "var(--space)",
        "background-color": "var(--color-bg)",
        color: "var(--color-text)",
        border: "1px solid var(--color-border)",
      },
      k: kids,
    });
  const root = b.page("design-system", { padding: "32px" });
  b.insert(
    root,
    region("dark", [
      n("h6", { k: ["A bare heading in the dark region"] }),
      n("blockquote", { k: [LONG] }),
      // A class comes after the element rule, so its color wins over the base style.
      n("h6", { c: [cls.muted], k: ["A heading with a class over its base style"] }),
      region("light", [
        n("h6", { k: ["A light island inside the dark region"] }),
        n("blockquote", { k: ["Tokens are restated here, so nothing dark leaks in."] }),
        n("div", { c: [cls.card], k: ["A card on the light surface"] }),
      ]),
    ]),
  );
}

/** Components designed in the Studio: a badge, and a card that holds one and has a slot. */
function designedComponents(b: Builder): void {
  // The masters are made on a page of their own, which is then the first fixture.
  const root = b.page("components-first-use", { padding: "32px", display: "grid", gap: "20px" });
  const badge = b.insert(
    root,
    n("span", {
      s: {
        display: "inline-block",
        padding: "4px 12px",
        "border-radius": "999px",
        "font-size": "13px",
        color: "var(--color-on-accent)",
        "background-color": "var(--tone, var(--color-accent))",
      },
      mobile: { padding: "2px 8px" },
      k: ["New"],
    }),
  );
  b.run("component.create", { id: "badge", name: "Badge", nodeId: badge });
  b.run("component.bindProp", {
    id: "badge",
    nodeId: badge,
    target: "text",
    prop: { name: "label", type: "text" },
  });
  b.run("component.setProps", {
    id: "badge",
    props: [...b.doc.components.badge!.props, { name: "tone", type: "color" }],
  });
  b.run("component.addVariant", {
    id: "badge",
    name: "Outline",
    rootStyles: [
      {
        declarations: {
          "background-color": "transparent",
          color: "var(--color-accent)",
          border: "1px solid currentColor",
        },
      },
    ],
  });

  const card = b.insert(
    root,
    n("article", {
      s: {
        display: "grid",
        "grid-template-columns": "200px minmax(0, 1fr)",
        gap: "16px 24px",
        padding: "var(--space)",
        border: "1px solid var(--color-border)",
        "border-radius": "var(--radius)",
        "background-color": "var(--color-surface)",
      },
      tablet: { "grid-template-columns": "120px minmax(0, 1fr)" },
      mobile: { "grid-template-columns": "minmax(0, 1fr)", padding: "12px" },
      k: [
        n("img", {
          p: { src: PHOTO, alt: "" },
          s: { width: "100%", height: "auto", display: "block" },
        }),
        n("div", {
          s: { display: "flex", "flex-direction": "column", gap: "12px" },
          k: [
            n("h3", { s: { margin: "0", "font-size": "24px" }, k: ["Card title"] }),
            n("p", { s: { margin: "0", color: "var(--color-muted)" }, k: ["Formatted text."] }),
            n("div", {
              s: { display: "flex", "flex-wrap": "wrap", gap: "8px" },
              mobile: { "flex-direction": "column" },
              k: [n("p", { s: { margin: "0" }, k: ["What a new card starts with."] })],
            }),
            n("a", { p: { href: "#more" }, s: { color: "var(--color-accent)" }, k: ["Read on"] }),
          ],
        }),
      ],
    }),
  );
  const kids = (id: string): string[] =>
    Object.values(b.doc.nodes)
      .filter((node) => node.parentId === id)
      .sort((x, y) => (x.order < y.order ? -1 : 1))
      .map((node) => node.id);
  const [image, body] = kids(card) as [string, string];
  const [title, text, content, link] = kids(body) as [string, string, string, string];
  b.run("component.create", { id: "card", name: "Card", nodeId: card });
  const bind = (nodeId: string, target: string, name: string, type: string) =>
    b.run("component.bindProp", { id: "card", nodeId, target, prop: { name, type } });
  bind(title, "text", "title", "text");
  bind(image, "src", "image", "image");
  bind(text, "html", "text", "richtext");
  bind(link, "href", "link", "link");
  bind(link, "show", "more", "boolean");
  // A component inside a component, given one of its props by the outer one's master.
  b.run("instance.insert", {
    componentId: "badge",
    parentId: body,
    index: 0,
    props: { label: "In a card" },
    variants: ["outline"],
  });
  b.run("component.addSlot", { id: "card", nodeId: content, name: "content" });
  b.run("component.addVariant", {
    id: "card",
    name: "Dark",
    rootStyles: [
      { declarations: { "background-color": "#1c1c22", color: "#f4f4f1" } },
      { breakpointId: "mobile", declarations: { "border-radius": "0", padding: "20px" } },
    ],
  });
  b.style(`${title}.dark`, { color: "#fdba74", "letter-spacing": "0.02em" });
  b.style(`${text}.dark`, { color: "#a8a8a3" });
  b.run("component.addVariant", {
    id: "card",
    name: "Compact",
    group: "Size",
    rootStyles: [{ declarations: { gap: "8px", padding: "8px" } }],
  });

  const place = (
    parentId: string,
    componentId: string,
    props: Record<string, string | boolean> = {},
    variants: string[] = [],
  ) => {
    const made = b.run("instance.insert", { componentId, parentId, props, variants });
    return (made as { id: string }).id;
  };
  const page = (id: string, columns = "minmax(0, 1fr)") =>
    b.page(id, {
      padding: "32px",
      display: "grid",
      gap: "20px",
      "align-items": "start",
      "justify-items": "start",
      "grid-template-columns": columns,
    });

  const props = page("components-props");
  place(props, "card");
  place(props, "card", { title: LONG, more: false });
  place(props, "card", {
    title: "Formatted, linked, another picture",
    image: BADGE,
    link: "#other",
    text: "Some <b>bold</b>, some <em>italic</em> and <a href='#in'>a link</a>.<br>Two lines.",
  });
  place(props, "badge", { label: "Blue", tone: "#1d4ed8" });
  place(props, "badge", { label: "Token", tone: "var(--color-text)" });

  const variants = page("components-variants");
  place(variants, "card", { title: "Default" });
  place(variants, "card", { title: "Dark" }, ["dark"]);
  place(variants, "card", { title: "Compact" }, ["compact"]);
  place(variants, "card", { title: "Dark and compact" }, ["dark", "compact"]);
  // What one instance sets wins over its variant, at each breakpoint.
  const own = place(variants, "card", { title: "Overridden" }, ["dark"]);
  b.style(own, { "background-color": "#7c2d12", "border-width": "4px" });
  b.style(own, { padding: "2px" }, "mobile");
  place(variants, "badge", { label: "Outline" }, ["outline"]);

  const slots = page("components-slots");
  const fillOf = (id: string) => kids(id)[0]!;
  const filled = fillOf(place(slots, "card", { title: "Content of its own" }));
  for (const kid of kids(filled)) b.run("node.remove", { id: kid });
  b.insert(
    filled,
    n("ul", { s: { margin: "0" }, k: [n("li", { k: ["One"] }), n("li", { k: ["Two"] })] }),
  );
  b.insert(filled, n("p", { s: { margin: "0", color: "#1d4ed8" }, k: ["Styled here"] }));
  b.style(filled, { gap: "24px", "border-left": "3px solid var(--color-accent)" });
  b.style(filled, { gap: "4px" }, "mobile");
  const emptied = fillOf(place(slots, "card", { title: "An empty slot" }));
  for (const kid of kids(emptied)) b.run("node.remove", { id: kid });
  // Instances in the slot of an instance: the outer color is not theirs.
  const outer = fillOf(place(slots, "card", { title: "Holds others" }, ["dark"]));
  place(outer, "badge", { label: "Inside" });
  place(outer, "badge", { label: "Inside, green", tone: "#15803d" });
  place(outer, "card", { title: "A card in a card" });

  const nested = page("components-many", "repeat(3, minmax(0, 1fr))");
  for (let i = 0; i < 12; i++)
    place(nested, "card", { title: `Card ${i + 1}`, more: i % 2 === 0 }, [
      ...(i % 3 === 0 ? ["dark"] : []),
      ...(i % 4 === 0 ? ["compact"] : []),
    ]);
}

export function buildFixtures(): FixtureSite {
  const b = new Builder();
  const cls = site(b);
  libraryPages(b);
  layoutPage(b);
  typographyPage(b);
  decorationPage(b);
  cascadePage(b, cls);
  tokenPages(b, cls);
  customCssPage(b);
  imagesPage(b);
  componentPage(b);
  responsivePage(b);
  formsPage(b);
  htmlBlockPage(b);
  rootBodyPage(b, cls);
  bodyChildPage(b);
  siteNodeSelectorPage(b);
  overflowPage(b);
  editableAttributePage(b);
  embeddedStylePage(b);
  languagePage(b);
  positionedPage(b);
  designSystemPage(b, cls);
  designedComponents(b);
  return { doc: b.doc, fixtures: b.fixtures };
}
