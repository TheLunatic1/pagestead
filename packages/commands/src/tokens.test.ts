import { classOrder, compileCss, siteFonts, tokenGroups } from "@pagestead/css";
import { apply, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOKENS } from "../../library/src/tokens.ts";
import { parseSite, serializeSite } from "../../source/src/index.ts";
import {
  BASE_STYLE_TAGS,
  CommandError,
  classUsage,
  createRegistry,
  DEFAULT_PRESET_ID,
  DEFAULT_TOKEN_NAMES,
  THEME_PRESETS,
  tagSource,
  themePreset,
  tokenOrder,
  tokenUses,
} from "./index.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;

function run(doc: Document, name: string, input: unknown) {
  const out = registry.execute(name, input, { doc, ...opts });
  expect(validate(out.doc)).toEqual([]);
  // Every command undoes exactly.
  expect(apply(out.doc, out.inverse)).toEqual(doc);
  return out;
}

function idOf(result: unknown): string {
  return (result as { id: string }).id;
}

function site(): { doc: Document; root: string } {
  const doc = run(emptyDocument(), "page.create", { path: "/" }).doc;
  return { doc, root: Object.values(doc.pages)[0]!.rootNodeId };
}

describe("token commands", () => {
  it("creates a token whose id is its name, and refuses a second of that name", () => {
    const { doc } = site();
    const made = run(doc, "token.create", {
      name: "brand",
      kind: "color",
      value: "#f00",
      modes: { dark: "#900" },
      group: "Brand",
    });
    expect(made.result).toEqual({ id: "brand" });
    expect(made.doc.tokens.brand).toEqual({
      id: "brand",
      kind: "color",
      name: "brand",
      value: "#f00",
      modes: { dark: "#900" },
    });
    expect(tokenGroups(made.doc)).toEqual({ brand: "Brand" });
    expect(() => run(made.doc, "token.create", { name: "brand", value: "1" })).toThrow(
      /already exists/,
    );
    expect(() => run(doc, "token.create", { name: "a", value: "x\n}" })).toThrow(CommandError);
  });

  it("updates a value, a kind and single modes without touching the others", () => {
    let { doc } = site();
    doc = run(doc, "token.create", {
      name: "ink",
      value: "#111",
      modes: { dark: "#eee", hc: "#000" },
    }).doc;
    const out = run(doc, "token.update", {
      id: "ink",
      value: "#222",
      kind: "color",
      modes: { dark: null, sepia: "#321" },
    });
    expect(out.doc.tokens.ink).toMatchObject({
      value: "#222",
      kind: "color",
      modes: { hc: "#000", sepia: "#321" },
    });
    expect(out.transaction.changes).toHaveLength(1);
    expect(run(out.doc, "token.update", { id: "ink", value: "#222" }).transaction.changes).toEqual(
      [],
    );
  });

  it("renames a token and every var() that reads it, as one transaction", () => {
    let { doc, root } = site();
    doc = run(doc, "token.create", { name: "brand", value: "#f00" }).doc;
    doc = run(doc, "token.create", {
      name: "brand-soft",
      value: "color-mix(in srgb, var(--brand) 20%, white)",
      modes: { dark: "var(--brand)" },
    }).doc;
    doc = run(doc, "style.set", {
      sourceId: root,
      declarations: {
        color: "var(--brand)",
        background: "var(--brand-soft)",
        content: '"var(--brand)"',
      },
    }).doc;
    doc = run(doc, "site.update", {
      customCss: { classes: ".x { color: var(--brand, red) }" },
    }).doc;
    const pageId = Object.keys(doc.pages)[0]!;
    doc = run(doc, "page.update", {
      id: pageId,
      meta: { "cms:css": "p{color:var( --brand )}" },
    }).doc;
    expect(
      tokenUses(doc, "brand")
        .map((use) => use.kind)
        .sort(),
    ).toEqual(["pageCss", "siteCss", "style", "token", "token"]);
    const out = run(doc, "token.rename", { id: "brand", name: "primary" });
    const css = compileCss(out.doc, { mode: "canvas" });
    expect(css).toContain("--primary: #f00;");
    expect(css).toContain("--brand-soft: color-mix(in srgb, var(--primary) 20%, white);");
    expect(css).toContain("color: var(--primary);");
    expect(css).toContain("background: var(--brand-soft);");
    expect(css).toContain('content: "var(--brand)";');
    expect(css).toContain(".x { color: var(--primary, red) }");
    expect(css).toContain("p{color:var( --primary )}");
    expect(out.doc.tokens["brand-soft"]!.modes.dark).toBe("var(--primary)");
    expect(() => run(out.doc, "token.rename", { id: "brand", name: "brand-soft" })).toThrow(
      /already exists/,
    );
  });

  it("refuses to remove a token in use, or detaches it by writing its value in", () => {
    let { doc, root } = site();
    doc = run(doc, "token.create", {
      name: "gap",
      kind: "spacing",
      value: "8px",
      group: "Mine",
    }).doc;
    doc = run(doc, "token.create", { name: "gap-2", value: "calc(var(--gap) * 2)" }).doc;
    doc = run(doc, "token.reorder", { id: "gap-2", beforeId: "gap" }).doc;
    doc = run(doc, "style.set", {
      sourceId: root,
      declarations: { padding: "var(--gap) var(--gap, 4px)" },
    }).doc;
    expect(() => run(doc, "token.remove", { id: "gap" })).toThrow(/used in 2 places/);
    const out = run(doc, "token.remove", { id: "gap", inUse: "detach" });
    expect(out.doc.tokens.gap).toBeUndefined();
    expect(out.doc.tokens["gap-2"]!.value).toBe("calc(8px * 2)");
    expect(Object.values(out.doc.styles)[0]!.value).toBe("8px 8px");
    expect(out.doc.site.site!.settings).toEqual({ tokenOrder: ["gap-2"] });
    // Unused: no question asked.
    expect(run(out.doc, "token.remove", { id: "gap-2" }).doc.tokens).toEqual({});
  });

  it("orders tokens for the panel and files them in groups", () => {
    let { doc } = site();
    for (const name of ["c", "a", "b"]) doc = run(doc, "token.create", { name, value: "1" }).doc;
    expect(tokenOrder(doc).map((t) => t.name)).toEqual(["a", "b", "c"]);
    doc = run(doc, "token.reorder", { id: "c", beforeId: "a" }).doc;
    expect(tokenOrder(doc).map((t) => t.name)).toEqual(["c", "a", "b"]);
    doc = run(doc, "token.reorder", { id: "c" }).doc;
    expect(tokenOrder(doc).map((t) => t.name)).toEqual(["a", "b", "c"]);
    doc = run(doc, "token.group", { ids: ["a", "b"], group: "Brand" }).doc;
    expect(tokenGroups(doc)).toEqual({ a: "Brand", b: "Brand" });
    doc = run(doc, "token.group", { ids: ["a", "b"], group: null }).doc;
    expect(doc.site.site!.settings.tokenGroups).toBeUndefined();
    // The order is for people: the sheet does not move.
    expect(compileCss(doc, { mode: "publish" })).toContain("--a: 1;\n  --b: 1;\n  --c: 1;");
  });
});

