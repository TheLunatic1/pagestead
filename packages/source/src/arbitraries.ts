/**
 * Test support: random valid documents, built the way real ones are (commands through the
 * registry) and then pushed toward everything the schema allows but an editor rarely makes.
 */
import { CommandError, createRegistry, type NodeInput } from "@pagestead/commands";
import {
  type Breakpoint,
  type Document,
  emptyDocument,
  type JsonValue,
  type NodeKind,
  type Token,
} from "@pagestead/schema";
import * as fc from "fast-check";

const PIECES = [
  "<",
  ">",
  "&",
  "&amp;",
  "&#13;",
  "&nbsp;",
  '"',
  "'",
  "`",
  "{",
  "}",
  ";",
  ":",
  "\n",
  "\r",
  "\r\n",
  "\t",
  "\f",
  " ",
  "  ",
  "\u00a0",
  "\0",
  "\ud800",
  "\udc00",
  "\ufeff",
  "\u2028",
  "😀",
  "é",
  "\\",
  "</script>",
  "</style>",
  "</title>",
  "</textarea>",
  "</cms-text>",
  "</body>",
  "<!--",
  "-->",
  "--!>",
  "<!-",
  "->",
  "--",
  "cms:comment ",
  "</cms-comment>",
  "</style",
  "<b>",
  "<p>",
  "]]>",
  "/*",
  "*/",
  "/* cms:custom */",
  "\n/* cms:custom */\n",
  "(",
  ")",
  "url(",
  "!important",
  "%",
  "%41",
  "=",
  "@",
  'data-n="x"',
  "__proto__",
  "a",
  "Hello",
  "Hello world",
];

/** Strings made of the things that break parsers. */
export const nasty: fc.Arbitrary<string> = fc
  .array(fc.oneof(fc.constantFrom(...PIECES), fc.string({ maxLength: 4 })), { maxLength: 5 })
  .map((parts) => parts.join(""));

const nonEmpty = nasty.filter((s) => s !== "");

const text = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      "Hello",
      "Hello world",
      " lead",
      "trail ",
      "two\nlines",
      "\nstarts with a line",
      "\n",
      "\n  ",
      " ",
      "",
      "a < b && c > d",
      "tab\there",
    ),
  },
  { weight: 2, arbitrary: nasty },
);

const propKey = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      "href",
      "id",
      "disabled",
      "alt",
      "title",
      "style",
      "data-x",
      "aria-label",
      "class",
      "viewBox",
      "viewbox",
      "onClick",
      "xlink:href",
      "xmlns",
      "d",
      "data-n",
      "data-t",
      "data-o",
      "data-kind",
      "data-tag",
      "data-notag",
      "data-text",
      "data-props",
      "data-bindings",
      "data-classes",
      "data-bind-x",
      "data-cms",
      "",
      "a b",
      "A",
    ),
  },
  { weight: 1, arbitrary: nasty },
);

export const json: fc.Arbitrary<JsonValue> = fc.letrec<{ value: JsonValue }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 2 },
    {
      weight: 3,
      arbitrary: fc.constantFrom<JsonValue>(null, true, false, 0, -0, 1, -1.5, 1e21, ""),
    },
    { weight: 3, arbitrary: text },
    { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
    { weight: 1, arbitrary: fc.array(tie("value"), { maxLength: 3 }) },
    {
      weight: 1,
      arbitrary: fc.dictionary(propKey, tie("value"), { maxKeys: 3, noNullPrototype: true }),
    },
  ),
})).value;

const props = fc.dictionary(propKey, json, { maxKeys: 4, noNullPrototype: true });
const bindings = fc.dictionary(
  fc.oneof(fc.constantFrom("href", "text", "src", "Title", "a b", ""), nasty),
  text,
  { maxKeys: 2, noNullPrototype: true },
);

const tag = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.constantFrom(
      "div",
      "div",
      "p",
      "span",
      "a",
      "b",
      "i",
      "em",
      "section",
      "header",
      "nav",
      "ul",
      "li",
      "h1",
      "h2",
      "img",
      "br",
      "hr",
      "input",
      "button",
      "form",
      "label",
      "pre",
      "code",
      "textarea",
      "table",
      "thead",
      "tbody",
      "tr",
      "td",
      "th",
      "caption",
      "colgroup",
      "col",
      "select",
      "option",
      "optgroup",
      "script",
      "style",
      "title",
      "noscript",
      "template",
      "iframe",
      "svg",
      "path",
      "g",
      "text",
      "linearGradient",
      "foreignObject",
      "math",
      "body",
      "html",
      "head",
      "frameset",
      "plaintext",
      "xmp",
      "listing",
      "image",
      "nobr",
      "dd",
      "dt",
      "c-hero3d",
      "cms-text",
      "cms-node",
      "cms-other",
      "DIV",
      "my_el",
    ),
  },
  { weight: 1, arbitrary: nasty },
);

