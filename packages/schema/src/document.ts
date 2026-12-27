import { z } from "zod";

/**
 * The document model. Small flat records with stable ids, deliberately the same
 * shape as HTML and CSS so the files in a site repo are a lossless view of it.
 *
 * This file is a frozen contract: any change ships with a migration and a fixture.
 */
export const FORMAT_VERSION = 1;

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const Json: z.ZodType<JsonValue> = z.json() as z.ZodType<JsonValue>;

const ID_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
export const ID_MAX_LENGTH = 40;

// Tables are plain objects keyed by id, so an id that names something every object
// inherits ("constructor", "toString", "__proto__") would read as present in an empty table.
const INHERITED_KEYS: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  "prototype",
]);

/**
 * True for a string that can be an id: one or more dot-separated runs of letters, digits,
 * `_` and `-`, at most 40 characters, and not the name of a property every object has.
 * The dot is for ids derived from another id (`<parent id>.<order key>` for text).
 */
export function isId(text: string): boolean {
  return text.length <= ID_MAX_LENGTH && ID_PATTERN.test(text) && !INHERITED_KEYS.has(text);
}

/** Ids of pages, nodes, classes, breakpoints and tokens. Short, URL- and attribute-safe. */
export const Id = z.string().refine(isId, "invalid id");
export type Id = z.infer<typeof Id>;

export const NodeKind = z.enum([
  "element",
  "text",
  "richtext",
  "component",
  "code-component",
  "slot",
  "collection-list",
  "html-block",
  "comment",
]);
export type NodeKind = z.infer<typeof NodeKind>;

export const Node = z.object({
  id: Id,
  /** The page the node is on, or the component whose master it is part of. */
  pageId: Id,
  /** null only for the root of a page or of a master. */
  parentId: Id.nullable(),
  /** Fractional index among siblings; ties are broken by id. */
  order: z.string().min(1),
  kind: NodeKind,
  /** HTML tag for elements; custom tag for code components (c-name) and instances (x-id). */
  tag: z.string().optional(),
  /** Content of text and comment nodes. */
  text: z.string().optional(),
  /** Attributes of elements, props of components. */
  props: z.record(z.string(), Json),
  /** prop or attribute name -> binding expression. */
  bindings: z.record(z.string(), z.string()),
  /** Ids of class StyleSources, in cascade order. The local source has the node's own id. */
  classes: z.array(Id),
});
export type Node = z.infer<typeof Node>;

/**
 * The id a text or comment node is given when it is created: its parent's id and its own
 * order key. A page file can leave such an id out, because both parts are already there.
 */
export function leafNodeId(parentId: string, order: string): string {
  return `${parentId}.${order}`;
}

/** Key of `Page.meta` that holds the page's own CSS beyond its nodes' styles, verbatim. */
export const PAGE_CUSTOM_CSS = "cms:css";

export const Page = z.object({
  id: Id,
  /** Route, e.g. "/" or "/blog/[slug]". */
  path: z.string().startsWith("/"),
  title: z.string(),
  meta: z.record(z.string(), Json),
  rootNodeId: Id,
  collectionId: Id.optional(),
});
export type Page = z.infer<typeof Page>;

/** "base" has no widths. Others are max-width (desktop-first) or min-width queries. */
export const Breakpoint = z.object({
  id: Id,
  label: z.string(),
  minWidth: z.number().int().positive().optional(),
  maxWidth: z.number().int().positive().optional(),
});
export type Breakpoint = z.infer<typeof Breakpoint>;
export const BASE_BREAKPOINT = "base";

/**
 * A named style source. A `class` is used by the nodes that list it. A `tag` is the base
 * style of a bare element (`h1`, `a`, `body`): `name` is the tag, and it applies to every
 * such element without being listed anywhere. Local (per-node) sources are implicit: their
 * id is the node id.
 */
