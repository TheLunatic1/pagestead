import type { JsonValue } from "@pagestead/schema";
import { generateKeyBetween } from "fractional-indexing";

export const CLASS_NAME_RE = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

/** Thrown by `parseSite` when a file cannot be read as part of a site. */
export class SourceError extends Error {
  constructor(
    /** Site-relative POSIX path. */
    readonly file: string,
    /** 1-based line in that file. */
    readonly line: number,
    readonly reason: string,
  ) {
    super(`${file}:${line}: ${reason}`);
    this.name = "SourceError";
  }
}

/** True when the string has no lone surrogates, so it survives being written as UTF-8. */
export function isWellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

/**
 * True when the string can be written as HTML text or an attribute value and read back
 * unchanged. NUL is dropped or replaced by every HTML parser; a lone surrogate is not UTF-8.
 */
export function htmlSafe(text: string): boolean {
  return !text.includes("\0") && isWellFormed(text);
}

/** True when the string can be copied into a file verbatim (line endings are always LF). */
export function fileSafe(text: string): boolean {
  return htmlSafe(text) && !text.includes("\r");
}

// A carriage return must be a character reference: parsers turn a raw one into a line feed.
export function escapeText(text: string): string {
  return text.replace(/[&<\u00a0\r]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === "\r" ? "&#13;" : "&nbsp;",
  );
}

export function escapeAttr(text: string): string {
  return text.replace(/[&"\u00a0\r]/g, (c) =>
    c === "&" ? "&amp;" : c === '"' ? "&quot;" : c === "\r" ? "&#13;" : "&nbsp;",
  );
}

/** For JSON held in a single-quoted attribute, which keeps its double quotes readable. */
export function escapeJsonAttr(text: string): string {
  return text.replace(/[&'\u00a0\r]/g, (c) =>
    c === "&" ? "&amp;" : c === "'" ? "&#39;" : c === "\r" ? "&#13;" : "&nbsp;",
  );
}

export function isMap(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Set an own property. Plain assignment would change the prototype for the key "__proto__". */
export function setKey<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function hasKey(target: object, key: string): boolean {
  return Object.hasOwn(target, key);
}

/**
 * JSON text with object keys sorted, so equal values always give equal bytes.
 * Undefined members are left out and -0 is written as 0, as JSON.stringify does.
 */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    if (record[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${stableJson(record[key])}`);
  }
  return `{${parts.join(",")}}`;
}

/** A copy with object keys sorted at every level. */
export function sortKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isMap(value)) return value;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(value).sort()) setKey(out, key, sortKeys(value[key]!));
  return out;
}

export function parseJson(text: string, file: string, line: number, what: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    throw new SourceError(file, line, `${what} is not valid JSON`);
  }
}

function hash53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ unit, 2654435761);
    h2 = Math.imul(h2 ^ unit, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * An id for something written without one. It depends only on `seed`, so reading the
 * same files twice gives the same ids; `taken` keeps it from colliding.
 */
export function derivedId(seed: string, taken: (id: string) => boolean): string {
  for (let salt = 0; ; salt++) {
    const id = hash53(salt === 0 ? seed : `${seed}#${salt}`).toString(36);
    if (!taken(id)) return id;
  }
}

/**
 * The order key a child has when the file does not state one: the key after its previous
 * sibling's. Only keys that differ from this are written, which keeps `data-o` rare.
 */
export function nextOrder(previous: string | null): string {
  if (previous === null) return "a0";
  try {
    return generateKeyBetween(previous, null);
  } catch {
    // Not a fractional-indexing key. Any longer string with this prefix sorts after it.
    return `${previous}V`;
  }
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizeNewlines(text: string): string {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return body.includes("\r") ? body.replace(/\r\n?/g, "\n") : body;
}

/**
 * The 1-based line where Git's conflict markers begin, or undefined when the text has
 * none. All three markers must be there, each alone at the start of a line and in the
 * order Git writes them: a row of equals signs by itself is ordinary text.
 */
export function conflictMarkerLine(text: string): number | undefined {
  if (!text.includes("<<<<<<<")) return undefined;
  const lines = text.split("\n");
  for (let start = 0; start < lines.length; start++) {
    if (!/^<{7}( |$)/.test(lines[start]!)) continue;
    let middle = false;
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (line === "=======") middle = true;
      else if (middle && /^>{7}( |$)/.test(line)) return start + 1;
    }
  }
  return undefined;
}