const kind = fc.constantFrom<NodeKind>(
  "element",
  "text",
  "comment",
  "richtext",
  "component",
  "code-component",
  "slot",
  "collection-list",
  "html-block",
);

/** A node to insert. `classes` are picks into the document's classes, resolved when run. */
interface NodeSpec {
  kind?: NodeKind;
  tag?: string;
  text?: string;
  props?: Record<string, JsonValue>;
  bindings?: Record<string, string>;
  classes?: number[];
  styles?: Record<string, string>;
  /** `breakpoint` is a pick into the document's breakpoints, resolved when run. */
  styleRules?: { breakpoint: number; state: string; declarations: Record<string, string> }[];
  children?: NodeSpec[];
}

const cssProperty = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom(
      "color",
      "margin",
      "margin-top",
      "background",
      "background-image",
      "content",
      "font-family",
      "--brand",
      "--Foo_1",
      "-webkit-line-clamp",
      "Color",
      "x y",
    ),
  },
  { weight: 1, arbitrary: nonEmpty },
);

const cssValue = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom(
      "red",
      "0",
      "1px solid #000",
      "red !important",
      "red ! important",
      'url("a;b}c.png")',
      "url(a.png)",
      "url(data:image/svg+xml;base64,AAAA==)",
      "url(\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>\")",
      "var(--brand, 1px)",
      "calc((1px + 2px) * 2)",
      '"}"',
      "';'",
      '"a\\"b"',
      "{ a: b }",
      "/* note */ red",
      "red /* note */",
      "a;b",
      "}",
      "{",
      "(",
      '"unclosed',
      " padded ",
      "two\nlines",
      "Helvetica, 'Open Sans', sans-serif",
      "\\",
      "a\\;b",
    ),
  },
  { weight: 1, arbitrary: nonEmpty },
);

const cssState = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.constantFrom(
      "",
      "",
      ":hover",
      ":focus-visible",
      "::before",
      ":hover::after",
      ":nth-child(2n + 1)",
      ":not(:hover):focus",
      ":is(.a, .b)",
      ':lang("en")',
      " > p",
      ", body",
      ":hover {",
      "hover",
    ),
  },
  { weight: 1, arbitrary: nasty },
);

const declarations = fc.dictionary(cssProperty, cssValue, {
  minKeys: 1,
  maxKeys: 4,
  noNullPrototype: true,
});

const nodeSpec: fc.Arbitrary<NodeSpec> = fc.letrec<{ node: NodeSpec }>((tie) => ({
  node: fc.oneof(
    { maxDepth: 3 },
    { weight: 3, arbitrary: fc.record({ text }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant<NodeKind>("comment"), text }) },
    {
      weight: 5,
      arbitrary: fc.record(
        {
          tag,
          text,
          props,
          bindings,
          classes: fc.array(fc.nat(8), { maxLength: 3 }),
          styles: declarations,
          styleRules: fc.array(
            fc.record({ breakpoint: fc.nat(8), state: cssState, declarations }),
            { maxLength: 2 },
          ),
          children: fc.array(tie("node"), { maxLength: 4 }),
        },
        { requiredKeys: ["tag"] },
      ),
    },
    {
      weight: 1,
      arbitrary: fc.record(
        {
          kind,
          tag,
          text,
          props,
          bindings,
          classes: fc.array(fc.nat(8), { maxLength: 2 }),
          children: fc.array(tie("node"), { maxLength: 2 }),
        },
        { requiredKeys: ["kind"] },
      ),
    },
  ),
})).node;

const route = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom(
      "/",
      "/",
      "/about",
      "/blog/[slug]",
      "/blog",
      "/blog/index",
      "/index",
      "/docs/[...rest]",
      "/a b",
      "/About",
      "/con",
      "/nul.txt",
      "/x/",
      "//",
      "/é/日本",
      "/a%20b",
      "/.hidden",
      "/a.b",
      "/..",
      "/a/../b",
    ),
  },
  { weight: 1, arbitrary: nasty.map((s) => `/${s}`) },
);

const settingKey = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      "siteName",
      "locale",
      "a.b",
      "",
      "version",
      "name",
      "settings",
      "breakpoints",
      "customCss",
      "__proto__",
    ),
  },
  { weight: 1, arbitrary: nasty },
);

