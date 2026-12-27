import {
  DARK_MODE,
  explicitTokenOrder,
  inlineVar,
  renameVar,
  THEME_PRESET_SETTING,
  TOKEN_GROUPS_SETTING,
  TOKEN_ORDER_SETTING,
  themePresetOf,
  tokenGroups,
  usesVar,
} from "@pagestead/css";
import { getRecord, isInstanceNode } from "@pagestead/doc";
import {
  type Change,
  type Component,
  type Document,
  Id,
  type JsonValue,
  type Node,
  PAGE_CUSTOM_CSS,
  SITE_ID,
  Token,
} from "@pagestead/schema";
import { z } from "zod";
import { DEFAULT_PRESET_ID, DEFAULT_TOKEN_NAMES, presetModes, themePreset } from "./presets.ts";
import { type CommandContext, defineCommand, reject } from "./registry.ts";

/**
 * Design tokens: the CSS variables a whole site is drawn from. A token is one record
 * (`--name: value`, plus a value per mode). The order and the grouping the Theme panel
 * shows are settings of the site, because CSS does not care about either.
 */

const TokenName = Token.shape.name;
const TokenKind = Token.shape.kind;
const ModeName = z.string().regex(/^[A-Za-z0-9_-]+$/, "a mode name is letters, digits, - and _");
/** Line breaks would let a value leave its declaration in the token file. */
const TokenValue = z.string().regex(/^[^\n\r\0]*$/, "a token value is one line");

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function requireToken(doc: Document, id: string): Token {
  return getRecord(doc.tokens, id) ?? reject(`token ${id} does not exist`);
}

function tokenNamed(doc: Document, name: string): Token | undefined {
  // The first by id owns a name two tokens share, as in the token file.
  return Object.values(doc.tokens)
    .filter((token) => token.name === name)
    .sort((a, b) => compare(a.id, b.id))[0];
}

function setSetting(key: string, value: JsonValue | undefined): Change {
  return value === undefined
    ? { op: "patch", table: "site", id: SITE_ID, set: {}, unset: [`settings.${key}`] }
    : { op: "patch", table: "site", id: SITE_ID, set: { [`settings.${key}`]: value }, unset: [] };
}

/**
 * Every token in the order the Theme panel lists them: the site's own order, then the
 * order of the default set (a type scale reads small to large, not by name), then by name.
 */
export function tokenOrder(doc: Document): Token[] {
  const explicit = new Map(explicitTokenOrder(doc).map((id, index) => [id, index]));
  const rank = (token: Token): number => {
    const stated = explicit.get(token.id);
    if (stated !== undefined) return stated;
    const known = DEFAULT_TOKEN_NAMES.indexOf(token.name);
    return 1e6 + (known < 0 ? DEFAULT_TOKEN_NAMES.length : known);
  };
  return Object.values(doc.tokens).sort(
    (a, b) => rank(a) - rank(b) || compare(a.name, b.name) || compare(a.id, b.id),
  );
}

/** The group a token was filed under by hand, or null: then its kind decides. */
export function tokenGroupOf(doc: Document, id: string): string | null {
  const groups = tokenGroups(doc);
  return Object.hasOwn(groups, id) ? groups[id]! : null;
}

/** One place a token is read with `var(--name)`. */
export type TokenUse =
  | { kind: "style"; declId: string; sourceId: string; property: string }
  | { kind: "token"; tokenId: string; mode: string | null }
  | { kind: "siteCss"; part: "classes" | "tokens" }
  | { kind: "pageCss"; pageId: string }
  /** A value given to a component's property: by an instance, a variant, or as its default. */
  | { kind: "instance"; nodeId: string; prop: string }
  | { kind: "component"; componentId: string };

/** The property values of an instance that read `--name`, with `rewrite` applied. */
function instanceValues(node: Node, name: string, rewrite: (text: string) => string) {
  if (!isInstanceNode(node)) return [];
  return Object.entries(node.props).flatMap(([prop, value]) =>
    typeof value === "string" && usesVar(value, name) ? [{ prop, value: rewrite(value) }] : [],
  );
}

/** A component with every value it holds that reads `--name` rewritten, or undefined for none. */
function rewriteComponent(
  component: Component,
  name: string,
  rewrite: (text: string) => string,
): Pick<Component, "props" | "variants"> | undefined {
  let found = false;
  const change = (value: string) => {
    if (!usesVar(value, name)) return value;
    found = true;
    return rewrite(value);
  };
  const props = component.props.map((prop) =>
    prop.default === undefined ? prop : { ...prop, default: change(prop.default) },
  );
  const variants = component.variants.map((variant) => ({
    ...variant,
    props: Object.fromEntries(
      Object.entries(variant.props).map(([prop, value]) => [prop, change(value)]),
    ),
  }));
  return found ? { props, variants } : undefined;
}

