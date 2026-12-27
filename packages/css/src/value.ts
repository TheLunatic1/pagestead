/**
 * User CSS is emitted verbatim. The only job here is containment: a value, property
 * name or state must not be able to end its own declaration or rule and inject
 * another. Anything that could is replaced by an inert, escaped form.
 */

const CLOSER: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const IDENT_CHAR = /[A-Za-z0-9_\\\u0080-\uFFFF-]/;

/** Index just past the string that opens at `start`, or -1 when it never closes. */
function skipString(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === quote) return i + 1;
    // A raw line break ends a CSS string early, leaving the rest of the value loose.
    else if (ch === "\n" || ch === "\r" || ch === "\f") return -1;
  }
  return -1;
}

/** The identifier that ends right before `end` (the name of a function about to open). */
function identBefore(text: string, end: number): string {
  let start = end;
  while (start > 0 && IDENT_CHAR.test(text[start - 1]!)) start--;
  return text.slice(start, end);
}

/**
 * Walk a declaration value the way a CSS tokenizer would. Returns false when the
 * value is not self-contained (unbalanced brackets, unterminated string or comment,
 * a stray closer, a trailing backslash). Top-level semicolons are reported through
 * `semicolons` when given, and count as unsafe otherwise.
 *
 * A top-level `{}` block is only legal in a custom property. Anywhere else the
 * browser re-reads `property: value { ... }` as a nested rule, which would let a
 * value style other elements, so it is refused unless `braces` is set.
 */
function scan(text: string, semicolons: number[] | null, braces: boolean): boolean {
  const stack: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\") {
      // An escape at the very end would swallow the `;` we print after the value.
      if (i + 1 >= text.length) return false;
      i += 2;
    } else if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      if (i < 0) return false;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return false;
      i = end + 2;
    } else if (ch === "(") {
      const name = identBefore(text, i);
      // An escaped function name could spell url( without us seeing it; refuse to guess.
      if (name.includes("\\")) return false;
      // Likewise when an escaped character sits right before the name: `\{url(` is the
      // function `\{url`, not url(), and the two are read in different ways.
      const nameStart = i - name.length;
      if (nameStart >= 2 && text[nameStart - 2] === "\\") return false;
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next]!)) next++;
      const quoted = text[next] === '"' || text[next] === "'";
      if (name.toLowerCase() === "url" && !quoted) {
        // Unquoted url(): one token that runs to the first unescaped `)`, whatever is inside.
        let end = i + 1;
        while (end < text.length && text[end] !== ")") end += text[end] === "\\" ? 2 : 1;
        if (end >= text.length) return false;
        // A bare `(`, quote or inner space makes it a "bad url" token, which parsers
        // recover from in different ways. Refuse it so no reading can disagree with ours.
        const inner = text
          .slice(i + 1, end)
          .trim()
          .replace(/\\[\s\S]/g, "");
        if (/[\s"'(]/.test(inner)) return false;
        i = end + 1;
      } else {
        stack.push(")");
        i++;
      }
    } else if (ch === "[" || ch === "{") {
      if (ch === "{" && stack.length === 0 && !braces) return false;
      stack.push(CLOSER[ch]!);
      i++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack.pop() !== ch) return false;
      i++;
    } else if (ch === ";" && stack.length === 0) {
      if (!semicolons) return false;
      semicolons.push(i);
      i++;
    } else {
      i++;
    }
  }
  return stack.length === 0;
}

/**
 * True when the value can be printed as-is inside `property: value;`.
 * `custom` is whether the property is a custom property (`--name`).
 */
export function isSafeValue(value: string, custom = false): boolean {
  return scan(value, null, custom);
}

/** Every character that could have meaning to a CSS parser becomes a hex escape. */
function neutralize(text: string): string {
  return text.replace(/[^A-Za-z0-9 _.,%#-]/gu, (ch) => `\\${ch.codePointAt(0)!.toString(16)} `);
}

/**
 * The text to print for a declaration value. Self-contained values pass through
 * untouched; anything else is escaped into a harmless token run, which the browser
 * discards as one invalid declaration instead of letting it rewrite the sheet.
 * `</style` gets a backslash (a no-op inside CSS strings and urls) so the value
 * cannot close the <style> element the sheet is inlined in.
 */
export function safeValue(value: string, custom = false): string {
  if (!isSafeValue(value, custom)) return neutralize(value);
  return value.replace(/<\/(?=style)/gi, "<\\/");
}

/** A CSS identifier for arbitrary text: `n:abc` -> `n\:abc`. */
export function escapeIdent(text: string): string {
  const leadingDashDigit = /^-[0-9]/.test(text);
  let out = "";
  let index = 0;
  for (const ch of text) {
    const plain =
      /[A-Za-z_]/.test(ch) ||
      (index > 0 && /[0-9-]/.test(ch)) ||
      (index === 0 && ch === "-" && text.length > 1 && !leadingDashDigit);
    if (plain) out += ch;
    else if (/[!-/:-@[-`{-~]/.test(ch)) out += `\\${ch}`;
    else out += `\\${ch.codePointAt(0)!.toString(16)} `;
    index += ch.length;
  }
  return out;
}

const PLAIN_PROPERTY = /^(?:--[A-Za-z0-9_-]*|-?[A-Za-z_][A-Za-z0-9_-]*)$/;

/** Property names print as-is when they are ordinary identifiers, escaped otherwise. */
export function safeProperty(property: string): string {
  return PLAIN_PROPERTY.test(property) ? property : escapeIdent(property);
}

/** The inside of a double-quoted CSS string (used for attribute selectors). */
export function escapeString(text: string): string {
  return text.replace(/[^A-Za-z0-9_ .:-]/gu, (ch) => `\\${ch.codePointAt(0)!.toString(16)} `);
}

/**
 * A state is a pseudo-class or pseudo-element suffix (`:hover`, `::before`,
 * `:nth-child(2n + 1)`, `:not(.a, .b)`). It is appended to a selector, so it may
 * only contain what cannot start a new selector or open a block.
 */
export function isValidState(state: string): boolean {
  if (state === "") return true;
  if (state[0] !== ":") return false;
  const stack: string[] = [];
  for (const ch of state) {
    if (ch === "(" || ch === "[") stack.push(CLOSER[ch]!);
    else if (ch === ")" || ch === "]") {
      if (stack.pop() !== ch) return false;
    } else if (stack.length === 0) {
      if (!/[A-Za-z0-9_:-]/.test(ch)) return false;
    } else if (!/[A-Za-z0-9_:.#\s,+>~*=^$|-]/.test(ch)) return false;
  }
  return stack.length === 0;
}

export interface InlineDeclaration {
  property: string;
  value: string;
  important: boolean;
}

/**
 * Split the text of a `style` attribute into declarations, honouring strings,
 * comments and brackets (so the `;` in a data: url does not split). Used by the
 * renderer, which has to hand React an object instead of a string.
 */
export function splitDeclarations(text: string): InlineDeclaration[] {
  const semicolons: number[] = [];
  // An unbalanced tail still yields the cuts found before it; the caller escapes the result.
  scan(text, semicolons, true);
  const out: InlineDeclaration[] = [];
  let start = 0;
  for (const end of [...semicolons, text.length]) {
    const part = text.slice(start, end);
    start = end + 1;
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const property = part.slice(0, colon).trim();
    let value = part.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important$/i, "");
    if (property && value) out.push({ property, value, important });
  }
  return out;
}