const customCss = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom<string | null>(
      "@import url(reset.css);\n",
      "* { box-sizing: border-box }\n",
      "@media (prefers-color-scheme: dark) {\n  :root { --brand: #fff; }\n}\n",
      "/* cms:custom */\n",
      "a { color: red",
      "</style><script>",
      "",
      null,
    ),
  },
  { weight: 1, arbitrary: nasty },
);

type Op =
  | { op: "page"; path: string; title: string }
  | { op: "insert"; parent: number; index: number; node: NodeSpec }
  | { op: "move"; node: number; parent: number; index: number }
  | { op: "remove"; node: number }
  | { op: "duplicate"; node: number; deep: boolean; parent?: number; index?: number }
  | {
      op: "site";
      name?: string;
      set: Record<string, JsonValue>;
      unset: string[];
      customCss: { classes?: string | null; tokens?: string | null };
      config: Record<string, JsonValue>;
    }
  | { op: "props"; node: number; set: Record<string, JsonValue>; unset: string[] }
  | { op: "text"; node: number; text: string }
  | {
      op: "style";
      source: number;
      breakpoint: number;
      state: string;
      declarations: Record<string, string>;
    }
  | { op: "unstyle"; source: number; breakpoint: number; state: string; properties: string[] };

const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc.record({ op: fc.constant("page" as const), path: route, title: text }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant("insert" as const),
      parent: fc.nat(40),
      index: fc.nat(5),
      node: nodeSpec,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant("move" as const),
      node: fc.nat(40),
      parent: fc.nat(40),
      index: fc.nat(5),
    }),
  },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("remove" as const), node: fc.nat(40) }) },
  {
    weight: 2,
    arbitrary: fc.record(
      {
        op: fc.constant("duplicate" as const),
        node: fc.nat(40),
        deep: fc.boolean(),
        parent: fc.nat(40),
        index: fc.nat(5),
      },
      { requiredKeys: ["op", "node", "deep"] },
    ),
  },
  {
    weight: 1,
    arbitrary: fc.record(
      {
        op: fc.constant("site" as const),
        name: text,
        set: fc.dictionary(settingKey, json, { maxKeys: 2, noNullPrototype: true }),
        unset: fc.array(settingKey, { maxLength: 1 }),
        customCss: fc.record({ classes: customCss, tokens: customCss }, { requiredKeys: [] }),
        config: fc.dictionary(settingKey, json, { maxKeys: 2, noNullPrototype: true }),
      },
      { requiredKeys: ["op", "set", "unset", "customCss", "config"] },
    ),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant("props" as const),
      node: fc.nat(40),
      set: props,
      unset: fc.array(propKey, { maxLength: 2 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant("text" as const), node: fc.nat(40), text }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant("style" as const),
      source: fc.nat(40),
      breakpoint: fc.nat(8),
      state: cssState,
      declarations,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant("unstyle" as const),
      source: fc.nat(40),
      breakpoint: fc.nat(8),
      state: cssState,
      properties: fc.array(cssProperty, { maxLength: 2 }),
    }),
  },
);

const ID_POOL = ["btn", "card", "c1", "c2", "n3", "n7", "x-y_Z", "-", "_", "0", "base", "dark"];
const pooledId = fc.constantFrom(...ID_POOL);

const classRecord = fc.record({
  id: pooledId,
  name: fc.constantFrom("btn", "btn", "card", "hero", "-x", "_a", "n3", "Card", "__proto__"),
});

const tagRecord = fc.record({
  id: fc.oneof(pooledId, fc.constantFrom("tag-h1", "tag-a", "tag-btn")),
  name: fc.constantFrom("h1", "h1", "a", "body", "btn", "my-el", "_a", "__proto__"),
});

const tokenRecord: fc.Arbitrary<Token> = fc.record({
  id: pooledId,
  kind: fc.constantFrom(
    "color",
    "size",
    "font",
    "shadow",
    "other",
    "font-size",
    "spacing",
    "radius",
  ),
  name: fc.constantFrom("brand", "brand", "space-1", "Font_2", "btn", "0", "__proto__"),
  value: fc.oneof(cssValue, fc.constant("")),
  modes: fc.dictionary(
    fc.oneof(fc.constantFrom("dark", "light", "high contrast", "__proto__"), nasty),
    fc.oneof(cssValue, fc.constant("")),
    { maxKeys: 2, noNullPrototype: true },
  ),
});