/** Everywhere a token is used: styles, other tokens, custom CSS and component properties. */
export function tokenUses(doc: Document, id: string): TokenUse[] {
  const token = getRecord(doc.tokens, id);
  if (!token) return [];
  const { name } = token;
  const uses: TokenUse[] = [];
  for (const decl of Object.values(doc.styles))
    if (usesVar(decl.value, name))
      uses.push({
        kind: "style",
        declId: decl.id,
        sourceId: decl.sourceId,
        property: decl.property,
      });
  for (const other of Object.values(doc.tokens)) {
    if (other.id === id) continue;
    if (usesVar(other.value, name)) uses.push({ kind: "token", tokenId: other.id, mode: null });
    for (const [mode, value] of Object.entries(other.modes))
      if (usesVar(value, name)) uses.push({ kind: "token", tokenId: other.id, mode });
  }
  const site = getRecord(doc.site, SITE_ID);
  for (const part of ["tokens", "classes"] as const)
    if (usesVar(site?.customCss[part] ?? "", name)) uses.push({ kind: "siteCss", part });
  for (const page of Object.values(doc.pages)) {
    const css = page.meta[PAGE_CUSTOM_CSS];
    if (typeof css === "string" && usesVar(css, name))
      uses.push({ kind: "pageCss", pageId: page.id });
  }
  for (const node of Object.values(doc.nodes))
    for (const { prop } of instanceValues(node, name, String))
      uses.push({ kind: "instance", nodeId: node.id, prop });
  for (const component of Object.values(doc.components ?? {}))
    if (rewriteComponent(component, name, String))
      uses.push({ kind: "component", componentId: component.id });
  return uses;
}

/**
 * The changes that rewrite every reading of `--name` across the document with `rewrite`.
 * `skipId` is the token being renamed or removed: its own record is handled by the caller.
 */
function rewriteUses(
  doc: Document,
  skipId: string,
  name: string,
  rewrite: (text: string) => string,
): Change[] {
  const changes: Change[] = [];
  for (const decl of Object.values(doc.styles)) {
    if (!usesVar(decl.value, name)) continue;
    const value = rewrite(decl.value);
    // A declaration cannot be empty: one that was nothing but the token goes with it.
    if (value.trim() === "") changes.push({ op: "del", table: "styles", id: decl.id });
    else if (value !== decl.value)
      changes.push({ op: "patch", table: "styles", id: decl.id, set: { value }, unset: [] });
  }
  for (const other of Object.values(doc.tokens)) {
    if (other.id === skipId) continue;
    const set: Record<string, JsonValue> = {};
    if (usesVar(other.value, name)) set.value = rewrite(other.value);
    for (const [mode, value] of Object.entries(other.modes))
      if (usesVar(value, name)) set[`modes.${mode}`] = rewrite(value);
    if (Object.keys(set).length > 0)
      changes.push({ op: "patch", table: "tokens", id: other.id, set, unset: [] });
  }
  const site = getRecord(doc.site, SITE_ID);
  const siteSet: Record<string, JsonValue> = {};
  for (const part of ["tokens", "classes"] as const) {
    const css = site?.customCss[part];
    if (css !== undefined && usesVar(css, name)) siteSet[`customCss.${part}`] = rewrite(css);
  }
  if (Object.keys(siteSet).length > 0)
    changes.push({ op: "patch", table: "site", id: SITE_ID, set: siteSet, unset: [] });
  for (const page of Object.values(doc.pages)) {
    const css = page.meta[PAGE_CUSTOM_CSS];
    if (typeof css === "string" && usesVar(css, name))
      changes.push({
        op: "patch",
        table: "pages",
        id: page.id,
        set: { [`meta.${PAGE_CUSTOM_CSS}`]: rewrite(css) },
        unset: [],
      });
  }
  for (const node of Object.values(doc.nodes)) {
    const values = instanceValues(node, name, rewrite);
    if (values.length > 0)
      changes.push({
        op: "patch",
        table: "nodes",
        id: node.id,
        set: Object.fromEntries(values.map(({ prop, value }) => [`props.${prop}`, value])),
        unset: [],
      });
  }
  for (const component of Object.values(doc.components ?? {})) {
    const set = rewriteComponent(component, name, rewrite);
    if (set)
      changes.push({
        op: "patch",
        table: "components",
        id: component.id,
        set: set as unknown as Record<string, JsonValue>,
        unset: [],
      });
  }
  return changes;
}

function withoutId(list: readonly string[], id: string): string[] {
  return list.filter((entry) => entry !== id);
}

