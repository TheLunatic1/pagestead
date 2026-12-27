import { createRegistry, type NodeInput } from "@pagestead/commands";
import { children, subtree, validate } from "@pagestead/doc";
import { type Document, emptyDocument, type JsonValue } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { compile, el } from "./build.ts";
import { ELEMENT_GROUPS, SECTION_GROUPS } from "./groups.ts";
import {
  families,
  getLibraryItem,
  LIBRARY,
  type LibraryItem,
  libraryNode,
  variantOf,
} from "./index.ts";
import { TOKENS, type TokenName } from "./tokens.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

/** A document with one empty page, plus a dispatch that records what it ran. */
function harness(doc: Document = emptyDocument()) {
  const state = { doc };
  const log: { name: string; input: unknown }[] = [];
  const dispatch = (name: string, input: unknown): JsonValue | undefined => {
    const out = registry.execute(name, input, { doc: state.doc, actor, permissions: "*" });
    state.doc = out.doc;
    log.push({ name, input });
    return out.result;
  };
  const page = dispatch("page.create", { path: "/" }) as { rootNodeId: string };
  log.length = 0;
  return { state, log, dispatch, getDoc: () => state.doc, bodyId: page.rootNodeId };
}

function insert(item: LibraryItem, doc?: Document) {
  const h = harness(doc);
  const out = h.dispatch("node.insert", {
    parentId: h.bodyId,
    node: libraryNode(item, h.getDoc()),
  }) as { id: string };
  return { ...h, id: out.id };
}

interface Rule {
  /** Child indexes from the item's root, over the children node.insert creates. */
  path: number[];
  breakpointId: string;
  state: string;
  declarations: Record<string, string>;
}

/** Every style rule of an item beyond the base breakpoint, with where its node ends up. */
function rules(node: NodeInput, path: number[] = []): Rule[] {
  const out: Rule[] = (node.styleRules ?? []).map((rule) => ({
    path,
    breakpointId: rule.breakpointId ?? "base",
    state: rule.state ?? "",
    declarations: rule.declarations,
  }));
  // The text shorthand becomes the first child.
  const shift = node.text !== undefined && node.kind !== "text" && node.tag ? 1 : 0;
  (node.children ?? []).forEach((child, i) => {
    out.push(...rules(child, [...path, i + shift]));
  });
  return out;
}

function nodeAt(doc: Document, rootId: string, path: readonly number[]): string | undefined {
  let id: string | undefined = rootId;
  for (const index of path) id = id === undefined ? undefined : children(doc, id)[index]?.id;
  return id;
}

function walk(node: NodeInput, visit: (node: NodeInput) => void): void {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

/** Every style value an item can produce, at every breakpoint and in every state. */
function styleEntries(item: LibraryItem): [property: string, value: string][] {
  const out: [string, string][] = [];
  walk(item.node, (node) => out.push(...Object.entries(node.styles ?? {})));
  for (const rule of rules(item.node)) out.push(...Object.entries(rule.declarations));
  return out;
}

/** The same containment rule as the css package: nothing that could end the declaration early. */
function isSelfContained(value: string): boolean {
  let depth = 0;
  let quote = "";
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") {
      if (--depth < 0) return false;
    } else if (ch === ";" || ch === "{" || ch === "}" || ch === "\\") return false;
  }
  return depth === 0 && quote === "";
}

/** The text an element would be announced with: its own and its descendants'. */
function textOf(node: NodeInput): string {
  return `${node.text ?? ""} ${(node.children ?? []).map(textOf).join(" ")}`;
}

/** Every `var(--name, fallback)` in a value, innermost included. */
function tokenUses(value: string): { name: string; fallback: string | undefined }[] {
  const out: { name: string; fallback: string | undefined }[] = [];
  for (let at = value.indexOf("var("); at !== -1; at = value.indexOf("var(", at + 1)) {
    let depth = 0;
    let end = at + 3;
    for (; end < value.length; end++) {
      if (value[end] === "(") depth++;
      else if (value[end] === ")" && --depth === 0) break;
    }
    const inside = value.slice(at + 4, end);
    const comma = inside.indexOf(",");
    const name = (comma === -1 ? inside : inside.slice(0, comma)).trim().replace(/^--/, "");
    out.push({ name, fallback: comma === -1 ? undefined : inside.slice(comma + 1).trim() });
  }
  return out;
}

