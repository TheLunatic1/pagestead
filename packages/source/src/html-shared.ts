import { type NodeKind, PAGE_CUSTOM_CSS } from "@pagestead/schema";

/**
 * Element names that stand for a node kind when the node has no tag of its own, or a tag
 * that cannot be written as a real element. Custom elements have no special parsing rules,
 * so a tree made only of these reads back exactly as written.
 */
export const KIND_WRAPPER: Record<NodeKind, string> = {
  element: "cms-node",
  text: "cms-text",
  richtext: "cms-richtext",
  component: "cms-component",
  "code-component": "cms-code",
  slot: "cms-slot",
  "collection-list": "cms-list",
  "html-block": "cms-html",
  comment: "cms-comment",
};

const WRAPPER_KIND = new Map<string, NodeKind>(
  Object.entries(KIND_WRAPPER).map(([kind, name]) => [name, kind as NodeKind]),
);

export function isWrapper(name: string): boolean {
  return WRAPPER_KIND.has(name);
}

/** The kind an element has when it carries no `data-kind`. */
export function inferKind(name: string): NodeKind {
  return WRAPPER_KIND.get(name) ?? (name.startsWith("c-") ? "code-component" : "element");
}

export const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/** Elements whose text is not parsed for tags or character references. */
export const RAW_TEXT = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);

/** Inside these, and everything under them, white space is content and never layout. */
export const PRESERVE = new Set(["pre", "textarea", "listing", ...RAW_TEXT]);

/** A line feed right after these start tags is dropped by the parser. */
export const EATS_NEWLINE = new Set(["pre", "textarea", "listing"]);

/**
 * Elements that do not sit in a line of text. White space next to one of them is never
 * rendered, so the writer may break lines there and the reader may discard it.
 * Everything not listed (and not `cms-*` or `c-*`) counts as inline; so does `cms-text`,
 * which is text.
 */
const BLOCK = new Set(
  (
    "address article aside base blockquote body br caption col colgroup dd details dialog div dl dt " +
    "fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html legend li " +
    "link main menu meta nav noscript ol optgroup option p param pre script search section source " +
    "style summary table tbody td template tfoot th thead title tr track ul " +
    // SVG structure; text-level SVG (text, tspan, a) stays inline.
    "circle clippath defs desc ellipse filter g image line lineargradient marker mask path pattern " +
    "polygon polyline radialgradient rect stop symbol use"
  ).split(" "),
);

export function isInlineName(name: string): boolean {
  if (name === KIND_WRAPPER.text) return true;
  return !name.startsWith("cms-") && !name.startsWith("c-") && !BLOCK.has(name.toLowerCase());
}

/** Never usable as a child element: the parser merges, ignores or rewrites these tags. */
export const UNWRITABLE_TAGS = new Set([
  "html",
  "head",
  "body",
  "frameset",
  "frame",
  "plaintext",
  "image",
]);

/** Mixed-case names the parser restores inside `<svg>`; any other capital is lowercased. */
export const SVG_TAGS = new Set(
  (
    "altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath feBlend " +
    "feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting " +
    "feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR " +
    "feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight " +
    "feSpecularLighting feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient " +
    "radialGradient textPath"
  ).split(" "),
);

export const SVG_ATTRS = new Set(
  (
    "attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant " +
    "edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength " +
    "keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits " +
    "markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits " +
    "patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha " +
    "preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions " +
    "requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation " +
    "stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox " +
    "viewTarget xChannelSelector yChannelSelector zoomAndPan definitionURL"
  ).split(" "),
);

/** Attribute names with a meaning of their own; a prop with one of these names is kept as JSON. */
export const RESERVED_ATTRS = new Set([
  "class",
  "data-n",
  "data-kind",
  "data-tag",
  "data-tag-json",
  "data-notag",
  "data-o",
  "data-o-json",
  "data-text",
  "data-text-json",
  "data-classes",
  "data-props",
  "data-bindings",
]);
export const BIND_PREFIX = "data-bind-";

export const WS_ONLY = /^[ \t\n\f\r]*$/;

/**
 * A comment that HTML could not hold as it is (it contains `-->`, say) is written as this
 * word, a space, and the text as a JSON string with `<` and `>` escaped.
 */
export const COMMENT_NOTE = "cms:comment ";

/** Page meta keys that are written somewhere other than a `<meta>` tag when they fit there. */
export const META_CSS = PAGE_CUSTOM_CSS;
export const META_HEAD = "cms:head";
export const META_HTML = "cms:html";
/** In a component file: the component's props, variants and slots, as one JSON object. */
export const META_COMPONENT = "cms:component";
