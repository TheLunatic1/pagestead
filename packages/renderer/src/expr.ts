import { RichHtml } from "@pagestead/doc";

/**
 * Binding expressions. Deliberately tiny: a dotted path into the data object and
 * nothing else, read with own-property lookups. No evaluation of any kind, so a
 * binding can never run code or reach a prototype.
 */

const PATH = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*$/;
const TEMPLATE = /\{\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)*)\s*\}/g;
const BLOCKED = new Set(["__proto__", "prototype", "constructor"]);

export type RenderMode = "canvas" | "publish";

/** The value at a dotted path, or undefined when any step is missing. */
export function resolvePath(path: string, data: Record<string, unknown> | undefined): unknown {
  if (!PATH.test(path)) return undefined;
  let current: unknown = data;
  for (const key of path.split(".")) {
    if (BLOCKED.has(key) || current === null || typeof current !== "object") return undefined;
    if (!Object.hasOwn(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current ?? undefined;
}

function isPrintable(value: unknown): value is string | number | boolean | bigint {
  return ["string", "number", "boolean", "bigint"].includes(typeof value);
}

/** Rich text where only words fit: in a sentence, an attribute, a page title. */
export function plainValue(value: unknown): unknown {
  return value instanceof RichHtml ? value.text : value;
}

/**
 * Whether a `cms:if` binding hides its node. A component's switch hides when it is off;
 * a field of an entry also when the entry has nothing in it.
 */
export function isHidden(expression: string, data: Record<string, unknown> | undefined): boolean {
  const value = resolveBinding(expression, data);
  if (value === false) return true;
  return (
    value === undefined && data?.entry !== undefined && /^entry\./.test(bindingPath(expression))
  );
}

/**
 * Replace each `{path}` in text. An unresolved one stays as written in canvas mode,
 * so the author sees the binding, and becomes nothing in publish mode. Braces that
 * do not hold a path are ordinary text, and so is a single word nothing is known by:
 * every field has a dot in it (`entry.title`), and code on a page has `{title}`.
 */
export function interpolate(
  text: string,
  data: Record<string, unknown> | undefined,
  mode: RenderMode,
): string {
  return text.replace(TEMPLATE, (literal, path: string) => {
    const value = plainValue(resolvePath(path, data));
    if (isPrintable(value)) return String(value);
    return mode === "canvas" || !path.includes(".") ? literal : "";
  });
}

/** A binding is a path, with or without braces: `site.tagline` or `{site.tagline}`. */
export function bindingPath(expression: string): string {
  const trimmed = expression.trim();
  return trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1).trim() : trimmed;
}

/** The value a binding resolves to, or undefined. */
export function resolveBinding(
  expression: string,
  data: Record<string, unknown> | undefined,
): unknown {
  return resolvePath(bindingPath(expression), data);
}

/** How an unresolved binding is shown on the canvas. */
export function bindingLiteral(expression: string): string {
  return `{${bindingPath(expression)}}`;
}