/** A value with every theme token taken out, fallback and all: what is left is the item's own. */
function withoutTokens(value: string): string {
  let out = value;
  // Last first: a fallback may name a token listed above it.
  for (const name of (Object.keys(TOKENS) as TokenName[]).reverse())
    out = out.split(`var(--${name}, ${TOKENS[name]})`).join("");
  return out;
}

/** Custom properties an item sets on one node for another to read: never theme values. */
const LOCAL_VARIABLE = /^(accordion|tab|tip|nav)-[a-z]+$/;
const SPACING = /^(padding|margin|gap|row-gap|column-gap)(-[a-z]+)*$/;
const NAMED_COLORS = new Set([
  "white",
  "black",
  "red",
  "green",
  "blue",
  "gray",
  "grey",
  "orange",
  "yellow",
  "purple",
  "pink",
  "brown",
  "silver",
  "navy",
  "teal",
  "gold",
  "tomato",
  "coral",
  "crimson",
]);

const REQUIRED_IDS = [
  "section",
  "container",
  "stack",
  "row",
  "columns-2",
  "columns-3",
  "heading",
  "paragraph",
  "button-primary",
  "button-secondary",
  "button-ghost",
  "link",
  "image",
  "list",
  "divider",
  "spacer",
  "input",
  "textarea",
  "form",
  "grid",
  "rich-text",
  "quote",
  "button-group",
  "video",
  "icon",
  "svg",
  "embed",
  "select",
  "checkbox",
  "radio",
  "switch",
  "label",
  "submit",
  "navbar",
  "menu",
  "footer-links",
  "breadcrumb",
  "card",
  "badge",
  "avatar",
  "table",
  "accordion",
  "tabs",
  "modal",
  "dropdown",
  "tooltip",
  "slider",
  "header-nav",
  "hero-centered",
  "hero-split",
  "features-grid",
  "pricing-cards",
  "testimonials",
  "faq",
  "cta-banner",
  "footer",
];

