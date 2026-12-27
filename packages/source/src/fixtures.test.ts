import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { children, validate } from "@pagestead/doc";
import type { Document, Node } from "@pagestead/schema";
import { describe, expect, test } from "vitest";
import { parseSite, type SiteFiles, serializeSite } from "./index.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A fixture directory as site files: POSIX paths, LF line endings whatever the checkout did. */
function readSite(name: string): SiteFiles {
  const root = join(FIXTURES, name);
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
  walk(root, "");
  return files;
}

function writeSite(name: string, files: SiteFiles): void {
  const root = join(FIXTURES, name);
  rmSync(root, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

const source = readSite("landing");
const doc = parseSite(source);
const written = serializeSite(doc);

function page(path: string) {
  const found = Object.values(doc.pages).find((p) => p.path === path);
  if (!found) throw new Error(`no page at ${path}`);
  return found;
}

function find(d: Document, pageId: string, test: (n: Node) => boolean): Node {
  const found = Object.values(d.nodes).find((n) => n.pageId === pageId && test(n));
  if (!found) throw new Error("node not found");
  return found;
}

/** The text of a node as a browser would collect it. */
function textOf(d: Document, id: string): string {
  const node = d.nodes[id]!;
  if (node.kind === "text") return node.text ?? "";
  return children(d, id)
    .map((child) => textOf(d, child.id))
    .join("");
}

describe("a landing page written by hand, without ids", () => {
  const home = page("/");
  const within = (test: (n: Node) => boolean) => find(doc, home.id, test);

  test("parses to a valid document", () => {
    expect(validate(doc)).toEqual([]);
    expect(
      Object.values(doc.pages)
        .map((p) => p.path)
        .sort(),
    ).toEqual(["/", "/about"]);
  });

  test("reads the head", () => {
    expect(home.title).toBe("Northwind Coffee — roasted in small batches");
    expect(home.meta.description).toBe(
      "Single-origin beans, roasted weekly & shipped the next day.",
    );
    expect(home.meta.viewport).toBe("width=device-width, initial-scale=1");
    expect(home.meta["cms:html"]).toEqual({ lang: "en" });
    // Markup the model has no field for is kept as written.
    expect(home.meta["cms:head"]).toBe(
      [
        '<meta property="og:title" content="Northwind Coffee">',
        '<link rel="preconnect" href="https://fonts.example.com">',
        '<script type="application/ld+json">{"@context": "https://schema.org", "@type": "CafeOrCoffeeShop", "name": "Northwind <Coffee>"}</script>',
      ].join("\n"),
    );
  });

  test("keeps the text a reader sees and drops only indentation", () => {
    const h1 = within((n) => n.tag === "h1");
    expect(children(doc, h1.id).map((n) => n.text ?? `<${n.tag}>`)).toEqual([
      "Coffee, ",
      "<em>",
      " this week.",
    ]);
    // Links on separate lines are separated by a space on screen, so by a text node here.
    const nav = within((n) => n.tag === "nav");
    expect(children(doc, nav.id).map((n) => n.text ?? `<${n.tag}>`)).toEqual([
      "<a>",
      " ",
      "<a>",
      " ",
      "<a>",
    ]);
    const li = within((n) => n.tag === "li" && textOf(doc, n.id).startsWith("Bloom"));
    expect(textOf(doc, li.id)).toBe("Bloom for 30 seconds.");
    // Block elements on their own lines have nothing between them.
    const ul = within((n) => n.tag === "ul");
    expect(children(doc, ul.id).every((n) => n.tag === "li")).toBe(true);
    const p = within((n) => n.tag === "p" && textOf(doc, n.id).includes("four farms"));
    expect(textOf(doc, p.id)).toContain("past 30\u00a0days.");
    expect(textOf(doc, p.id)).toContain("Tuesdays & ship");
  });

  test("keeps preformatted text exactly", () => {
    const pre = within((n) => n.tag === "pre");
    expect(textOf(doc, pre.id)).toBe("ratio   1 : 16\nwater   94 °C\ntime    3:30\n");
    const textarea = within((n) => n.tag === "textarea");
    expect(textOf(doc, textarea.id)).toBe("Leave at the door.");
  });

  test("reads attributes, classes, bindings and components", () => {
    expect(within((n) => n.tag === "button" && n.props.disabled !== undefined).props).toEqual({
      type: "button",
      disabled: true,
    });
    expect(within((n) => n.tag === "img").props).toEqual({ src: "/logo.svg", alt: "" });
    expect(within((n) => n.tag === "input").props.required).toBe(true);

    const cta = within((n) => n.tag === "a" && n.props.href === "/beans" && n.classes.length > 0);
    expect(cta.bindings).toEqual({ href: "featured.url" });
    expect(cta.classes.map((id) => doc.styleSources[id]?.name)).toEqual(["btn"]);

    // Utility classes are not valid class names of the model; the attribute stays a prop.
    const li = within((n) => n.props.class !== undefined);
    expect(li.props.class).toBe("md:hidden w-1/2");
    expect(li.classes).toEqual([]);

    const hero3d = within((n) => n.tag === "c-hero3d");
    expect(hero3d.kind).toBe("code-component");
    expect(hero3d.props).toEqual({ beans: "240", speed: "slow" });

    const svg = within((n) => n.tag === "svg");
    expect(svg.props.viewBox).toBe("0 0 24 24");
    expect(within((n) => n.tag === "linearGradient").props).toEqual({ id: "g" });
  });

  test("maps class rules, tokens and breakpoints onto the model", () => {
    const btn = Object.values(doc.styleSources).find((s) => s.name === "btn")!;
    const decls = Object.values(doc.styles).filter((d) => d.sourceId === btn.id);
    expect(
      decls.map((d) => `${d.breakpointId}${d.state} ${d.property}: ${d.value}`).sort(),
    ).toEqual([
      "base background: var(--brand)",
      "base border-radius: 999px",
      "base color: var(--brand-ink)",
      "base display: inline-block",
      "base padding: var(--space-2) calc(var(--space-2) * 2)",
      "base:focus-visible outline-offset: 2px",
      "base:focus-visible outline: 2px solid currentColor",
      "base:hover filter: brightness(1.1)",
      "mobile display: block",
    ]);
    // Classes used in the page but never styled exist too.
    expect(
      Object.values(doc.styleSources)
        .map((s) => s.name)
        .sort(),
    ).toEqual(["btn", "card", "hero", "logo", "page", "site-header"]);
    expect(doc.tokens.brand).toEqual({
      id: "brand",
      kind: "other",
      name: "brand",
      value: "#7a4b2a",
      modes: { dark: "#d9a066" },
    });
    expect(doc.tokens["font-display"]?.value).toBe('"Fraunces", Georgia, serif');
    expect(Object.keys(doc.breakpoints)).toEqual(["base", "tablet", "mobile", "wide"]);
  });

  test("preserves CSS it cannot map, byte for byte", () => {
    const fontFace = `@font-face {
  font-family: "Fraunces";
  src: url("/fonts/fraunces.woff2") format("woff2");
  font-display: swap;
}`;
    const keyframes = `@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}`;
    const classes = written["styles/classes.css"]!;
    for (const block of [
      fontFace,
      keyframes,
      "*, *::before, *::after { box-sizing: border-box; }",
      "/* Images inside cards are full-bleed. */\n.card > img { width: 100%; }",
    ]) {
      expect(source["styles/classes.css"]).toContain(block);
      expect(classes).toContain(block);
    }
    // A rule the model cannot hold, inside a breakpoint it can: kept, in its own block.
    expect(classes).toContain(
      "@media (max-width: 767px) {\n  .card > img { border-radius: 0; }\n}",
    );
    expect(written["styles/tokens.css"]).toContain(
      "@media (prefers-reduced-motion: reduce) {\n  :root { --motion: 0s; }\n}",
    );
    expect(written["styles/tokens.css"]).toContain(
      "/* Brand palette. Edit here or in the Studio. */",
    );
    // A page file with no ids has nothing the model can own: all of it is kept.
    expect(home.meta["cms:css"]).toBe(source["pages/index.page.css"]);
    expect(written["pages/index.page.css"]).toBe(`/* cms:custom */\n${home.meta["cms:css"]}`);
    // Extra settings in the config file survive as well.
    expect(JSON.parse(written["cms.config.json"]!).siteName).toBe("Northwind Coffee");
  });

  test("assigns the same ids every time", () => {
    expect(parseSite(source)).toEqual(doc);
  });

  test("re-serializes to stable output", () => {
    const again = parseSite(written);
    expect(again).toEqual(doc);
    expect(serializeSite(again)).toEqual(written);
  });

  test("matches the recorded output", () => {
    // The recorded files pin the format. After a deliberate change, run the tests once
    // with CMS_UPDATE_FIXTURES=1 and review the diff.
    if (process.env.CMS_UPDATE_FIXTURES) writeSite("landing.expected", written);
    expect(written).toEqual(readSite("landing.expected"));
  });
});

describe("a page that was saved once and then edited by hand", () => {
  const about = page("/about");
  const body = children(doc, about.rootNodeId);

  test("keeps stated ids and gives new elements their own", () => {
    expect(about.id).toBe("about");
    expect(about.rootNodeId).toBe("ab0");
    expect(body.map((n) => n.tag)).toEqual(["h1", "p", "p", "p"]);
    expect(body[0]!.id).toBe("ab1");
    expect(body[1]!.id).toBe("ab3");
    expect(children(doc, "ab3").map((n) => n.id)).toEqual(["ab3.a0", "ab5", "ab3.a2"]);
    expect(doc.nodes["ab5.a0"]?.text).toBe("2014");
  });

  test("gives a copy-pasted element new ids instead of sharing them", () => {
    const copy = body[3]!;
    expect(copy.id).not.toBe("ab3");
    const copiedText = children(doc, copy.id)[0]!;
    expect(copiedText.id).not.toBe("ab3.a0");
    expect(copiedText.text).toBe("Started in a copy-pasted paragraph.");
    expect(new Set(Object.keys(doc.nodes)).size).toBe(Object.keys(doc.nodes).length);
  });

  test("reads local styles, drops rules for deleted nodes and keeps the rest", () => {
    const local = Object.values(doc.styles)
      .filter((d) => d.sourceId === "ab1")
      .map((d) => `${d.breakpointId}${d.state} ${d.property}: ${d.value}`)
      .sort();
    expect(local).toEqual([
      "base color: var(--brand)",
      "base margin: 0 0 24px",
      "base:hover color: black",
      "mobile margin: 0 0 12px",
    ]);
    expect(Object.values(doc.styles).some((d) => d.sourceId === "gone")).toBe(false);
    expect(about.meta["cms:css"]).toBe(
      '@media (max-width: 767px) {\n  [data-n="ab3"] b { font-weight: 900; }\n}\n',
    );
  });
});
