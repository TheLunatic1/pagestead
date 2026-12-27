/**
 * A small CSS reader for the `<style>` blocks agents write in `insert_html`. It reads
 * the subset that maps onto the document model (plain rules, width media queries) and
 * names everything else, so nothing is dropped without a report.
 */

export interface Report {
  what: string;
  reason: string;
}

export interface Declaration {
  property: string;
  value: string;
  important: boolean;
}

export interface CssRule {
  selectors: string[];
  declarations: Declaration[];
  /** The `@media ...` prelude this rule sits in, if any. */
  media?: string;
}

/** Index of the first `target` character outside strings, parentheses and brackets. */
function findTopLevel(text: string, from: number, targets: string): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") i++;
    else if (ch === '"' || ch === "'") {
      const end = closeString(text, i);
      i = end;
    } else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && targets.includes(ch)) return i;
  }
  return -1;
}

function closeString(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i;
  }
  return text.length;
}

/** Index of the `}` that closes the block opened at `open`. */
function closeBlock(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") i++;
    else if (ch === '"' || ch === "'") i = closeString(text, i);
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return text.length;
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (;;) {
    const at = findTopLevel(text, from, separator);
    if (at === -1) break;
    parts.push(text.slice(from, at));
    from = at + 1;
  }
  parts.push(text.slice(from));
  return parts;
}

const short = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat;
};

/** The declarations of a rule body or a `style` attribute. */
export function parseDeclarations(text: string, skipped: Report[]): Declaration[] {
  const out: Declaration[] = [];
  let rest = text;
  // A nested rule (CSS nesting) is cut out whole so its braces do not confuse the split.
  for (let open = findTopLevel(rest, 0, "{"); open !== -1; open = findTopLevel(rest, 0, "{")) {
    const close = closeBlock(rest, open);
    const start = Math.max(rest.lastIndexOf(";", open), rest.lastIndexOf("}", open)) + 1;
    skipped.push({
      what: `${short(rest.slice(start, open))} { … }`,
      reason: "nested rules are not supported; write it as a separate top-level rule",
    });
    rest = rest.slice(0, start) + rest.slice(close + 1);
  }
  for (const piece of splitTopLevel(rest, ";")) {
    const raw = piece.trim();
    if (!raw) continue;
    const colon = raw.indexOf(":");
    const name = colon === -1 ? "" : raw.slice(0, colon).trim();
    let value = colon === -1 ? "" : raw.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important$/i, "");
    if (!/^(--[^\s:]+|-?[a-zA-Z][a-zA-Z0-9-]*)$/.test(name) || !value) {
      skipped.push({ what: short(raw), reason: "not a valid CSS declaration" });
      continue;
    }
    if (/javascript:/i.test(value.replace(/\s+/g, ""))) {
      skipped.push({ what: short(raw), reason: "javascript: URLs are not allowed" });
      continue;
    }
    out.push({ property: name.startsWith("--") ? name : name.toLowerCase(), value, important });
  }
  return out;
}

function parseRules(text: string, media: string | undefined, skipped: Report[]): CssRule[] {
  const rules: CssRule[] = [];
  let at = 0;
  while (at < text.length) {
    const stop = findTopLevel(text, at, "{;");
    if (stop === -1) {
      const tail = text.slice(at).trim();
      if (tail) skipped.push({ what: short(tail), reason: "incomplete CSS rule" });
      break;
    }
    const prelude = text.slice(at, stop).trim();
    if (text[stop] === ";") {
      if (prelude)
        skipped.push({
          what: short(prelude),
          reason: prelude.startsWith("@import")
            ? "@import is not supported; fonts and shared styles belong to the site settings"
            : "not a rule",
        });
      at = stop + 1;
      continue;
    }
    const close = closeBlock(text, stop);
    const body = text.slice(stop + 1, close);
    at = close + 1;
    if (prelude.startsWith("@")) {
      if (/^@media\b/i.test(prelude) && media === undefined)
        rules.push(...parseRules(body, prelude, skipped));
      else
        skipped.push({
          what: short(prelude),
          reason: /^@media\b/i.test(prelude)
            ? "nested @media blocks are not supported"
            : `${prelude.split(/[\s(]/)[0]} rules cannot be stored as node styles`,
        });
      continue;
    }
    const declarations = parseDeclarations(body, skipped);
    const selectors = splitTopLevel(prelude, ",")
      .map((selector) => selector.trim())
      .filter(Boolean);
    if (selectors.length > 0 && declarations.length > 0)
      rules.push({ selectors, declarations, media });
  }
  return rules;
}