describe("LIBRARY", () => {
  it("has every required item, with unique kebab-case ids", () => {
    const ids = LIBRARY.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const id of REQUIRED_IDS) expect(getLibraryItem(id)?.id).toBe(id);
    expect(getLibraryItem("no-such-item")).toBeUndefined();
  });

  it("has one rule per node, breakpoint and state", () => {
    for (const item of LIBRARY) {
      const keys = rules(item.node).map((o) => `${o.path.join(".")}|${o.breakpointId}|${o.state}`);
      expect(new Set(keys).size, item.id).toBe(keys.length);
    }
  });

  describe.each(LIBRARY.map((item) => [item.id, item] as const))("%s", (_id, item) => {
    it("is described for the Add panel", () => {
      expect(item.name.trim()).not.toBe("");
      expect(item.group.trim()).not.toBe("");
      expect(item.keywords.length).toBeGreaterThan(0);
      expect(["elements", "sections"]).toContain(item.category);
      expect(item.category === "sections" ? SECTION_GROUPS : ELEMENT_GROUPS).toContain(item.group);
      if (item.category === "sections") expect(item.previewWidth).toBe(1200);
      else expect(item.previewWidth).toBeGreaterThanOrEqual(320);
    });

    it("inserts with one command into a valid document, with every style rule", () => {
      const { state, log, id } = insert(item);
      expect(validate(state.doc)).toEqual([]);
      expect(state.doc.nodes[id]?.parentId).toBeDefined();
      expect(log.map((entry) => entry.name)).toEqual(["node.insert"]);

      for (const rule of rules(item.node)) {
        const target = nodeAt(state.doc, id, rule.path);
        expect(target).toBeDefined();
        expect(state.doc.nodes[target!]?.kind).toBe("element");
        for (const [property, value] of Object.entries(rule.declarations)) {
          const decl = Object.values(state.doc.styles).find(
            (d) =>
              d.sourceId === target &&
              d.breakpointId === rule.breakpointId &&
              d.state === rule.state &&
              d.property === property,
          );
          expect(decl?.value).toBe(value);
        }
      }
      // And nothing else: every declaration comes from the item.
      let declared = 0;
      walk(item.node, (node) => {
        declared += Object.keys(node.styles ?? {}).length;
        for (const rule of node.styleRules ?? []) declared += Object.keys(rule.declarations).length;
      });
      expect(Object.keys(state.doc.styles).length).toBe(declared);
    });

    it("uses only safe local styles, with every theme value taken from a token", () => {
      for (const [property, value] of styleEntries(item)) {
        expect(property, property).toMatch(/^(--)?[a-z]+(-[a-z]+)*$/);
        expect(isSelfContained(value), `${property}: ${value}`).toBe(true);
        // A theme value is `var(--name, fallback)` for a name in TOKENS, with exactly its fallback.
        for (const use of tokenUses(value)) {
          if (!Object.hasOwn(TOKENS, use.name)) {
            // The item's own switches (see interactive.ts) are not theme tokens.
            expect(use.name, `${property}: ${value}`).toMatch(LOCAL_VARIABLE);
            continue;
          }
          expect(use.fallback, `${property}: ${value}`).toBe(TOKENS[use.name as TokenName]);
        }
        const bare = withoutTokens(value);
        // No literal color outside a token.
        expect(bare, `${property}: ${value}`).not.toMatch(
          /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/i,
        );
        expect(
          bare.split(/[^a-z-]+/i).filter((word) => NAMED_COLORS.has(word.toLowerCase())),
        ).toEqual([]);
        // No font family, radius, shadow or spacing length outside a token.
        if (property === "font-family") expect(bare.trim(), value).toMatch(/^(inherit)?$/);
        if (SPACING.test(property) || /radius$/.test(property))
          expect(bare, `${property}: ${value}`).not.toMatch(/\d(px|rem|em|vw|vh|%)/);
        if (property === "box-shadow")
          expect(bare, `${property}: ${value}`).not.toMatch(/\d+px\s+\d+px/);
        // A font size is a step of the type scale, or a clamp()/calc() built from steps:
        // viewport units and plain factors may stand beside them, a fixed length may not.
        if (property === "font-size") {
          expect(tokenUses(value).length, `${property}: ${value}`).toBeGreaterThan(0);
          for (const use of tokenUses(value)) expect(use.name, value).toMatch(/^text-/);
          expect(bare, `${property}: ${value}`).not.toMatch(/\d(px|rem|em|pt|%)/);
        }
      }
    });

    it("carries no classes, inline styles or event handlers, and no script it does not declare", () => {
      let scripts = 0;
      walk(item.node, (node) => {
        expect(node.classes ?? []).toEqual([]);
        if (node.tag === "script") scripts++;
        for (const [key, value] of Object.entries(node.props ?? {})) {
          expect(key).not.toBe("style");
          expect(key).not.toMatch(/^on/i);
          if (typeof value === "string") expect(value).not.toMatch(/^\s*javascript:/i);
        }
      });
      if (item.script === undefined) expect(scripts).toBe(0);
      else expect(item.script.trim()).not.toBe("");
    });

    it("loads nothing from another site", () => {
      walk(item.node, (node) => {
        for (const [key, value] of Object.entries(node.props ?? {})) {
          if (!["src", "poster", "srcset", "data"].includes(key)) continue;
          expect(String(value), `${node.tag} ${key}`).toMatch(
            /^(data:image\/svg\+xml,|about:blank$)/,
          );
        }
      });
    });

    it("is accessible: named images and controls, headings in order, everything focusable", () => {
      const levels: number[] = [];
      walk(item.node, (node) => {
        const props = node.props ?? {};
        const named = () =>
          typeof props["aria-label"] === "string" || typeof props["aria-labelledby"] === "string";
        if (node.tag === "img") expect(typeof props.alt, "img alt").toBe("string");
        if (node.tag === "img" && props["aria-hidden"] !== "true")
          expect(String(props.alt).trim(), "img alt").not.toBe("");
        if (node.tag === "svg")
          expect(props["aria-hidden"] === "true" || (props.role === "img" && named()), "svg").toBe(
            true,
          );
        if (node.tag === "iframe")
          expect(String(props.title ?? "").trim(), "iframe title").not.toBe("");
        if (node.tag === "video") expect(named(), "video name").toBe(true);
        if (node.tag === "nav" || props.role === "region")
          expect(named(), `${node.tag} name`).toBe(true);
        const level = /^h([1-6])$/.exec(node.tag ?? "")?.[1];
        if (level) levels.push(Number(level));
        // A link or button needs something to announce.
        if (node.tag === "a" || node.tag === "button")
          expect(textOf(node).trim() !== "" || named(), `${node.tag} name`).toBe(true);
        if (node.tag === "a") expect(typeof props.href, "a href").toBe("string");
        // Nothing takes itself out of the tab order or steals a place in it.
        if (props.tabindex !== undefined) expect(String(props.tabindex)).toBe("0");
        // What scrolls on its own can be scrolled from the keyboard.
        const scrolls = ["overflow", "overflow-x", "overflow-y"].some((key) =>
          /auto|scroll/.test(node.styles?.[key] ?? ""),
        );
        if (scrolls) expect(String(props.tabindex), "scroll container").toBe("0");
        // A removed outline is replaced, not just removed.
        for (const rule of node.styleRules ?? [])
          if (/focus/.test(rule.state ?? ""))
            expect(rule.declarations.outline, "focus style").not.toBe("none");
      });
      // A form control has a label: it sits in one, or is named directly.
      const inLabel = (node: NodeInput, labelled: boolean): void => {
        const props = node.props ?? {};
        if (["input", "select", "textarea"].includes(node.tag ?? "") && props.type !== "hidden")
          expect(
            labelled || typeof props["aria-label"] === "string" || typeof props.id === "string",
            `${node.tag} label`,
          ).toBe(true);
        for (const child of node.children ?? []) inLabel(child, labelled || node.tag === "label");
      };
      inLabel(item.node, false);
      // Headings never skip a level on the way down, and a section opens with h1 or h2.
      if (item.category === "sections" && levels.length > 0)
        expect(levels[0], "first heading").toBeLessThanOrEqual(2);
      levels.forEach((level, at) => {
        if (at > 0)
          expect(level - levels[at - 1]!, `h${levels[at - 1]} then h${level}`).toBeLessThanOrEqual(
            1,
          );
      });
      expect(levels.filter((level) => level === 1).length).toBeLessThanOrEqual(1);
    });

    it("keeps the ids it declares and the references to them together", () => {
      const ids: string[] = [];
      const refs: string[] = [];
      walk(item.node, (node) => {
        for (const [key, value] of Object.entries(node.props ?? {})) {
          if (typeof value !== "string") continue;
          if (key === "id") ids.push(value);
          else if (
            [
              "for",
              "popovertarget",
              "commandfor",
              "aria-controls",
              "aria-labelledby",
              "aria-describedby",
            ].includes(key)
          )
            refs.push(...value.split(/\s+/));
          else if (key === "href" && value.length > 1 && value.startsWith("#"))
            refs.push(value.slice(1));
        }
      });
      expect(new Set(ids).size, "duplicate id").toBe(ids.length);
      for (const ref of refs) expect(ids, `reference to #${ref}`).toContain(ref);
      // Two copies on one page never share an id.
      const first = libraryNode(item, emptyDocument(), "aa11");
      const second = libraryNode(item, emptyDocument(), "bb22");
      const idsOf = (node: NodeInput): string[] => {
        const out: string[] = [];
        walk(node, (n) => {
          if (typeof n.props?.id === "string") out.push(n.props.id);
        });
        return out;
      };
      expect(idsOf(first)).toEqual(ids.map((id) => `${id}-aa11`));
      expect(idsOf(first).filter((id) => idsOf(second).includes(id))).toEqual([]);
    });

    it("sets its own box-sizing at the root", () => {
      expect(item.node.styles?.["box-sizing"]).toBe("border-box");
    });
  });

  it("gives empty layout containers a height to drop into", () => {
    for (const id of ["section", "container", "stack", "row"])
      expect(getLibraryItem(id)!.node.styles?.["min-height"], id).toMatch(/^\d+px$/);
    for (const id of ["columns-2", "columns-3"])
      for (const cell of getLibraryItem(id)!.node.children ?? [])
        expect(cell.styles?.["min-height"], id).toMatch(/^\d+px$/);
  });

  it("collapses columns on smaller screens", () => {
    const { state, id } = insert(getLibraryItem("columns-3")!);
    const columns = (breakpointId: string) =>
      Object.values(state.doc.styles).find(
        (d) =>
          d.sourceId === id &&
          d.breakpointId === breakpointId &&
          d.property === "grid-template-columns",
      )?.value;
    expect(columns("base")).toBe("repeat(3, minmax(0, 1fr))");
    expect(columns("tablet")).toBe("repeat(2, minmax(0, 1fr))");
    expect(columns("mobile")).toBe("minmax(0, 1fr)");
  });

  it("gives buttons a hover style and images an alt text", () => {
    for (const id of ["button-primary", "button-secondary", "button-ghost"])
      expect(
        getLibraryItem(id)!.node.styleRules?.some((rule) => rule.state === ":hover"),
        id,
      ).toBe(true);
    const image = getLibraryItem("image")!.node;
    expect(image.props?.alt).toBeTypeOf("string");
    expect(String(image.props?.src)).toMatch(/^data:image\/svg\+xml,/);
  });
});