const width = fc.constantFrom(480, 767, 991, 1200);
const breakpointRecord: fc.Arbitrary<Breakpoint> = fc.record(
  {
    id: fc.constantFrom("base", "tablet", "mobile", "wide", "tablet2", "none", "range"),
    label: text,
    minWidth: width,
    maxWidth: width,
  },
  { requiredKeys: ["id", "label"] },
);

const SPECIAL_META = {
  "cms:css": [
    '@font-face {\n  font-family: "Inter";\n  src: url("/fonts/inter.woff2");\n}\n',
    '[data-n="n2"] > p { color: red }\n',
    ".hero > p { color: red }",
    "/* cms:custom */\n",
    "",
  ],
  "cms:head": [
    '<link rel="preconnect" href="https://fonts.example.com">',
    "<script>var a = 1 < 2;</script>\n<style>a{color:red}</style>",
    "<!-- note -->",
    '<meta property="og:title" content="Hi">',
    '<meta name="description" content="x">',
    '<meta charset="utf-8">',
    "<div>not head</div>",
    "<script>unclosed",
    "<!-- unclosed",
    '<body class="x">',
    '<link rel="a">\n',
    "",
  ],
} as const;

const metaEntry: fc.Arbitrary<[string, JsonValue]> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.tuple(
      fc.oneof(
        fc.constantFrom(
          "description",
          "og:title",
          "viewport",
          "lang",
          "",
          "cms:page",
          "cms:title",
          "cms:meta",
          "cms:collection",
          "cms:css",
          "cms:head",
          "cms:html",
        ),
        nasty,
      ),
      json,
    ),
  },
  ...Object.entries(SPECIAL_META).map(([key, values]) => ({
    weight: 1,
    arbitrary: fc.tuple(fc.constant(key), fc.oneof(fc.constantFrom<JsonValue>(...values), nasty)),
  })),
  {
    weight: 1,
    arbitrary: fc.tuple(
      fc.constant("cms:html"),
      fc.constantFrom<JsonValue>(
        { lang: "en" },
        { lang: "en", "data-theme": "dark" },
        { Lang: "x" },
        { lang: 1 },
        {},
      ),
    ),
  },
);

interface Tweaks {
  meta: { page: number; entries: [string, JsonValue][] }[];
  collections: { page: number; id: string }[];
  orders: { node: number; order: string }[];
  texts: { node: number; text: string }[];
  props: { node: number; props: Record<string, JsonValue> }[];
}

export interface Program {
  breakpoints: Breakpoint[];
  classes: { id: string; name: string }[];
  tags: { id: string; name: string }[];
  tokens: Token[];
  ops: Op[];
  tweaks: Tweaks;
}

export const program: fc.Arbitrary<Program> = fc.record({
  breakpoints: fc.array(breakpointRecord, { maxLength: 3 }),
  classes: fc.array(classRecord, { maxLength: 4 }),
  tags: fc.array(tagRecord, { maxLength: 3 }),
  tokens: fc.array(tokenRecord, { maxLength: 3 }),
  ops: fc.array(op, { maxLength: 25 }),
  tweaks: fc.record({
    meta: fc.array(
      fc.record({ page: fc.nat(5), entries: fc.array(metaEntry, { minLength: 1, maxLength: 3 }) }),
      { maxLength: 3 },
    ),
    collections: fc.array(fc.record({ page: fc.nat(5), id: pooledId }), { maxLength: 1 }),
    orders: fc.array(
      fc.record({
        node: fc.nat(40),
        order: fc.oneof(fc.constantFrom("a0", "a1", "a0V", "Zz", "b00", "a"), nonEmpty),
      }),
      { maxLength: 4 },
    ),
    texts: fc.array(fc.record({ node: fc.nat(40), text }), { maxLength: 2 }),
    props: fc.array(fc.record({ node: fc.nat(40), props }), { maxLength: 2 }),
  }),
});

function pick<T>(list: readonly T[], n: number): T | undefined {
  return list.length === 0 ? undefined : list[n % list.length];
}