export const StyleSource = z.object({
  id: Id,
  kind: z.enum(["class", "tag"]),
  name: z.string().regex(/^-?[_a-zA-Z][_a-zA-Z0-9-]*$/, "invalid class name"),
});
export type StyleSource = z.infer<typeof StyleSource>;

/** One CSS declaration. Its id is derived, which gives last-writer-wins per property. */
export const StyleDecl = z.object({
  id: z.string().min(1),
  /** A node id (local style) or a StyleSource id (class). */
  sourceId: Id,
  breakpointId: Id,
  /** "" for none, otherwise a pseudo selector suffix such as ":hover" or "::before". */
  state: z.string(),
  /** Any CSS property, or a custom property starting with "--". */
  property: z.string().min(1),
  value: z.string().min(1),
});
export type StyleDecl = z.infer<typeof StyleDecl>;

export function styleDeclId(
  sourceId: string,
  breakpointId: string,
  state: string,
  property: string,
): string {
  return `${sourceId}|${breakpointId}|${state}|${property}`;
}

export const Token = z.object({
  id: Id,
  /** `font` is a font family; `size` is any length that is not one of the three named scales. */
  kind: z.enum(["color", "size", "font", "shadow", "other", "font-size", "spacing", "radius"]),
  /** CSS variable name without the leading dashes. */
  name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  value: z.string(),
  /** mode name (e.g. "dark") -> value override. */
  modes: z.record(z.string(), z.string()),
});
export type Token = z.infer<typeof Token>;

/** A component's id is also the name of its files and, after `x-`, of its tag: lowercase only. */
export const ComponentId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,29}$/, "invalid component id")
  .refine(isId, "invalid component id");

/** Names of props, slots and variants: they are attribute values and attribute names. */
const PartName = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, "invalid name");

/** Attribute names an instance cannot use for a prop: they mean something else on its tag. */
export const RESERVED_PROP_NAMES: readonly string[] = ["variant", "class", "style", "id", "slot"];

export const ComponentPropType = z.enum([
  "text",
  "richtext",
  "image",
  "link",
  "boolean",
  "select",
  "color",
]);
export type ComponentPropType = z.infer<typeof ComponentPropType>;

/**
 * Something an instance may set. Where it lands is a binding (`props.<name>`) on a node of
 * the master, and what the master holds there is what an instance shows until it sets the
 * prop. A `color` prop is the CSS variable `--<name>` on the instance's root element.
 */
export const ComponentProp = z.object({
  name: PartName.refine((name) => !RESERVED_PROP_NAMES.includes(name), "reserved name"),
  type: ComponentPropType,
  label: z.string().optional(),
  /** Used when neither the instance nor its variants set the prop; else the master's content. */
  default: z.string().optional(),
  /** The choices of a `select`. */
  options: z.array(z.string()).optional(),
});
export type ComponentProp = z.infer<typeof ComponentProp>;

/**
 * A named look. Its styles are declarations whose source is `variantSourceId(node, variant)`
 * for a node of the master. An instance takes at most one variant of each group.
 */
export const ComponentVariant = z.object({
  id: PartName,
  name: z.string(),
  /** "Style", "Size": variants of one group exclude each other. */
  group: z.string(),
  /** Prop values an instance of this variant has unless it sets its own. */
  props: z.record(z.string(), z.string()),
});
export type ComponentVariant = z.infer<typeof ComponentVariant>;

/** A container of the master whose content each instance supplies. */
export const ComponentSlot = z.object({ name: PartName, nodeId: Id });
export type ComponentSlot = z.infer<typeof ComponentSlot>;

/**
 * A component designed in the Studio. Its master is a tree of ordinary nodes whose `pageId`
 * is the component's id: `rootNodeId` is a `body` element (the frame the master is edited
 * in) and that node's one element child is what an instance draws.
 */
export const Component = z.object({
  id: ComponentId,
  name: z.string().min(1),
  rootNodeId: Id,
  props: z.array(ComponentProp),
  variants: z.array(ComponentVariant),
  slots: z.array(ComponentSlot),
});
export type Component = z.infer<typeof Component>;