describe("families", () => {
  const elements = families(LIBRARY.filter((item) => item.category === "elements"));

  it("makes every element a tile with at least two variants", () => {
    expect(elements.length).toBeGreaterThanOrEqual(40);
    for (const family of elements) {
      expect(family.items.length, family.id).toBeGreaterThanOrEqual(2);
      expect(family.axes.length, family.id).toBeGreaterThanOrEqual(1);
      // The tile is named for the thing, each variant for what sets it apart.
      for (const item of family.items) expect(item.name.startsWith(`${family.name} — `)).toBe(true);
      expect(new Set(family.items.map((item) => item.group)).size).toBe(1);
    }
    expect(new Set(elements.map((family) => family.id)).size).toBe(elements.length);
  });

  it("reaches every variant through its axes, and only that one", () => {
    for (const family of elements)
      for (const item of family.items) {
        expect(variantOf(family, item.family!.axes).id).toBe(item.id);
        const same = family.items.filter(
          (other) => JSON.stringify(other.family!.axes) === JSON.stringify(item.family!.axes),
        );
        expect(same.length, item.id).toBe(1);
      }
    const button = elements.find((family) => family.id === "button")!;
    expect(button.axes).toEqual([
      ["Style", ["Primary", "Secondary", "Ghost", "Link"]],
      ["Size", ["Medium", "Small", "Large"]],
    ]);
    expect(button.items.length).toBe(12);
    expect(variantOf(button, { Style: "Ghost", Size: "Large" }).id).toBe("button-ghost-lg");
    // An unknown choice falls back to the nearest variant instead of nothing.
    expect(variantOf(button, { Style: "Ghost", Size: "Huge" }).id).toBe("button-ghost");
  });

  it("has elements in every element category and sections in every section category", () => {
    for (const group of ELEMENT_GROUPS)
      expect(
        LIBRARY.some((item) => item.category === "elements" && item.group === group),
        group,
      ).toBe(true);
    for (const group of SECTION_GROUPS)
      expect(
        LIBRARY.some((item) => item.category === "sections" && item.group === group),
        group,
      ).toBe(true);
  });

  it("lists items in category order", () => {
    const order = (items: LibraryItem[], groups: readonly string[]) =>
      items.map((item) => groups.indexOf(item.group));
    for (const [category, groups] of [
      ["elements", ELEMENT_GROUPS],
      ["sections", SECTION_GROUPS],
    ] as const) {
      const indexes = order(
        LIBRARY.filter((item) => item.category === category),
        groups,
      );
      expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
    }
  });
});

