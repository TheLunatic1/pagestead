import { isSafeValue } from "@pagestead/css";

/**
 * The raw CSS view: the declarations of one style target as text, and text back to
 * declarations. Text is only ever applied when every line of it is a valid declaration.
 */

export interface CssProblem {
  /** 1-based line of the text the problem starts on. */
  line: number;
  /** The offending piece, shortened. */
  text: string;
  reason: "syntax" | "property" | "value";
}

export interface ParsedCss {
  declarations: Record<string, string>;
  problems: CssProblem[];
}

/** Whether the browser accepts `property: value`. Injected, so the rules can be tested without one. */
export type Supports = (property: string, value: string) => boolean;

const PROPERTY = /^(?:--[A-Za-z0-9_-]+|-?[a-z][a-z0-9-]*)$/;

export function declarationsToText(
  declarations: readonly { property: string; value: string }[],
): string {
  return declarations.map((d) => `${d.property}: ${d.value};`).join("\n");
}

/** Why a declaration cannot be stored, or null when it can. */
export function declarationProblem(
  property: string,
  value: string,
  supports: Supports,
): CssProblem["reason"] | null {
  if (!PROPERTY.test(property)) return "property";
  const custom = property.startsWith("--");
  if (value === "" || !isSafeValue(value, custom)) return "value";
  if (custom) return null;
  // `!important` is part of the stored value but not of what CSS.supports() takes.
  const bare = value.replace(/\s*!\s*important$/i, "");
  return bare !== "" && supports(property, bare) ? null : "value";
}

/**
 * Cut text at its top-level semicolons. A cut is top-level when what precedes it is a
 * self-contained value (every string, comment and bracket closed), which is the
 * question `isSafeValue` answers; so `;` inside a data: url or a string never splits.
 */
function statements(text: string): { text: string; start: number; closed: boolean }[] {
  const out: { text: string; start: number; closed: boolean }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = -1;
    for (let i = text.indexOf(";", start); i >= 0; i = text.indexOf(";", i + 1)) {
      if (isSafeValue(text.slice(start, i), true)) {
        end = i;
        break;
      }
    }
    const stop = end < 0 ? text.length : end;
    const chunk = text.slice(start, stop);
    out.push({ text: chunk, start, closed: end >= 0 || isSafeValue(chunk, true) });
    start = stop + 1;
  }
  return out;
}

export function parseCssText(text: string, supports: Supports): ParsedCss {
  const declarations: Record<string, string> = {};
  const problems: CssProblem[] = [];
  for (const statement of statements(text)) {
    const body = statement.text.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
      comment.replace(/[^\n]/g, " "),
    );
    if (body.trim() === "") continue;
    const offset = statement.start + body.length - body.trimStart().length;
    const line = text.slice(0, offset).split("\n").length;
    const shown = body.trim().replace(/\s+/g, " ").slice(0, 60);
    const colon = body.indexOf(":");
    if (!statement.closed || colon < 0) {
      problems.push({ line, text: shown, reason: "syntax" });
      continue;
    }
    const property = body.slice(0, colon).trim().toLowerCase();
    const name = property.startsWith("--") ? body.slice(0, colon).trim() : property;
    const value = body.slice(colon + 1).trim();
    const reason = declarationProblem(name, value, supports);
    if (reason) problems.push({ line, text: shown, reason });
    // The same property twice: the later one wins, as it does in a stylesheet.
    else declarations[name] = value;
  }
  return { declarations, problems };
}

/**
 * What to send to turn `current` into `next`: changed and new values, and "" for every
 * property that is gone. Empty when the two are the same.
 */
export function diffDeclarations(
  current: Readonly<Record<string, string>>,
  next: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [property, value] of Object.entries(next))
    if (current[property] !== value) out[property] = value;
  for (const property of Object.keys(current))
    if (!Object.hasOwn(next, property)) out[property] = "";
  return out;
}