describe("theme presets", () => {
  it("has six to eight originals plus the default, all with the same names and both modes", () => {
    expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(7);
    expect(new Set(THEME_PRESETS.map((p) => p.id)).size).toBe(THEME_PRESETS.length);
    for (const preset of THEME_PRESETS) {
      expect(preset.tokens.map((t) => t.name)).toEqual(DEFAULT_TOKEN_NAMES);
      for (const token of preset.tokens)
        if (token.kind === "color") expect(token.dark, `${preset.id} ${token.name}`).toBeTruthy();
    }
    const looks = new Set(THEME_PRESETS.map((p) => JSON.stringify(p.tokens)));
    expect(looks.size).toBe(THEME_PRESETS.length);
  });

  it("covers the roles a theme needs", () => {
    for (const name of [
      "color-bg",
      "color-surface",
      "color-text",
      "color-muted",
      "color-border",
      "color-primary",
      "color-on-primary",
      "color-accent",
      "color-success",
      "color-warning",
      "color-danger",
      "font-body",
      "font-heading",
      "text-base",
      "space-4",
      "radius",
      "shadow-md",
    ])
      expect(DEFAULT_TOKEN_NAMES).toContain(name);
  });

  it("gives every token the built-in library reads, at the value the library falls back to", () => {
    const tokens = new Map(themePreset(DEFAULT_PRESET_ID)!.tokens.map((t) => [t.name, t.value]));
    // A fallback that reads another token carries that one's fallback too; a theme has the token.
    const inTheme = (value: string) =>
      value.replace(/var\((--[a-z-]+), #[0-9a-f]{6}\)/g, "var($1)");
    for (const [name, value] of Object.entries(TOKENS))
      expect(tokens.get(name), name).toBe(inTheme(value));
  });

  it("applies a preset as one undoable transaction, keeps other tokens, and resets one token", () => {
    let { doc } = site();
    doc = run(doc, "token.create", { name: "mine", value: "1" }).doc;
    doc = run(doc, "token.create", {
      name: "color-bg",
      kind: "other",
      value: "pink",
      modes: { hc: "#fff" },
    }).doc;
    const applied = run(doc, "theme.applyPreset", { preset: "fjord" });
    expect(applied.transaction.command).toBe("theme.applyPreset");
    expect(Object.keys(applied.doc.tokens)).toHaveLength(DEFAULT_TOKEN_NAMES.length + 1);
    expect(applied.doc.tokens["color-bg"]).toEqual({
      id: "color-bg",
      kind: "color",
      name: "color-bg",
      value: "#f7fafc",
      modes: { hc: "#fff", dark: "#0b1420" },
    });
    expect(applied.doc.tokens.mine!.value).toBe("1");
    expect(applied.doc.site.site!.settings.themePreset).toBe("fjord");
    // Applying it again changes nothing.
    expect(run(applied.doc, "theme.applyPreset", { preset: "fjord" }).transaction.changes).toEqual(
      [],
    );
    expect(() => run(doc, "theme.applyPreset", { preset: "nope" })).toThrow(/no theme preset/);

    const edited = run(applied.doc, "token.update", {
      id: "color-accent",
      value: "red",
      modes: { dark: "blue" },
    }).doc;
    const reset = run(edited, "token.reset", { id: "color-accent" }).doc;
    expect(reset.tokens["color-accent"]).toEqual(applied.doc.tokens["color-accent"]);
    expect(() => run(reset, "token.reset", { id: "mine" })).toThrow(/no token named mine/);
    // A font is the same in the dark: switching presets drops a dark value the new one lacks.
    const signal = run(reset, "theme.applyPreset", { preset: "signal" }).doc;
    expect(signal.tokens["radius-pill"]!.value).toBe("0px");
  });

  it("round-trips every preset through the site files", () => {
    for (const preset of THEME_PRESETS) {
      const doc = run(site().doc, "theme.applyPreset", { preset: preset.id }).doc;
      const files = serializeSite(doc);
      expect(parseSite(files)).toEqual(doc);
      expect(files["styles/tokens.css"]).toContain("--color-bg: ");
      expect(files["styles/tokens.css"]).not.toContain("cms:token {");
    }
  });
});

describe("class management", () => {
  function withClasses() {
    let { doc, root } = site();
    const ids: Record<string, string> = {};
    for (const name of ["card", "btn", "alert"]) {
      const out = run(doc, "class.create", { name, declarations: { color: "red" } });
      doc = out.doc;
      ids[name] = idOf(out.result);
    }
    return { doc, root, ids };
  }
  const names = (doc: Document) => classOrder(doc).map((id) => doc.styleSources[id]!.name);

  it("duplicates a class with its styles, right after the original", () => {
    let { doc, ids } = withClasses();
    doc = run(doc, "style.set", {
      sourceId: ids.btn,
      breakpointId: "mobile",
      state: ":hover",
      declarations: { color: "blue" },
    }).doc;
    const copy = run(doc, "class.duplicate", { id: ids.btn });
    expect(copy.result).toMatchObject({ name: "btn-copy" });
    const copyId = idOf(copy.result);
    expect(
      Object.values(copy.doc.styles)
        .filter((d) => d.sourceId === copyId)
        .map((d) => d.id)
        .sort(),
    ).toEqual([`${copyId}|base||color`, `${copyId}|mobile|:hover|color`]);
    expect(names(copy.doc)).toEqual(["alert", "btn", "btn-copy", "card"]);
    expect(run(copy.doc, "class.duplicate", { id: ids.btn }).result).toMatchObject({
      name: "btn-copy-2",
    });
    expect(() => run(copy.doc, "class.duplicate", { id: ids.btn, name: "card" })).toThrow(
      /already exists/,
    );
  });

  it("reorders the cascade, and an element's own order still wins between its two classes", () => {
    let { doc, root, ids } = withClasses();
    expect(names(doc)).toEqual(["alert", "btn", "card"]);
    doc = run(doc, "class.reorder", { id: ids.card, beforeId: ids.alert }).doc;
    expect(names(doc)).toEqual(["card", "alert", "btn"]);
    expect(compileCss(doc, { mode: "publish" }).indexOf(".card")).toBeLessThan(
      compileCss(doc, { mode: "publish" }).indexOf(".alert"),
    );
    doc = run(doc, "class.reorder", { id: ids.card }).doc;
    expect(names(doc)).toEqual(["alert", "btn", "card"]);
    doc = run(doc, "node.setClasses", { id: root, classes: [ids.card, ids.alert] }).doc;
    expect(names(doc)).toEqual(["btn", "card", "alert"]);
    doc = run(doc, "class.reorder", { id: ids.alert, beforeId: ids.card }).doc;
    expect(names(doc)).toEqual(["btn", "card", "alert"]);
  });

  it("removes a class by detaching it, or refuses while it is in use", () => {
    let { doc, root, ids } = withClasses();
    doc = run(doc, "class.reorder", { id: ids.card, beforeId: ids.alert }).doc;
    doc = run(doc, "node.setClasses", { id: root, classes: [ids.card] }).doc;
    expect(classUsage(doc).get(ids.card!)).toEqual([root]);
    expect(() => run(doc, "class.remove", { id: ids.card, inUse: "refuse" })).toThrow(
      /used by 1 element/,
    );
    const out = run(doc, "class.remove", { id: ids.card });
    expect(out.doc.nodes[root]!.classes).toEqual([]);
    expect(out.doc.site.site!.settings.classOrder).toEqual([ids.alert, ids.btn]);
    expect(
      run(doc, "class.remove", { id: ids.btn, inUse: "refuse" }).doc.styleSources[ids.btn!],
    ).toBeUndefined();
  });
});

describe("base element styles", () => {
  it("styles a bare element through a tag source, below every class", () => {
    let { doc, root } = site();
    const set = run(doc, "baseStyle.set", {
      tag: "h1",
      declarations: { "font-size": "3rem", color: "var(--x)" },
    });
    expect(set.result).toEqual({ id: "tag-h1" });
    doc = run(set.doc, "baseStyle.set", {
      tag: "h1",
      declarations: { "font-size": "2rem", color: null },
      breakpointId: "mobile",
    }).doc;
    doc = run(doc, "baseStyle.set", {
      tag: "a",
      state: ":hover",
      declarations: { color: "red" },
    }).doc;
    expect(tagSource(doc, "h1")).toEqual({ id: "tag-h1", kind: "tag", name: "h1" });
    const css = compileCss(doc, { mode: "publish" });
    expect(css).toContain(
      "a:hover {\n  color: red;\n}\nh1 {\n  color: var(--x);\n  font-size: 3rem;\n}",
    );
    // It is not a class: nothing can list it, rename it or delete it as one.
    expect(() => run(doc, "node.setClasses", { id: root, classes: ["tag-h1"] })).toThrow(
      /does not exist/,
    );
    expect(() => run(doc, "class.rename", { id: "tag-h1", name: "x" })).toThrow(/does not exist/);
    expect(() => run(doc, "class.remove", { id: "tag-h1" })).toThrow(/does not exist/);
    // A class may share the element's name.
    doc = run(doc, "class.create", { name: "h1" }).doc;
    expect(parseSite(serializeSite(doc))).toEqual(doc);
    expect(serializeSite(doc)["styles/classes.css"]).toContain(
      "h1 {\n  color: var(--x);\n  font-size: 3rem;\n}",
    );
    const reset = run(doc, "baseStyle.reset", { tag: "h1" }).doc;
    expect(tagSource(reset, "h1")).toBeUndefined();
    expect(Object.values(reset.styles).map((d) => d.sourceId)).toEqual(["tag-a"]);
    expect(() => run(doc, "baseStyle.set", { tag: "H1 > p", declarations: {} })).toThrow(
      CommandError,
    );
    expect(BASE_STYLE_TAGS).toContain("body");
  });
});

describe("fonts and dark mode", () => {
  const inter = {
    family: "Inter",
    fallback: "sans-serif",
    source: "catalog",
    catalogId: "inter",
    license: "OFL-1.1",
    faces: [
      {
        file: "inter-latin-wght-normal.woff2",
        weight: "100 900",
        style: "normal",
        format: "woff2",
        axes: [{ tag: "wght", min: 100, max: 900, default: 400 }],
      },
    ],
  };

  it("registers a font family, replaces it by name, and removes it", () => {
    let { doc } = site();
    doc = run(doc, "font.add", { font: inter }).doc;
    doc = run(doc, "font.add", { font: { ...inter, family: "inter", license: "x" } }).doc;
    expect(siteFonts(doc)).toHaveLength(1);
    expect(siteFonts(doc)[0]!.license).toBe("x");
    expect(compileCss(doc, { mode: "publish" })).toContain(
      'src: url("/fonts/inter-latin-wght-normal.woff2") format("woff2");',
    );
    expect(parseSite(serializeSite(doc))).toEqual(doc);
    expect(() =>
      run(doc, "font.add", {
        font: { ...inter, faces: [{ ...inter.faces[0], file: "../x.woff2" }] },
      }),
    ).toThrow(CommandError);
    doc = run(doc, "font.remove", { family: "INTER" }).doc;
    expect(doc.site.site!.settings).toEqual({});
    expect(() => run(doc, "font.remove", { family: "Inter" })).toThrow(/no font family/);
  });

  it("switches the dark mode between following the system and manual", () => {
    let { doc } = site();
    doc = run(doc, "token.create", { name: "bg", value: "#fff", modes: { dark: "#000" } }).doc;
    expect(compileCss(doc, { mode: "publish" })).toContain("prefers-color-scheme");
    doc = run(doc, "theme.setDarkMode", { mode: "manual" }).doc;
    expect(compileCss(doc, { mode: "publish" })).not.toContain("prefers-color-scheme");
    doc = run(doc, "theme.setDarkMode", { mode: "auto" }).doc;
    expect(doc.site.site!.settings).toEqual({});
  });
});

describe("properties", () => {
  const name = fc.constantFrom("a", "b", "ab", "a-b", "brand", "x1");
  const value = fc.oneof(
    fc.constantFrom(
      "#fff",
      "8px",
      "var(--a)",
      "calc(var(--b) + var(--ab, 2px))",
      '"var(--a)"',
      "var(--a-b) var(--a)",
    ),
    name.map((n) => `var(--${n})`),
  );
  const step = fc.oneof(
    fc.record({
      op: fc.constant("create"),
      name,
      value,
      dark: fc.option(value, { nil: undefined }),
    }),
    fc.record({ op: fc.constant("update"), at: fc.nat(8), value }),
    fc.record({ op: fc.constant("rename"), at: fc.nat(8), name }),
    fc.record({ op: fc.constant("remove"), at: fc.nat(8), detach: fc.boolean() }),
    fc.record({ op: fc.constant("reorder"), at: fc.nat(8), before: fc.nat(8) }),
    fc.record({
      op: fc.constant("group"),
      at: fc.nat(8),
      group: fc.option(fc.constantFrom("G", "H"), { nil: null }),
    }),
    fc.record({ op: fc.constant("style"), value }),
    fc.record({ op: fc.constant("preset"), at: fc.nat(8) }),
    fc.record({ op: fc.constant("base"), tag: fc.constantFrom("h1", "a", "body"), value }),
  );

  it("any run of design commands keeps the document valid, undoable and round-trippable", async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        let { doc, root } = site();
        const ids = () => Object.keys(doc.tokens);
        const pick = (n: number) => ids()[n % Math.max(1, ids().length)] ?? "none";
        for (const s of steps) {
          let call: [string, unknown];
          if (s.op === "create")
            call = [
              "token.create",
              { name: s.name, value: s.value, modes: s.dark === undefined ? {} : { dark: s.dark } },
            ];
          else if (s.op === "update") call = ["token.update", { id: pick(s.at), value: s.value }];
          else if (s.op === "rename") call = ["token.rename", { id: pick(s.at), name: s.name }];
          else if (s.op === "remove")
            call = ["token.remove", { id: pick(s.at), inUse: s.detach ? "detach" : "refuse" }];
          else if (s.op === "reorder")
            call = ["token.reorder", { id: pick(s.at), beforeId: pick(s.before) }];
          else if (s.op === "group") call = ["token.group", { ids: [pick(s.at)], group: s.group }];
          else if (s.op === "style")
            call = ["style.set", { sourceId: root, declarations: { color: s.value } }];
          else if (s.op === "preset")
            call = [
              "theme.applyPreset",
              { preset: THEME_PRESETS[s.at % THEME_PRESETS.length]!.id },
            ];
          else call = ["baseStyle.set", { tag: s.tag, declarations: { color: s.value } }];
          try {
            doc = run(doc, call[0], call[1]).doc;
          } catch (error) {
            if (!(error instanceof CommandError)) throw error;
          }
          // No two tokens ever share a name, so `var(--name)` always means one thing.
          const seen = Object.values(doc.tokens).map((t) => t.name);
          expect(new Set(seen).size).toBe(seen.length);
        }
        expect(parseSite(serializeSite(doc))).toEqual(doc);
        const files = serializeSite(doc);
        expect(serializeSite(parseSite(files))).toEqual(files);
      }),
      { numRuns: 150 },
    );
  });

  it("a rename leaves the sheet the same up to the name, and renaming back restores the document", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(name, value), { minLength: 1, maxLength: 5 }),
        value,
        (tokens, used) => {
          let { doc, root } = site();
          for (const [n, v] of tokens)
            try {
              doc = run(doc, "token.create", { name: n, value: v }).doc;
            } catch (error) {
              if (!(error instanceof CommandError)) throw error;
            }
          doc = run(doc, "style.set", { sourceId: root, declarations: { color: used } }).doc;
          const token = Object.values(doc.tokens)[0]!;
          const renamed = run(doc, "token.rename", { id: token.id, name: "zz-new" }).doc;
          expect(tokenUses(renamed, token.id).length).toBe(tokenUses(doc, token.id).length);
          const back = run(renamed, "token.rename", { id: token.id, name: token.name }).doc;
          expect(back).toEqual(doc);
        },
      ),
      { numRuns: 150 },
    );
  });
});