describe("interactive items", () => {
  const script = (item: LibraryItem) => {
    let found = false;
    walk(item.node, (node) => {
      if (node.tag === "script") found = true;
    });
    return found;
  };

  it("work without any script", () => {
    expect(LIBRARY.filter((item) => item.script !== undefined || script(item))).toEqual([]);
  });

  it("are native elements a keyboard can drive", () => {
    const tags = (id: string) => {
      const out: string[] = [];
      walk(getLibraryItem(id)!.node, (node) => out.push(node.tag ?? ""));
      return out;
    };
    expect(tags("accordion")).toContain("summary");
    expect(tags("modal")).toEqual(expect.arrayContaining(["dialog", "button"]));
    expect(tags("dropdown")).toContain("button");
    expect(tags("tabs").filter((tag) => tag === "input").length).toBe(3);
    // One radio group per set of tabs, and one name per exclusive accordion: the name is
    // the root's id, so each copy gets its own.
    const names = (node: NodeInput) => {
      const out = new Set<string>();
      walk(node, (n) => {
        if (typeof n.props?.name === "string") out.add(n.props.name);
      });
      return [...out];
    };
    const doc = emptyDocument();
    expect(names(libraryNode(getLibraryItem("tabs")!, doc, "x1"))).toEqual(["tabs-x1"]);
    expect(names(libraryNode(getLibraryItem("accordion-single")!, doc, "x1"))).toEqual([
      "accordion-x1",
    ]);
    // A form field keeps the name it submits under.
    expect(names(libraryNode(getLibraryItem("form")!, doc, "x1"))).toEqual([
      "name",
      "email",
      "message",
    ]);
    const dialog = libraryNode(getLibraryItem("modal")!, doc, "x1");
    const props: Record<string, unknown>[] = [];
    walk(dialog, (n) => props.push(n.props ?? {}));
    expect(props.find((p) => p.command === "show-modal")?.commandfor).toBe("modal-x1");
    expect(props.find((p) => p.id === "modal-x1")?.["aria-labelledby"]).toBe("modal-title-x1");
  });
});

