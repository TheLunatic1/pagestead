import {
  DARK_MODE_SETTING,
  darkModeOf,
  FONT_FILE,
  FONT_WEIGHT,
  FONTS_SETTING,
  PAGE_TRANSITION_KEYS,
  PAGE_TRANSITION_SETTING,
  pageTransitionOf,
  siteFonts,
} from "@pagestead/css";
import { getRecord } from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  type Change,
  type Document,
  Id,
  type JsonValue,
  SITE_ID,
  type StyleSource,
  styleDeclId,
} from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

/**
 * The parts of the design system that are neither tokens nor classes: base element
 * styles (what a bare `h1` or `a` looks like), the site's self-hosted fonts, and how the
 * dark mode is switched on.
 */

/** A lowercase HTML or custom element name. */
const TagName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "not an element name");

/** The elements the Theme panel offers base styles for, in its order. */
export const BASE_STYLE_TAGS = [
  "body",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "a",
  "button",
  "ul",
  "ol",
  "li",
  "img",
  "blockquote",
  "code",
] as const;

/** The tag source of an element, if the site styles that element. */
export function tagSource(doc: Document, tag: string): StyleSource | undefined {
  let found: StyleSource | undefined;
  for (const source of Object.values(doc.styleSources))
    if (source.kind === "tag" && source.name === tag && (!found || source.id < found.id))
      found = source;
  return found;
}

export const baseStyleSet = defineCommand({
  name: "baseStyle.set",
  description:
    "Set the base style of a bare element (body, h1 to h6, p, a, button, ul, ol, li, img, ...): CSS declarations every such element gets, below any class or local style. A null value removes a declaration.",
  input: z.object({
    tag: TagName,
    declarations: z.record(z.string().min(1), z.string().min(1).nullable()),
    breakpointId: Id.default(BASE_BREAKPOINT),
    /** "" or a pseudo selector such as ":hover". */
    state: z.string().default(""),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (!getRecord(ctx.doc.breakpoints, input.breakpointId))
      reject(`breakpoint ${input.breakpointId} does not exist`);
    const existing = tagSource(ctx.doc, input.tag);
    const id = existing?.id ?? ctx.derivedId(`tag-${input.tag}`);
    const changes: Change[] = [];
    if (!existing)
      changes.push({
        op: "put",
        table: "styleSources",
        id,
        value: { id, kind: "tag", name: input.tag },
      });
    for (const [property, value] of Object.entries(input.declarations)) {
      const declId = styleDeclId(id, input.breakpointId, input.state, property);
      if (value === null) {
        if (getRecord(ctx.doc.styles, declId))
          changes.push({ op: "del", table: "styles", id: declId });
      } else
        changes.push({
          op: "put",
          table: "styles",
          id: declId,
          value: {
            id: declId,
            sourceId: id,
            breakpointId: input.breakpointId,
            state: input.state,
            property,
            value,
          },
        });
    }
    return { changes, result: { id } };
  },
});

export const baseStyleReset = defineCommand({
  name: "baseStyle.reset",
  description: "Remove every base style of an element, so it looks as the browser draws it.",
  input: z.object({ tag: TagName }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const changes: Change[] = [];
    for (const source of Object.values(ctx.doc.styleSources)) {
      if (source.kind !== "tag" || source.name !== input.tag) continue;
      for (const decl of Object.values(ctx.doc.styles))
        if (decl.sourceId === source.id) changes.push({ op: "del", table: "styles", id: decl.id });
      changes.push({ op: "del", table: "styleSources", id: source.id });
    }
    return { changes };
  },
});

const FontAxis = z.strictObject({
  tag: z.string().regex(/^[A-Za-z0-9 ]{4}$/),
  min: z.number().finite(),
  max: z.number().finite(),
  default: z.number().finite(),
});

const FontFace = z.strictObject({
  /** Bare file name inside `public/fonts/`. */
  file: z
    .string()
    .regex(FONT_FILE)
    .refine((file) => !file.includes(".."), "not a file name"),
  /** "400", or a range such as "100 900". */
  weight: z.string().regex(FONT_WEIGHT),
  style: z.enum(["normal", "italic"]),
  format: z.enum(["woff2", "woff", "truetype", "opentype"]),
  axes: z.array(FontAxis).max(16).optional(),
});

/** A self-hosted font family: what the Engine answers when it installs or stores one. */
export const FontInput = z.strictObject({
  family: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\n\r\0]*$/),
  fallback: z.enum(["sans-serif", "serif", "monospace", "cursive", "system-ui"]),
  source: z.enum(["catalog", "upload"]),
  catalogId: z.string().max(100).optional(),
  license: z.string().max(200).optional(),
  faces: z.array(FontFace).min(1).max(40),
});
export type FontInput = z.infer<typeof FontInput>;

