import { splitDeclarations } from "@pagestead/css";
import type { Node } from "@pagestead/schema";
import { bindingLiteral, plainValue, type RenderMode, resolveBinding } from "./expr.ts";

/**
 * Node props are HTML attributes, written the HTML way (`class`, `for`, `tabindex`,
 * a `style` string). This module turns them into (1) plain attribute strings, used
 * for <body>, and (2) React props, used for every other element. Both go through
 * the same filter, so the two paths cannot disagree about what is allowed.
 */

const ATTRIBUTE_NAME = /^[a-z_:][a-z0-9_:.-]*$/;

/** Names React gives meaning to, which page data must never be able to set. */
const RESERVED = new Set([
  "children",
  "dangerouslysetinnerhtml",
  "defaultchecked",
  "defaultvalue",
  "innerhtml",
  "key",
  "ref",
  "suppresscontenteditablewarning",
  "suppresshydrationwarning",
]);

/**
 * `value` with the keys of its plain objects in sorted order at every level; the very
 * same object when it already is, so a component is not handed a new prop object on
 * every render.
 */
function keySorted(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = value.map(keySorted);
    return items.every((item, at) => item === value[at]) ? value : items;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const order = [...keys].sort();
  let same = order.every((key, at) => key === keys[at]);
  const out: Record<string, unknown> = {};
  for (const key of order) {
    const item = keySorted(record[key]);
    if (item !== record[key]) same = false;
    // Defined, not assigned: a key named "__proto__" must stay an ordinary property.
    Object.defineProperty(out, key, {
      value: item,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return same ? value : out;
}

/**
 * Node props with bindings applied. Unresolved: shown as `{path}` on canvas, left out when published.
 *
 * Keys come out sorted. The order of a props object is not part of the document: an
 * edit appends its key, while a page file read back has them in the file's (sorted)
 * order. Attributes, a `style` object and an island's `data-props` are all printed in
 * key order, so without this one document would render two ways.
 */
export function resolveProps(
  node: Node,
  mode: RenderMode,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const props: Record<string, unknown> = { ...node.props };
  for (const [name, expression] of Object.entries(node.bindings)) {
    if (name === "text" && node.kind === "text") continue;
    // `cms:if`, `cms:html`: what the node does, not an attribute it has.
    if (name.startsWith("cms:")) continue;
    const value = plainValue(resolveBinding(expression, data));
    if (value !== undefined) props[name] = value;
    // A static prop of the same name is the fallback; without one there is nothing to show.
    // A component's property that nobody set is no gap to point at: the attribute is absent.
    else if (
      !Object.hasOwn(node.props, name) &&
      mode === "canvas" &&
      !expression.startsWith("props.")
    )
      props[name] = bindingLiteral(expression);
  }
  return keySorted(props) as Record<string, unknown>;
}

function styleText(value: object): string {
  return Object.entries(value)
    .filter(([, v]) => typeof v === "string" || typeof v === "number")
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

function attributeValue(name: string, value: unknown): string | undefined {
  const aria = name.startsWith("aria-");
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "bigint":
      return String(value);
    case "boolean":
      // HTML booleans are presence-only; ARIA states are spelled out.
      if (aria) return String(value);
      return value ? "" : undefined;
    case "object":
      if (value === null) return undefined;
      if (name === "style" && !Array.isArray(value)) return styleText(value);
      return JSON.stringify(value);
    default:
      return undefined;
  }
}

export interface ElementAttributes {
  /** Attribute name as written -> value. `class` is kept apart; a present boolean is "". */
  attrs: Record<string, string>;
  /** The static `class` attribute, if any. */
  className: string;
}

/**
 * The attributes an element may carry, from resolved props. Event-handler attributes (`on*`) are dropped
 * in every mode: on the canvas they would run page code inside the editor, and React
 * cannot emit string handlers, so allowing them only when publishing would make the
 * two outputs differ.
 */
export function elementAttributes(resolved: Record<string, unknown>): ElementAttributes {
  const attrs: Record<string, string> = {};
  let className = "";
  for (const [key, raw] of Object.entries(resolved)) {
    const lower = key.toLowerCase();
    if (!ATTRIBUTE_NAME.test(lower) || lower.startsWith("on") || RESERVED.has(lower)) continue;
    const value = attributeValue(lower, raw);
    if (value === undefined) continue;
    if (lower === "class") className = value;
    else attrs[key] = value;
  }
  return { attrs, className };
}

/** HTML attribute (lower case) -> the prop name React expects. */
const REACT_NAME: Record<string, string> = {
  "accept-charset": "acceptCharset",
  accesskey: "accessKey",
  allowfullscreen: "allowFullScreen",
  autocapitalize: "autoCapitalize",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  autoplay: "autoPlay",
  cellpadding: "cellPadding",
  cellspacing: "cellSpacing",
  charset: "charSet",
  colspan: "colSpan",
  contenteditable: "contentEditable",
  crossorigin: "crossOrigin",
  datetime: "dateTime",
  enctype: "encType",
  enterkeyhint: "enterKeyHint",
  fetchpriority: "fetchPriority",
  for: "htmlFor",
  formaction: "formAction",
  formenctype: "formEncType",
  formmethod: "formMethod",
  formnovalidate: "formNoValidate",
  formtarget: "formTarget",
  frameborder: "frameBorder",
  hreflang: "hrefLang",
  "http-equiv": "httpEquiv",
  inputmode: "inputMode",
  itemid: "itemID",
  itemprop: "itemProp",
  itemref: "itemRef",
  itemscope: "itemScope",
  itemtype: "itemType",
  marginheight: "marginHeight",
  marginwidth: "marginWidth",
  maxlength: "maxLength",
  minlength: "minLength",
  nomodule: "noModule",
  novalidate: "noValidate",
  playsinline: "playsInline",
  popovertarget: "popoverTarget",
  popovertargetaction: "popoverTargetAction",
  readonly: "readOnly",
  referrerpolicy: "referrerPolicy",
  rowspan: "rowSpan",
  spellcheck: "spellCheck",
  srcdoc: "srcDoc",
  srclang: "srcLang",
  srcset: "srcSet",
  tabindex: "tabIndex",
  usemap: "useMap",
  "xlink:href": "xlinkHref",
  "xml:lang": "xmlLang",
  "xml:space": "xmlSpace",
  "xmlns:xlink": "xmlnsXlink",
};

/** Hyphenated SVG presentation attributes, which React wants in camel case. */
const SVG_HYPHENATED = new Set([
  "alignment-baseline",
  "clip-path",
  "clip-rule",
  "color-interpolation-filters",
  "dominant-baseline",
  "fill-opacity",
  "fill-rule",
  "flood-color",
  "flood-opacity",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "marker-end",
  "marker-mid",
  "marker-start",
  "paint-order",
  "pointer-events",
  "shape-rendering",
  "stop-color",
  "stop-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-anchor",
  "text-decoration",
  "vector-effect",
  "word-spacing",
]);

/**
 * Attributes React treats as booleans. React drops these when given "", which is
 * exactly how HTML spells "present", so they are passed as `true`.
 */
const REACT_BOOLEAN = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  // React knows `hidden` only as a boolean, so `hidden="until-found"` renders as plain hidden.
  "hidden",
  "inert",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
]);
/** Boolean when empty, a keyword or file name otherwise. */
const REACT_BOOLEAN_WHEN_EMPTY = new Set(["capture", "download"]);

const camel = (text: string) => text.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** `margin-top` -> `marginTop`, `-webkit-x` -> `WebkitX`, `-ms-x` -> `msX`, `--x` unchanged. */
function styleName(property: string): string {
  if (property.startsWith("--")) return property;
  return camel(property.toLowerCase().replace(/^-ms-/, "ms-"));
}

export interface ReactAttributes {
  props: Record<string, unknown>;
  /** `!important` inline declarations: React's client drops the flag, so the caller re-applies it. */
  important: [property: string, value: string][];
}

export function reactAttributes(tag: string, attrs: Record<string, string>): ReactAttributes {
  const props: Record<string, unknown> = {};
  const important: [string, string][] = [];
  // Custom elements receive attributes untouched; React does not rename for them.
  const custom = tag.includes("-");
  for (const [key, value] of Object.entries(attrs)) {
    const lower = key.toLowerCase();
    if (lower === "style") {
      const style: Record<string, string> = {};
      for (const decl of splitDeclarations(value)) {
        // The server prints the value as given, so the flag has to stay in it there.
        style[styleName(decl.property)] = decl.important ? `${decl.value} !important` : decl.value;
        if (decl.important) important.push([decl.property, decl.value]);
      }
      props.style = style;
    } else if (custom) {
      props[key] = value;
    } else if (REACT_BOOLEAN.has(lower)) {
      const name = REACT_NAME[lower] ?? lower;
      // Form state belongs to the visitor once the page is live, so it is only the default.
      props[name === "checked" ? "defaultChecked" : name] = true;
    } else if (REACT_BOOLEAN_WHEN_EMPTY.has(lower) && value === "") {
      props[lower] = true;
    } else if (lower === "value" && (tag === "input" || tag === "textarea" || tag === "select")) {
      props.defaultValue = value;
    } else if (SVG_HYPHENATED.has(lower)) {
      props[camel(lower)] = value;
    } else {
      props[REACT_NAME[lower] ?? key] = value;
    }
  }
  return { props, important };
}

/** Re-apply `!important` inline declarations on a mounted element. */
export function applyImportant(element: Element | null, important: [string, string][]): void {
  const style = (element as HTMLElement | null)?.style;
  if (!style) return;
  for (const [property, value] of important) style.setProperty(property, value, "important");
}