describe("libraryNode", () => {
  it("leaves out rules for breakpoints the document does not have", () => {
    const doc = emptyDocument();
    delete doc.breakpoints.mobile;
    const item = getLibraryItem("columns-3")!;
    const all = rules(item.node);
    const kept = rules(libraryNode(item, doc));
    expect(kept).toEqual(all.filter((rule) => rule.breakpointId !== "mobile"));
    expect(kept.length).toBeLessThan(all.length);

    const { state, id } = insert(item, doc);
    expect(validate(state.doc)).toEqual([]);
    expect(Object.values(state.doc.styles).some((d) => d.breakpointId === "mobile")).toBe(false);
    expect(
      Object.values(state.doc.styles).some((d) => d.sourceId === id && d.breakpointId === "tablet"),
    ).toBe(true);
  });

  it("is the item's own node when every breakpoint exists, and never changes the item", () => {
    const item = getLibraryItem("pricing-cards")!;
    const before = structuredClone(item.node);
    expect(libraryNode(item, emptyDocument())).toEqual(item.node);
    const bare = emptyDocument();
    delete bare.breakpoints.tablet;
    delete bare.breakpoints.mobile;
    libraryNode(item, bare);
    expect(item.node).toEqual(before);
  });

  it("creates exactly the nodes the item describes", () => {
    const item = getLibraryItem("pricing-cards")!;
    const { state, id } = insert(item);
    let described = 0;
    walk(item.node, (node) => {
      // The text shorthand becomes one extra text node.
      described += node.text !== undefined && node.kind !== "text" ? 2 : 1;
    });
    expect(subtree(state.doc, id).length).toBe(described);
  });
});

describe("compile", () => {
  it("keeps text before the children it is written with", () => {
    const node = compile(
      el("p", {
        text: "Read ",
        children: [el("a", { text: "this", hover: { color: "red" } }), " now"],
      }),
    );
    expect(node).toEqual({
      tag: "p",
      text: "Read ",
      children: [
        {
          tag: "a",
          text: "this",
          styleRules: [{ breakpointId: "base", state: ":hover", declarations: { color: "red" } }],
        },
        { kind: "text", text: " now" },
      ],
    });
    const h = harness();
    const { id } = h.dispatch("node.insert", { parentId: h.bodyId, node }) as { id: string };
    expect(children(h.getDoc(), id).map((n) => n.text ?? n.tag)).toEqual(["Read ", "a", " now"]);
  });

  it("turns breakpoints and states into style rules on their own node", () => {
    const node = compile(
      el("div", {
        styles: { display: "grid" },
        mobile: { display: "block" },
        children: [el("span", { text: "a" }), el("span", { text: "b", tablet: { color: "blue" } })],
      }),
    );
    expect(node.styles).toEqual({ display: "grid" });
    expect(node.styleRules).toEqual([
      { breakpointId: "mobile", state: "", declarations: { display: "block" } },
    ]);
    expect(node.children?.[0]?.styleRules).toBeUndefined();
    expect(node.children?.[1]?.styleRules).toEqual([
      { breakpointId: "tablet", state: "", declarations: { color: "blue" } },
    ]);
  });
});