function fontsChange(fonts: FontInput[]): Change {
  return fonts.length > 0
    ? {
        op: "patch",
        table: "site",
        id: SITE_ID,
        set: { [`settings.${FONTS_SETTING}`]: fonts as unknown as JsonValue },
        unset: [],
      }
    : { op: "patch", table: "site", id: SITE_ID, set: {}, unset: [`settings.${FONTS_SETTING}`] };
}

export const fontAdd = defineCommand({
  name: "font.add",
  description:
    "Register a self-hosted font family whose files are in the site's public/fonts folder, so pages can use it by name. Replaces a family of the same name. The files themselves are put there by the Engine (/_api/fonts).",
  input: z.object({ font: FontInput }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (!getRecord(ctx.doc.site, SITE_ID)) reject("the site record is missing");
    const key = input.font.family.toLowerCase();
    const others = siteFonts(ctx.doc).filter((font) => font.family.toLowerCase() !== key);
    return {
      changes: [fontsChange([...others, input.font])],
      result: { family: input.font.family },
    };
  },
});

export const fontRemove = defineCommand({
  name: "font.remove",
  description:
    "Stop declaring a self-hosted font family. Text set in it falls back to the next font in its list. The files stay in public/fonts.",
  input: z.object({ family: z.string().min(1) }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const key = input.family.toLowerCase();
    const fonts = siteFonts(ctx.doc);
    const rest = fonts.filter((font) => font.family.toLowerCase() !== key);
    if (rest.length === fonts.length) reject(`there is no font family ${input.family}`);
    return { changes: [fontsChange(rest)] };
  },
});

export const themeSetDarkMode = defineCommand({
  name: "theme.setDarkMode",
  description:
    'Decide when the dark values of the tokens apply: "auto" follows the visitor\'s system setting unless the page sets data-theme itself, "manual" only when the page sets data-theme="dark".',
  input: z.object({ mode: z.enum(["auto", "manual"]) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (!getRecord(ctx.doc.site, SITE_ID)) reject("the site record is missing");
    if (darkModeOf(ctx.doc) === input.mode) return { changes: [] };
    const path = `settings.${DARK_MODE_SETTING}`;
    const change: Change =
      input.mode === "auto"
        ? { op: "patch", table: "site", id: SITE_ID, set: {}, unset: [path] }
        : { op: "patch", table: "site", id: SITE_ID, set: { [path]: "manual" }, unset: [] };
    return { changes: [change] };
  },
});

export const themeSetPageTransition = defineCommand({
  name: "theme.setPageTransition",
  description:
    'How one page of the site gives way to the next: "none", "fade", "slide" or "rise". Not for visitors who asked for less motion.',
  input: z.object({ transition: z.enum(PAGE_TRANSITION_KEYS) }),
  permission: "design.write",
  destructive: false,
  run(ctx, { transition }) {
    if (!getRecord(ctx.doc.site, SITE_ID)) reject("the site record is missing");
    if (pageTransitionOf(ctx.doc) === transition) return { changes: [] };
    const path = `settings.${PAGE_TRANSITION_SETTING}`;
    const change: Change = {
      op: "patch",
      table: "site",
      id: SITE_ID,
      set: transition === "none" ? {} : { [path]: transition },
      unset: transition === "none" ? [path] : [],
    };
    return { changes: [change] };
  },
});

export const themeCommands = [
  baseStyleSet,
  baseStyleReset,
  fontAdd,
  fontRemove,
  themeSetDarkMode,
  themeSetPageTransition,
];