/** The tag of an instance: `x-` and the component's id. */
export const COMPONENT_TAG_PREFIX = "x-";
/** The prop of an instance that lists its variants, separated by spaces. */
export const VARIANT_PROP = "variant";
/** The prop of a slot node (an instance's content for one slot) that names the slot. */
export const SLOT_NAME_PROP = "name";
/** Binding keys with a meaning of their own; they are never attributes. */
export const BIND_IF = "cms:if";
export const BIND_HTML = "cms:html";

export function componentTag(componentId: string): string {
  return COMPONENT_TAG_PREFIX + componentId;
}

/** The component id a tag names, whether or not such a component exists. */
export function componentIdOfTag(tag: string | undefined): string | undefined {
  if (tag === undefined || !tag.startsWith(COMPONENT_TAG_PREFIX)) return undefined;
  const id = tag.slice(COMPONENT_TAG_PREFIX.length);
  return ComponentId.safeParse(id).success ? id : undefined;
}

/** The style source of a master node as it is in one variant. */
export function variantSourceId(nodeId: string, variantId: string): string {
  return `${nodeId}.${variantId}`;
}

export const FieldType = z.enum([
  "text",
  "longtext",
  /** Markdown. */
  "richtext",
  "number",
  "boolean",
  /** 2026-01-31 */
  "date",
  /** 2026-01-31T18:30:00Z */
  "datetime",
  "select",
  "multiselect",
  /** An address, or `{src, alt}`. */
  "image",
  "file",
  "url",
  "email",
  "color",
  /** The id of an entry of `collection`. */
  "reference",
  "references",
  "json",
]);
export type FieldType = z.infer<typeof FieldType>;

/** What every entry has under these names already. */
export const RESERVED_FIELD_NAMES: readonly string[] = ["id", "slug", "status", "url"];

/** A field's name is a step of a binding path (`entry.title`) and a key in the entry's file. */
export const FieldName = z
  .string()
  .regex(
    /^[a-z][a-zA-Z0-9_]{0,39}$/,
    "a field name is a lowercase letter, then letters, digits or _",
  )
  .refine((name) => !RESERVED_FIELD_NAMES.includes(name) && isId(name), "reserved name");

export const Field = z.object({
  name: FieldName,
  type: FieldType,
  label: z.string().optional(),
  help: z.string().optional(),
  required: z.boolean().optional(),
  /** The choices of a `select` or a `multiselect`. */
  options: z.array(z.string().min(1)).optional(),
  /** The collection a `reference` points into. */
  collection: ComponentId.optional(),
});
export type Field = z.infer<typeof Field>;

/** Its id is the name of its file and of its folder of entries: `collections/<id>.json`. */
export const Collection = z.object({
  id: ComponentId,
  name: z.string().min(1),
  /** What one entry is called: "Post". */
  singular: z.string().optional(),
  fields: z.array(Field),
  /** The field that names an entry in lists; else the first text field. */
  titleField: z.string().optional(),
  /** How lists are sorted unless they say otherwise: a field name, "-" in front for descending. */
  sort: z.string().optional(),
});
export type Collection = z.infer<typeof Collection>;

// Windows opens a device instead of a file with one of these names, whatever follows a dot.
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/**
 * An entry's place in its collection: its file name and the last part of its address.
 * Letters of any script, without capitals: file names on many disks ignore case.
 */
export const Slug = z
  .string()
  .max(100)
  .regex(/^[\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{M}\p{N}_-]*$/u, "invalid slug")
  .refine((slug) => slug.normalize("NFC") === slug && !DEVICE_NAME.test(slug), "invalid slug");