/** `ids` with `id` moved to stand before `beforeId`, or last when that is null. */
export function moveBefore(ids: readonly string[], id: string, beforeId: string | null): string[] {
  const rest = withoutId(ids, id);
  const at = beforeId === null ? -1 : rest.indexOf(beforeId);
  if (at < 0) return [...rest, id];
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

export const tokenCreate = defineCommand({
  name: "token.create",
  description:
    "Create a design token: a CSS variable (--name) with a value, and optionally a value per mode such as dark. Use it in styles as var(--name).",
  input: z.object({
    name: TokenName,
    kind: TokenKind.default("other"),
    value: TokenValue,
    /** mode name -> value, e.g. {"dark": "#000"}. */
    modes: z.record(ModeName, TokenValue).default({}),
    /** A group to file it under in the Theme panel; left out, its kind decides. */
    group: z.string().trim().min(1).max(60).optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (tokenNamed(ctx.doc, input.name)) reject(`a token named ${input.name} already exists`);
    // The name as the id keeps the token file free of notes.
    const id = ctx.derivedId(input.name);
    const token: Token = {
      id,
      kind: input.kind,
      name: input.name,
      value: input.value,
      modes: input.modes,
    };
    const changes: Change[] = [{ op: "put", table: "tokens", id, value: token }];
    if (input.group !== undefined)
      changes.push(
        setSetting(TOKEN_GROUPS_SETTING, { ...tokenGroups(ctx.doc), [id]: input.group }),
      );
    return { changes, result: { id } };
  },
});

export const tokenUpdate = defineCommand({
  name: "token.update",
  description:
    "Change a token's value, its kind, or its value in a mode (null removes the mode's value). Everything that uses the token follows.",
  input: z.object({
    id: Id,
    value: TokenValue.optional(),
    kind: TokenKind.optional(),
    modes: z.record(ModeName, TokenValue.nullable()).default({}),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const token = requireToken(ctx.doc, input.id);
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    if (input.value !== undefined && input.value !== token.value) set.value = input.value;
    if (input.kind !== undefined && input.kind !== token.kind) set.kind = input.kind;
    for (const [mode, value] of Object.entries(input.modes)) {
      if (value === null) {
        if (Object.hasOwn(token.modes, mode)) unset.push(`modes.${mode}`);
      } else if (token.modes[mode] !== value || !Object.hasOwn(token.modes, mode))
        set[`modes.${mode}`] = value;
    }
    if (Object.keys(set).length === 0 && unset.length === 0) return { changes: [] };
    return { changes: [{ op: "patch", table: "tokens", id: token.id, set, unset }] };
  },
});

export const tokenRename = defineCommand({
  name: "token.rename",
  description:
    "Rename a token and rewrite every var(--old) that reads it, in styles, other tokens, custom CSS and component properties, as one step.",
  input: z.object({ id: Id, name: TokenName }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const token = requireToken(ctx.doc, input.id);
    if (token.name === input.name) return { changes: [] };
    const other = tokenNamed(ctx.doc, input.name);
    if (other && other.id !== token.id) reject(`a token named ${input.name} already exists`);
    const changes = rewriteUses(ctx.doc, token.id, token.name, (text) =>
      renameVar(text, token.name, input.name),
    );
    const set: Record<string, JsonValue> = { name: input.name };
    // A token may read itself in a mode (`--a: var(--a)` is legal, if useless).
    for (const [mode, value] of Object.entries(token.modes))
      if (usesVar(value, token.name))
        set[`modes.${mode}`] = renameVar(value, token.name, input.name);
    changes.push({ op: "patch", table: "tokens", id: token.id, set, unset: [] });
    return { changes };
  },
});

export const tokenRemove = defineCommand({
  name: "token.remove",
  description:
    'Delete a token. If it is in use: "refuse" (the default) rejects and says where, "detach" writes the token\'s value into every place that read it.',
  input: z.object({ id: Id, inUse: z.enum(["refuse", "detach"]).default("refuse") }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const token = requireToken(ctx.doc, input.id);
    const uses = tokenUses(ctx.doc, token.id);
    if (uses.length > 0 && input.inUse === "refuse")
      reject(
        `token ${token.name} is used in ${uses.length} ${uses.length === 1 ? "place" : "places"}; pass inUse: "detach" to keep its value there`,
      );
    const changes = rewriteUses(ctx.doc, token.id, token.name, (text) =>
      inlineVar(text, token.name, token.value),
    );
    changes.push({ op: "del", table: "tokens", id: token.id });
    const order = explicitTokenOrder(ctx.doc);
    if (order.includes(token.id))
      changes.push(setSetting(TOKEN_ORDER_SETTING, withoutId(order, token.id)));
    const groups = tokenGroups(ctx.doc);
    if (Object.hasOwn(groups, token.id)) {
      const { [token.id]: _gone, ...rest } = groups;
      changes.push(
        setSetting(TOKEN_GROUPS_SETTING, Object.keys(rest).length > 0 ? rest : undefined),
      );
    }
    return { changes };
  },
});

export const tokenReorder = defineCommand({
  name: "token.reorder",
  description:
    "Move a token in the Theme panel's list: before another token, or last (beforeId null). The order is for people; CSS does not depend on it.",
  input: z.object({ id: Id, beforeId: Id.nullable().default(null) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireToken(ctx.doc, input.id);
    if (input.beforeId !== null) requireToken(ctx.doc, input.beforeId);
    if (input.beforeId === input.id) return { changes: [] };
    const current = tokenOrder(ctx.doc).map((token) => token.id);
    const next = moveBefore(current, input.id, input.beforeId);
    if (next.join("\n") === explicitTokenOrder(ctx.doc).join("\n")) return { changes: [] };
    return { changes: [setSetting(TOKEN_ORDER_SETTING, next)] };
  },
});

export const tokenGroup = defineCommand({
  name: "token.group",
  description:
    "File tokens under a named group in the Theme panel, or (group null) back under the group of their kind.",
  input: z.object({
    ids: z.array(Id).min(1),
    group: z.string().trim().min(1).max(60).nullable(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const groups = { ...tokenGroups(ctx.doc) };
    for (const id of input.ids) {
      requireToken(ctx.doc, id);
      if (input.group === null) delete groups[id];
      else groups[id] = input.group;
    }
    return {
      changes: [
        setSetting(TOKEN_GROUPS_SETTING, Object.keys(groups).length > 0 ? groups : undefined),
      ],
    };
  },
});

function presetOf(ctx: CommandContext, id: string | undefined) {
  const presetId = id ?? themePresetOf(ctx.doc) ?? DEFAULT_PRESET_ID;
  return themePreset(presetId) ?? reject(`there is no theme preset ${presetId}`);
}

export const tokenReset = defineCommand({
  name: "token.reset",
  description:
    "Put one token back to the value the site's theme preset gives it, in every mode the preset defines.",
  input: z.object({ id: Id, preset: z.string().optional() }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const token = requireToken(ctx.doc, input.id);
    const preset = presetOf(ctx, input.preset);
    const from =
      preset.tokens.find((entry) => entry.name === token.name) ??
      reject(`the ${preset.name} preset has no token named ${token.name}`);
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    if (token.value !== from.value) set.value = from.value;
    if (token.kind !== from.kind) set.kind = from.kind;
    if (from.dark === undefined) {
      if (Object.hasOwn(token.modes, DARK_MODE)) unset.push(`modes.${DARK_MODE}`);
    } else if (token.modes[DARK_MODE] !== from.dark) set[`modes.${DARK_MODE}`] = from.dark;
    if (Object.keys(set).length === 0 && unset.length === 0) return { changes: [] };
    return { changes: [{ op: "patch", table: "tokens", id: token.id, set, unset }] };
  },
});

export const themeApplyPreset = defineCommand({
  name: "theme.applyPreset",
  description:
    "Apply a theme preset: set every token it defines (colors, fonts, type scale, spacing, radius, shadows; light and dark), creating the ones the site lacks. Tokens the preset does not name are left alone. One undo step.",
  input: z.object({ preset: z.string().min(1) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const preset = themePreset(input.preset) ?? reject(`there is no theme preset ${input.preset}`);
    const changes: Change[] = [];
    for (const entry of preset.tokens) {
      const token = tokenNamed(ctx.doc, entry.name);
      if (!token) {
        const id = ctx.derivedId(entry.name);
        const value: Token = {
          id,
          kind: entry.kind,
          name: entry.name,
          value: entry.value,
          modes: presetModes(entry),
        };
        changes.push({ op: "put", table: "tokens", id, value });
        continue;
      }
      const set: Record<string, JsonValue> = {};
      const unset: string[] = [];
      if (token.value !== entry.value) set.value = entry.value;
      if (token.kind !== entry.kind) set.kind = entry.kind;
      if (entry.dark === undefined) {
        if (Object.hasOwn(token.modes, DARK_MODE)) unset.push(`modes.${DARK_MODE}`);
      } else if (token.modes[DARK_MODE] !== entry.dark) set[`modes.${DARK_MODE}`] = entry.dark;
      if (Object.keys(set).length > 0 || unset.length > 0)
        changes.push({ op: "patch", table: "tokens", id: token.id, set, unset });
    }
    if (themePresetOf(ctx.doc) !== preset.id)
      changes.push(setSetting(THEME_PRESET_SETTING, preset.id));
    return { changes, result: { preset: preset.id } };
  },
});

export const tokenCommands = [
  tokenCreate,
  tokenUpdate,
  tokenRename,
  tokenRemove,
  tokenReorder,
  tokenGroup,
  tokenReset,
  themeApplyPreset,
];