function own<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Run a program. The result always satisfies every invariant. */
export function build(source: Program): Document {
  let doc = emptyDocument();
  for (const bp of source.breakpoints) doc.breakpoints[bp.id] = bp;
  for (const c of source.classes)
    doc.styleSources[c.id] = { id: c.id, kind: "class", name: c.name };
  const classIds = Object.keys(doc.styleSources);
  for (const tag of source.tags)
    if (!Object.hasOwn(doc.styleSources, tag.id))
      doc.styleSources[tag.id] = { id: tag.id, kind: "tag", name: tag.name };
  const styleSourceIds = Object.keys(doc.styleSources);
  for (const token of source.tokens) doc.tokens[token.id] = token;

  const registry = createRegistry();
  let counter = 0;
  const run = (name: string, input: unknown) => {
    try {
      doc = registry.execute(name, input, {
        doc,
        actor: { kind: "system", id: "test" },
        permissions: "*",
        newId: () => `n${++counter}`,
        now: () => 0,
      }).doc;
    } catch (error) {
      // Rejected commands (moving a root, inserting into text) are part of normal use.
      if (!(error instanceof CommandError)) throw error;
    }
  };
  const breakpointIds = Object.keys(doc.breakpoints);
  const input = (spec: NodeSpec): NodeInput => {
    const { classes, children, styleRules, ...rest } = spec;
    const out: NodeInput = { ...rest };
    if (styleRules)
      out.styleRules = styleRules.map(({ breakpoint, ...rule }) => ({
        ...rule,
        breakpointId: pick(breakpointIds, breakpoint),
      }));
    if (classes) out.classes = classes.flatMap((n) => pick(classIds, n) ?? []);
    if (children) out.children = children.map(input);
    return out;
  };
  const nodeIds = () => Object.keys(doc.nodes);
  const sourceIds = () => [...Object.keys(doc.nodes), ...styleSourceIds];

  run("page.create", { path: "/", title: "Home" });
  for (const step of source.ops) {
    switch (step.op) {
      case "page":
        run("page.create", { path: step.path, title: step.title });
        break;
      case "insert":
        run("node.insert", {
          parentId: pick(nodeIds(), step.parent),
          index: step.index,
          node: input(step.node),
        });
        break;
      case "move":
        run("node.move", {
          id: pick(nodeIds(), step.node),
          parentId: pick(nodeIds(), step.parent),
          index: step.index,
        });
        break;
      case "remove":
        run("node.remove", { id: pick(nodeIds(), step.node) });
        break;
      case "duplicate":
        run("node.duplicate", {
          id: pick(nodeIds(), step.node),
          deep: step.deep,
          ...(step.parent === undefined ? {} : { parentId: pick(nodeIds(), step.parent) }),
          ...(step.index === undefined ? {} : { index: step.index }),
        });
        break;
      case "site": {
        const { op: _, ...input } = step;
        run("site.update", input);
        break;
      }
      case "props":
        run("node.setProps", { id: pick(nodeIds(), step.node), set: step.set, unset: step.unset });
        break;
      case "text":
        run("node.setText", { id: pick(nodeIds(), step.node), text: step.text });
        break;
      case "style":
        run("style.set", {
          sourceId: pick(sourceIds(), step.source),
          breakpointId: pick(breakpointIds, step.breakpoint),
          state: step.state,
          declarations: step.declarations,
        });
        break;
      case "unstyle":
        run("style.unset", {
          sourceId: pick(sourceIds(), step.source),
          breakpointId: pick(breakpointIds, step.breakpoint),
          state: step.state,
          properties: step.properties,
        });
        break;
    }
  }

  // What no command sets yet, written straight into the records.
  const pages = { ...doc.pages };
  const nodes = { ...doc.nodes };
  const { tweaks } = source;
  for (const { page, entries } of tweaks.meta) {
    const id = pick(Object.keys(pages), page);
    if (id === undefined) continue;
    const meta = { ...pages[id]!.meta };
    for (const [key, value] of entries) own(meta, key, value);
    pages[id] = { ...pages[id]!, meta };
  }
  for (const { page, id: collectionId } of tweaks.collections) {
    const id = pick(Object.keys(pages), page);
    if (id !== undefined) pages[id] = { ...pages[id]!, collectionId };
  }
  for (const { node, order } of tweaks.orders) {
    const id = pick(Object.keys(nodes), node);
    if (id !== undefined) nodes[id] = { ...nodes[id]!, order };
  }
  for (const { node, text: value } of tweaks.texts) {
    const id = pick(Object.keys(nodes), node);
    if (id !== undefined) nodes[id] = { ...nodes[id]!, text: value };
  }
  for (const { node, props: extra } of tweaks.props) {
    const id = pick(Object.keys(nodes), node);
    if (id === undefined) continue;
    const merged = { ...nodes[id]!.props };
    for (const [key, value] of Object.entries(extra)) own(merged, key, value);
    nodes[id] = { ...nodes[id]!, props: merged };
  }
  return { ...doc, pages, nodes };
}

export const validDocument: fc.Arbitrary<Document> = program.map(build);