export const Entry = z.object({
  id: Id,
  collectionId: ComponentId,
  slug: Slug,
  /** Only published entries are on the published site. */
  status: z.enum(["draft", "published"]),
  /** field name -> value. Values of fields the collection does not have are kept. */
  values: z
    .record(z.string(), Json)
    .refine(
      (values) => !["id", "slug", "status"].some((name) => Object.hasOwn(values, name)),
      "reserved name",
    ),
});
export type Entry = z.infer<typeof Entry>;

export const SITE_ID = "site";

/** What belongs to the site as a whole. The `site` table holds exactly one, with id "site". */
export const Site = z.object({
  id: z.literal(SITE_ID),
  name: z.string(),
  settings: z.record(z.string(), Json),
  /** CSS the model has no records for, kept verbatim: after the classes, after the tokens. */
  customCss: z.strictObject({ classes: z.string().optional(), tokens: z.string().optional() }),
  /** Top-level keys of cms.config.json that this version does not know, preserved. */
  config: z.record(z.string(), Json),
});
export type Site = z.infer<typeof Site>;

/** Keys of cms.config.json with a meaning of their own; `Site.config` cannot hold them. */
export const CONFIG_KEYS = ["version", "name", "settings", "breakpoints", "customCss"] as const;

export const Document = z.object({
  version: z.literal(FORMAT_VERSION),
  site: z.record(z.string(), Site),
  pages: z.record(z.string(), Page),
  nodes: z.record(z.string(), Node),
  styleSources: z.record(z.string(), StyleSource),
  styles: z.record(z.string(), StyleDecl),
  breakpoints: z.record(z.string(), Breakpoint),
  tokens: z.record(z.string(), Token),
  /** Absent in documents saved before components existed; read as empty. */
  components: z.record(z.string(), Component).default({}),
  /** Absent in documents saved before collections existed; read as empty. */
  collections: z.record(z.string(), Collection).default({}),
  entries: z.record(z.string(), Entry).default({}),
});
export type Document = z.infer<typeof Document>;

export const TABLES = [
  "site",
  "pages",
  "nodes",
  "styleSources",
  "styles",
  "breakpoints",
  "tokens",
  "components",
  "collections",
  "entries",
] as const;

/** Tables added after the first release of the format: a document may lack them. */
export const LATER_TABLES = ["components", "collections", "entries"] as const;
export const TableName = z.enum(TABLES);
export type TableName = z.infer<typeof TableName>;

export const RECORD_SCHEMAS = {
  site: Site,
  pages: Page,
  nodes: Node,
  styleSources: StyleSource,
  styles: StyleDecl,
  breakpoints: Breakpoint,
  tokens: Token,
  components: Component,
  collections: Collection,
  entries: Entry,
} as const satisfies Record<TableName, z.ZodType>;

export function emptySite(): Site {
  return { id: SITE_ID, name: "", settings: {}, customCss: {}, config: {} };
}

export function emptyDocument(): Document {
  return {
    version: FORMAT_VERSION,
    site: { [SITE_ID]: emptySite() },
    pages: {},
    nodes: {},
    styleSources: {},
    styles: {},
    breakpoints: {
      base: { id: "base", label: "Desktop" },
      tablet: { id: "tablet", label: "Tablet", maxWidth: 991 },
      mobile: { id: "mobile", label: "Mobile", maxWidth: 767 },
    },
    tokens: {},
    components: {},
    collections: {},
    entries: {},
  };
}

type LaterTables = Pick<Document, (typeof LATER_TABLES)[number]>;

/**
 * A document from storage in today's shape. The only migrations so far: a document saved
 * before components, or before collections and entries, lacks those tables, which reads as
 * empty ones.
 */
export function upgradeDocument<T extends object>(doc: T): T & LaterTables {
  const missing: Partial<LaterTables> = {};
  for (const table of LATER_TABLES)
    if ((doc as Partial<LaterTables>)[table] == null) missing[table] = {};
  return (Object.keys(missing).length === 0 ? doc : { ...doc, ...missing }) as T & LaterTables;
}