export function parseCss(text: string, skipped: Report[]): CssRule[] {
  return parseRules(text.replace(/\/\*[\s\S]*?\*\//g, " "), undefined, skipped);
}

export interface MediaCondition {
  kind: "max" | "min";
  px: number;
}

const WIDTH = String.raw`([\d.]+)(px|em|rem)`;
const MEDIA = new RegExp(
  String.raw`^@media\s+(?:(?:only\s+)?(?:screen|all)\s+and\s+)?\(\s*(?:(max|min)-width\s*:\s*${WIDTH}|width\s*(<=|>=)\s*${WIDTH})\s*\)$`,
  "i",
);

/** Read `@media (max-width: N)` and its close relatives; anything richer is not mappable. */
export function parseMedia(prelude: string): MediaCondition | undefined {
  const match = MEDIA.exec(prelude.replace(/\s+/g, " ").trim());
  if (!match) return undefined;
  const kind = match[1] ? match[1].toLowerCase() : match[4] === "<=" ? "max" : "min";
  const amount = Number(match[2] ?? match[5]);
  const unit = (match[3] ?? match[6])!.toLowerCase();
  if (!Number.isFinite(amount)) return undefined;
  return { kind: kind as "max" | "min", px: unit === "px" ? amount : amount * 16 };
}

export interface Compound {
  tag?: string;
  id?: string;
  classes: string[];
  /** From `[data-n="id"]`, the form `get_page_html` writes. */
  dataN?: string;
}

export interface Selector {
  /** Left to right. `combinator` is how a part relates to the one before it. */
  parts: { compound: Compound; combinator: " " | ">" }[];
  /** Pseudo suffix of the subject, e.g. ":hover" or "::before"; "" for none. */
  state: string;
  specificity: number;
}

const COMPOUND = /^(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+|\[data-n=(?:"[\w-]+"|'[\w-]+'|[\w-]+)\])*)$/;

/** Parse a selector made of tags, classes and ids joined by descendant or child combinators. */
export function parseSelector(text: string): Selector | { error: string } {
  const pseudo = /((?:::?[a-zA-Z][a-zA-Z-]*)+)$/.exec(text);
  const state = pseudo ? pseudo[1]!.toLowerCase() : "";
  const body = (pseudo ? text.slice(0, pseudo.index) : text).trim();
  if (/[+~]/.test(body)) return { error: "sibling combinators (+, ~) are not supported" };
  if (body.includes("(")) return { error: "functional pseudo-classes are not supported" };
  if (body.includes(":"))
    return { error: "a pseudo-class is only supported at the end of the selector" };
  if (!body) return { error: "the selector names no element" };

  const parts: Selector["parts"] = [];
  let combinator: " " | ">" = " ";
  let specificity = 0;
  for (const token of body
    .replace(/\s*>\s*/g, " > ")
    .split(/\s+/)
    .filter(Boolean)) {
    if (token === ">") {
      if (parts.length === 0 || combinator === ">") return { error: "misplaced > combinator" };
      combinator = ">";
      continue;
    }
    const match = COMPOUND.exec(token);
    if (!match || (!match[1] && !match[2]))
      return {
        error: token.includes("[")
          ? "attribute selectors are not supported"
          : "only tag, .class and #id selectors are supported",
      };
    const compound: Compound = { classes: [] };
    if (match[1] && match[1] !== "*") {
      compound.tag = match[1].toLowerCase();
      specificity += 1;
    }
    for (const piece of match[2]!.match(/[.#][\w-]+|\[[^\]]+\]/g) ?? []) {
      if (piece.startsWith(".")) {
        compound.classes.push(piece.slice(1));
        specificity += 100;
      } else if (piece.startsWith("#")) {
        compound.id = piece.slice(1);
        specificity += 10000;
      } else {
        compound.dataN = piece.slice(8, -1).replace(/["']/g, "");
        specificity += 100;
      }
    }
    parts.push({ compound, combinator });
    combinator = " ";
  }
  if (parts.length === 0 || combinator === ">") return { error: "misplaced > combinator" };
  for (const piece of state.match(/::?[a-z-]+/g) ?? [])
    specificity += piece.startsWith("::") ? 1 : 100;
  return { parts, state, specificity };
}

/** What a selector is matched against: one inserted element and its chain of parents. */
export interface Matchable {
  tag: string;
  id?: string;
  classes: readonly string[];
  dataN?: string;
  parent?: Matchable;
}

function matchesCompound(el: Matchable, compound: Compound): boolean {
  if (compound.tag !== undefined && compound.tag !== el.tag.toLowerCase()) return false;
  if (compound.id !== undefined && compound.id !== el.id) return false;
  if (compound.dataN !== undefined && compound.dataN !== el.dataN) return false;
  return compound.classes.every((name) => el.classes.includes(name));
}

function matchesFrom(el: Matchable, parts: Selector["parts"], index: number): boolean {
  const part = parts[index]!;
  if (!matchesCompound(el, part.compound)) return false;
  if (index === 0) return true;
  if (part.combinator === ">")
    return el.parent !== undefined && matchesFrom(el.parent, parts, index - 1);
  for (let up = el.parent; up; up = up.parent) if (matchesFrom(up, parts, index - 1)) return true;
  return false;
}

export function matches(el: Matchable, selector: Selector): boolean {
  return matchesFrom(el, selector.parts, selector.parts.length - 1);
}
