import {
  collectionOf,
  entryPage,
  entryPath,
  entryScope,
  fieldOf,
  getRecord,
  listQuery,
  OPEN_COLLECTIONS_SETTING,
  openCollections,
  titleField,
  valueProblem,
} from "@pagestead/doc";
import {
  type Change,
  type Collection,
  Collection as CollectionSchema,
  ComponentId,
  type Document,
  type Entry,
  Field,
  FieldName,
  Id,
  Json,
  type JsonValue,
  SITE_ID,
  Slug,
} from "@pagestead/schema";
import { z } from "zod";
import { type CommandContext, defineCommand, reject } from "./registry.ts";
import { movedChange } from "./web.ts";

type Values = Record<string, JsonValue>;

const put = (table: "collections" | "entries", record: { id: string }): Change => ({
  op: "put",
  table,
  id: record.id,
  value: record as unknown as Record<string, JsonValue>,
});

const patch = (table: Change["table"], id: string, set: Values, unset: string[] = []): Change => ({
  op: "patch",
  table,
  id,
  set,
  unset,
});

function requireCollection(doc: Document, id: string): Collection {
  return collectionOf(doc, id) ?? reject(`collection ${id} does not exist`);
}

function requireEntry(doc: Document, id: string): Entry {
  return getRecord(doc.entries ?? {}, id) ?? reject(`entry ${id} does not exist`);
}

function requireField(collection: Collection, name: string): Field {
  return fieldOf(collection, name) ?? reject(`${collection.name} has no field ${name}`);
}

const entriesIn = (doc: Document, collectionId: string): Entry[] =>
  Object.values(doc.entries ?? {}).filter((entry) => entry.collectionId === collectionId);

/** Words as a slug: "Hello, wörld!" is "hello-wörld". Letters of every script are kept. */
export function slugify(text: string): string {
  const slug = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{Ll}\p{Lo}\p{M}\p{N}]+/gu, "-")
    .replace(/^[-\p{M}]+|-+$/gu, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return Slug.safeParse(slug).success ? slug : "";
}

/** `wanted`, or the first of `wanted-2`, `wanted-3`, ... no entry of the collection has. */
export function freeSlug(doc: Document, collectionId: string, wanted: string): string {
  const taken = new Set(entriesIn(doc, collectionId).map((entry) => entry.slug));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.has(`${wanted}-${n}`)) return `${wanted}-${n}`;
}

function requireSlug(doc: Document, collectionId: string, slug: string, except?: string): string {
  if (!Slug.safeParse(slug).success)
    reject("a slug has lowercase letters, digits, - and _, and starts with a letter or digit");
  for (const entry of entriesIn(doc, collectionId))
    if (entry.slug === slug && entry.id !== except)
      reject(`another entry already has the slug ${slug}`);
  return slug;
}

/** `entry.title`, `props.label`: a dotted path, as the renderer reads it. */
const Binding = z
  .string()
  .max(200)
  .regex(/^[A-Za-z_$][\w$]*(?:\.[\w$]+)*$/, "a binding is a path such as entry.title");

export const nodeBind = defineCommand({
  name: "node.bind",
  description:
    'Fill an attribute of an element from data: {"src": "entry.cover"} on an image, {"href": "entry.url"} on a link. The names "cms:html" (the element holds rich text), "cms:if" (it is there only when the value is set) are special. null removes a binding. In text, write {entry.title} instead.',
  input: z.object({ id: Id, set: z.record(z.string().min(1).max(100), Binding.nullable()) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const node = getRecord(ctx.doc.nodes, input.id) ?? reject(`node ${input.id} does not exist`);
    const bindings: Values = { ...node.bindings };
    for (const [name, expression] of Object.entries(input.set)) {
      if (expression === null) delete bindings[name];
      else bindings[name] = expression;
    }
    return { changes: [patch("nodes", node.id, { bindings })] };
  },
});

const FieldInput = Field.describe(
  'One field: {name, type, label?, help?, required?, options?, collection?}. "name" is used in bindings ({entry.name}). "options" are the choices of a select; "collection" is what a reference points into.',
);

function checkField(doc: Document, field: Field, selfId: string): void {
  if (field.type === "select" || field.type === "multiselect") {
    if (!field.options?.length) reject(`the field ${field.name} needs its choices (options)`);
    if (new Set(field.options).size !== field.options.length)
      reject(`the field ${field.name} lists a choice twice`);
  }
  if (field.type === "reference" || field.type === "references") {
    if (field.collection === undefined)
      reject(`the field ${field.name} needs the collection it points into`);
    if (field.collection !== selfId) requireCollection(doc, field.collection);
  }
}

/** The id a new collection called `name` gets. */
export function freeCollectionId(doc: Document, name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 26)
      .replace(/-+$/, "") || "collection";
  const start = ComponentId.safeParse(base).success ? base : "collection";
  let id = start;
  for (let n = 2; collectionOf(doc, id); n++) id = `${start}-${n}`;
  return id;
}

export const collectionCreate = defineCommand({
  name: "collection.create",
  description:
    "Create a collection: a kind of content with entries of its own, such as Posts or Team. Without fields it gets a title. A rich text field named body is the text of the entry's Markdown file. Returns the collection's id.",
  input: z.object({
    id: ComponentId.optional(),
    name: z.string().trim().min(1).max(60),
    singular: z.string().trim().min(1).max(60).optional(),
    fields: z.array(FieldInput).max(100).optional(),
    titleField: z.string().optional(),
    sort: z.string().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const id = input.id ?? freeCollectionId(ctx.doc, input.name);
    if (collectionOf(ctx.doc, id)) reject(`a collection ${id} already exists`);
    const fields = input.fields ?? [
      { name: "title", type: "text", label: "Title", required: true },
    ];
    if (new Set(fields.map((field) => field.name)).size !== fields.length)
      reject("two fields have the same name");
    for (const field of fields) checkField(ctx.doc, field, id);
    const { name, singular, titleField, sort } = input;
    // Parsed, so a member nobody gave is absent rather than undefined.
    const record = CollectionSchema.parse({
      id,
      name,
      fields,
      ...(singular === undefined ? {} : { singular }),
      ...(titleField === undefined ? {} : { titleField }),
      ...(sort === undefined ? {} : { sort }),
    });
    return { changes: [put("collections", record)], result: { id } };
  },
});

function openChange(doc: Document, id: string, open: boolean): Change {
  const ids = openCollections(doc).filter((other) => other !== id);
  if (open) ids.push(id);
  const path = `settings.${OPEN_COLLECTIONS_SETTING}`;
  return ids.length > 0
    ? patch("site", SITE_ID, { [path]: ids.sort() })
    : patch("site", SITE_ID, {}, [path]);
}

export const collectionUpdate = defineCommand({
  name: "collection.update",
  description:
    'Rename a collection or say what one entry is called, which field names an entry (titleField) and how lists are sorted by default ("-date" is newest first). null removes a setting. `open` lets other programs read its published entries as JSON at /_content/<id>.json, without a token. Its id, files and addresses stay.',
  input: z.object({
    id: Id,
    name: z.string().trim().min(1).max(60).optional(),
    singular: z.string().trim().min(1).max(60).nullable().optional(),
    titleField: z.string().nullable().optional(),
    sort: z.string().nullable().optional(),
    open: z.boolean().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    const changes: Change[] = [];
    if (input.open !== undefined && input.open !== openCollections(ctx.doc).includes(input.id))
      changes.push(openChange(ctx.doc, input.id, input.open));
    const set: Values = {};
    const unset: string[] = [];
    if (input.name !== undefined) set.name = input.name;
    if (typeof input.titleField === "string") requireField(collection, input.titleField);
    if (typeof input.sort === "string") {
      const field = input.sort.replace(/^-/, "");
      if (field !== "slug") requireField(collection, field);
    }
    for (const key of ["singular", "titleField", "sort"] as const) {
      const value = input[key];
      if (value === null) unset.push(key);
      else if (value !== undefined) set[key] = value;
    }
    if (Object.keys(set).length + unset.length > 0)
      changes.push(patch("collections", collection.id, set, unset));
    if (changes.length === 0) reject("nothing to change");
    return { changes };
  },
});

export const collectionRemove = defineCommand({
  name: "collection.remove",
  description:
    "Delete a collection with all its entries. Lists of it show nothing afterwards, and a page made for its entries becomes an ordinary page.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    const changes: Change[] = entriesIn(ctx.doc, collection.id).map((entry) => ({
      op: "del",
      table: "entries",
      id: entry.id,
    }));
    for (const page of Object.values(ctx.doc.pages))
      if (page.collectionId === collection.id)
        changes.push(patch("pages", page.id, {}, ["collectionId"]));
    // A field that pointed here would ask for a choice among nothing.
    for (const other of Object.values(ctx.doc.collections)) {
      if (other.id === collection.id) continue;
      const fields = other.fields.filter((field) => field.collection !== collection.id);
      if (fields.length !== other.fields.length)
        changes.push(patch("collections", other.id, { fields: fields as unknown as JsonValue }));
    }
    // A later collection with this id must not be open because this one was.
    if (openCollections(ctx.doc).includes(collection.id))
      changes.push(openChange(ctx.doc, collection.id, false));
    changes.push({ op: "del", table: "collections", id: collection.id });
    return { changes };
  },
});

const setFields = (collection: Collection, fields: Field[], more: Values = {}): Change =>
  patch("collections", collection.id, { ...more, fields: fields as unknown as JsonValue });

export const collectionAddField = defineCommand({
  name: "collection.addField",
  description:
    "Add a field to a collection. Entries that exist have nothing in it until someone fills it in.",
  input: z.object({ id: Id, field: FieldInput, index: z.number().int().min(0).optional() }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    if (fieldOf(collection, input.field.name))
      reject(`${collection.name} already has a field ${input.field.name}`);
    checkField(ctx.doc, input.field, collection.id);
    const fields = [...collection.fields];
    fields.splice(input.index ?? fields.length, 0, input.field);
    return { changes: [setFields(collection, fields)] };
  },
});

/** `{entry.old}`, `entry.old` and what is derived from it (`entry.old_alt`, `entry.old.name`). */
function renameInText(text: string, from: string, to: string, whole: boolean): string {
  const tail = "(?=_alt\\b|_iso\\b|[^A-Za-z0-9_$]|$)";
  if (whole) return text.replace(new RegExp(`^(\\{?\\s*entry\\.)${from}${tail}`), `$1${to}`);
  return text.replace(new RegExp(`(\\{\\s*entry\\.)${from}${tail}`, "g"), `$1${to}`);
}

/** Everything on pages and in lists that reads the field `from`, made to read `to`. */
function renameUses(doc: Document, collection: Collection, from: string, to: string): Change[] {
  const changes: Change[] = [];
  for (const node of Object.values(doc.nodes)) {
    const set: Values = {};
    const list = node.kind === "collection-list" ? listQuery(node) : undefined;
    if (list) {
      const own = list.collectionId === collection.id;
      const around = entryScope(doc, node.id)?.id === collection.id;
      const props = renameInQuery(node.props, from, to, own, around);
      if (props) set.props = props;
    }
    const reads =
      node.text?.includes(`entry.${from}`) ||
      Object.values(node.bindings).some((expression) => expression.includes(`entry.${from}`));
    if (reads && entryScope(doc, node.id)?.id === collection.id) {
      const bindings: Values = {};
      for (const [key, expression] of Object.entries(node.bindings))
        bindings[key] = renameInText(expression, from, to, true);
      set.bindings = bindings;
      if (node.text !== undefined) set.text = renameInText(node.text, from, to, false);
    }
    if (Object.keys(set).length > 0) changes.push(patch("nodes", node.id, set));
  }
  for (const page of Object.values(doc.pages)) {
    if (page.collectionId !== collection.id) continue;
    const meta: Values = {};
    for (const [key, value] of Object.entries(page.meta))
      meta[key] = typeof value === "string" ? renameInText(value, from, to, false) : value;
    changes.push(
      patch("pages", page.id, { title: renameInText(page.title, from, to, false), meta }),
    );
  }
  return changes;
}

/** `own`: the list shows the collection of the field. `around`: it is drawn in an entry of it. */
function renameInQuery(
  props: Values,
  from: string,
  to: string,
  own: boolean,
  around: boolean,
): Values | undefined {
  const { sort, where } = props;
  const next: Values = { ...props };
  if (own && sort === from) next.sort = to;
  if (own && sort === `-${from}`) next.sort = `-${to}`;
  if (Array.isArray(where))
    next.where = where.map((item) =>
      typeof item === "object" && item !== null && !Array.isArray(item)
        ? {
            ...item,
            ...(own && item.field === from ? { field: to } : {}),
            ...(around && item.entry === from ? { entry: to } : {}),
          }
        : item,
    );
  return JSON.stringify(next) === JSON.stringify(props) ? undefined : next;
}

export const collectionUpdateField = defineCommand({
  name: "collection.updateField",
  description:
    "Change a field of a collection: its name (entries, lists and pages that read it follow), label, help, type, whether it is required, its choices or what it points into. null removes a setting. Values that do not fit a new type are kept and marked in the editor.",
  input: z.object({
    id: Id,
    name: z.string(),
    set: z.object({
      name: FieldName.optional(),
      type: Field.shape.type.optional(),
      label: z.string().nullable().optional(),
      help: z.string().nullable().optional(),
      required: z.boolean().optional(),
      options: z.array(z.string().min(1)).nullable().optional(),
      collection: ComponentId.nullable().optional(),
    }),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    const field = requireField(collection, input.name);
    const next: Record<string, unknown> = { ...field };
    for (const [key, value] of Object.entries(input.set)) {
      if (value === null || (key === "required" && value === false)) delete next[key];
      else if (value !== undefined) next[key] = value;
    }
    const parsed = Field.parse(next);
    checkField(ctx.doc, parsed, collection.id);
    const renamed = parsed.name !== field.name;
    if (renamed && fieldOf(collection, parsed.name))
      reject(`${collection.name} already has a field ${parsed.name}`);
    const more: Values = {};
    if (renamed && collection.titleField === field.name) more.titleField = parsed.name;
    if (renamed && collection.sort?.replace(/^-/, "") === field.name)
      more.sort = `${collection.sort.startsWith("-") ? "-" : ""}${parsed.name}`;
    const changes: Change[] = [
      setFields(
        collection,
        collection.fields.map((other) => (other === field ? parsed : other)),
        more,
      ),
    ];
    if (renamed) {
      for (const entry of entriesIn(ctx.doc, collection.id))
        if (Object.hasOwn(entry.values, field.name))
          changes.push(
            patch("entries", entry.id, { [`values.${parsed.name}`]: entry.values[field.name]! }, [
              `values.${field.name}`,
            ]),
          );
      changes.push(...renameUses(ctx.doc, collection, field.name, parsed.name));
    }
    return { changes, result: { name: parsed.name } };
  },
});

export const collectionRemoveField = defineCommand({
  name: "collection.removeField",
  description: "Remove a field from a collection, with what every entry has in it.",
  input: z.object({ id: Id, name: z.string() }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    const field = requireField(collection, input.name);
    const unset: string[] = [];
    if (collection.titleField === field.name) unset.push("titleField");
    if (collection.sort?.replace(/^-/, "") === field.name) unset.push("sort");
    const fields = collection.fields.filter((other) => other !== field);
    const changes: Change[] = [
      patch("collections", collection.id, { fields: fields as unknown as JsonValue }, unset),
    ];
    for (const entry of entriesIn(ctx.doc, collection.id))
      if (Object.hasOwn(entry.values, field.name))
        changes.push(patch("entries", entry.id, {}, [`values.${field.name}`]));
    return { changes };
  },
});

export const collectionMoveField = defineCommand({
  name: "collection.moveField",
  description: "Move a field to another place in the collection's form (0 is first).",
  input: z.object({ id: Id, name: z.string(), index: z.number().int().min(0) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.id);
    const field = requireField(collection, input.name);
    const fields = collection.fields.filter((other) => other !== field);
    fields.splice(input.index, 0, field);
    if (fields.every((other, i) => other === collection.fields[i]))
      reject("the field is already there");
    return { changes: [setFields(collection, fields)] };
  },
});

/** Values as given by a person or an agent, checked against the fields they are for. */
function checkValues(
  ctx: CommandContext,
  collection: Collection,
  given: Record<string, JsonValue | null>,
): void {
  for (const [name, value] of Object.entries(given)) {
    const field = requireField(collection, name);
    if (value === null || value === "") continue;
    // Whether something required is missing is for publishing to ask, not for each edit.
    const problem = valueProblem(ctx.doc, { ...field, required: false }, value);
    if (problem) reject(`${field.label ?? name}: ${problem}`);
  }
}

function requireComplete(ctx: CommandContext, collection: Collection, values: Values): void {
  for (const field of collection.fields) {
    if (!field.required) continue;
    const value = getRecord(values, field.name);
    if (valueProblem(ctx.doc, field, value) === "this field is required")
      reject(`${field.label ?? field.name} is required before the entry can be published`);
  }
}

const Status = z.enum(["draft", "published"]);

export const entryCreate = defineCommand({
  name: "entry.create",
  description:
    "Create an entry of a collection. Values are by field name; rich text is Markdown, a date is 2026-01-31, an image is an address or {src, alt}, a reference is an entry's id. The slug (its file name and address) is made from its title when it is not given. A new entry is a draft unless it is given a status. Returns its id and slug.",
  input: z.object({
    collectionId: Id,
    slug: z.string().optional(),
    status: Status.default("draft"),
    values: z.record(z.string(), Json).default({}),
  }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const collection = requireCollection(ctx.doc, input.collectionId);
    checkValues(ctx, collection, input.values);
    const values: Values = {};
    for (const [name, value] of Object.entries(input.values))
      if (value !== null && value !== "") values[name] = value;
    if (input.status === "published") requireComplete(ctx, collection, values);
    const title = titleField(collection);
    const words = title && values[title.name];
    const named = slugify(typeof words === "string" ? words : "");
    const slug =
      input.slug === undefined
        ? freeSlug(ctx.doc, collection.id, named || slugify(collection.singular ?? "") || "entry")
        : requireSlug(ctx.doc, collection.id, input.slug);
    const id = ctx.newId();
    const entry: Entry = { id, collectionId: collection.id, slug, status: input.status, values };
    return { changes: [put("entries", entry)], result: { id, slug } };
  },
});

export const entryUpdate = defineCommand({
  name: "entry.update",
  description:
    "Change an entry: some of its values (null empties one), its slug, or its status. Publishing asks for every required field. With `redirect`, visitors of a published entry's old address are sent to the new one.",
  input: z.object({
    id: Id,
    values: z.record(z.string(), Json).default({}),
    slug: z.string().optional(),
    status: Status.optional(),
    /** When the slug changes: keep links to the old address working. */
    redirect: z.boolean().default(false),
  }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const entry = requireEntry(ctx.doc, input.id);
    const collection = requireCollection(ctx.doc, entry.collectionId);
    checkValues(ctx, collection, input.values);
    const set: Values = {};
    const unset: string[] = [];
    const after: Values = { ...entry.values };
    const moved: Change[] = [];
    for (const [name, value] of Object.entries(input.values)) {
      if (value === null || value === "") {
        delete after[name];
        if (Object.hasOwn(entry.values, name)) unset.push(`values.${name}`);
      } else {
        after[name] = value;
        set[`values.${name}`] = value;
      }
    }
    if (input.slug !== undefined && input.slug !== entry.slug) {
      set.slug = requireSlug(ctx.doc, collection.id, input.slug, entry.id);
      const page = entryPage(ctx.doc, collection.id);
      // What was never on the site has no old links to keep.
      if (input.redirect && page && entry.status === "published")
        moved.push(
          movedChange(ctx.doc, entryPath(page.path, entry.slug), entryPath(page.path, input.slug)),
        );
    }
    if (input.status !== undefined && input.status !== entry.status) set.status = input.status;
    if ((input.status ?? entry.status) === "published") {
      // An entry a file brought in without a required value can still be edited.
      const emptied = unset.some((path) => requireFieldOf(collection, path));
      if (input.status === "published" || emptied) requireComplete(ctx, collection, after);
    }
    if (Object.keys(set).length + unset.length === 0) reject("nothing to change");
    return { changes: [patch("entries", entry.id, set, unset), ...moved] };
  },
});

const requireFieldOf = (collection: Collection, path: string): boolean =>
  fieldOf(collection, path.slice("values.".length))?.required === true;

export const entryDuplicate = defineCommand({
  name: "entry.duplicate",
  description: "Copy an entry as a draft, with a slug of its own. Returns the copy's id and slug.",
  input: z.object({ id: Id }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const entry = requireEntry(ctx.doc, input.id);
    const id = ctx.newId();
    const slug = freeSlug(ctx.doc, entry.collectionId, `${entry.slug.slice(0, 90)}-copy`);
    const copy: Entry = { ...entry, id, slug, status: "draft" };
    return { changes: [put("entries", copy)], result: { id, slug } };
  },
});

export const entryRemove = defineCommand({
  name: "entry.remove",
  description: "Delete an entry. Other entries that refer to it stop doing so.",
  input: z.object({ id: Id }),
  permission: "content.write",
  destructive: true,
  run(ctx, input) {
    const entry = requireEntry(ctx.doc, input.id);
    const changes: Change[] = [];
    for (const other of Object.values(ctx.doc.entries)) {
      if (other.id === entry.id) continue;
      const set: Values = {};
      const unset: string[] = [];
      for (const field of collectionOf(ctx.doc, other.collectionId)?.fields ?? []) {
        if (field.collection !== entry.collectionId) continue;
        const value = getRecord(other.values, field.name);
        if (value === entry.id) unset.push(`values.${field.name}`);
        else if (Array.isArray(value) && value.includes(entry.id))
          set[`values.${field.name}`] = value.filter((id) => id !== entry.id);
      }
      if (Object.keys(set).length + unset.length > 0)
        changes.push(patch("entries", other.id, set, unset));
    }
    changes.push({ op: "del", table: "entries", id: entry.id });
    return { changes };
  },
});

export const pageSetCollection = defineCommand({
  name: "page.setCollection",
  description:
    "Make a page the design for every entry of a collection: its path has one [parameter] that each entry's slug fills (/blog/[slug]), and {entry.title} on it reads the entry shown. null makes it an ordinary page again.",
  input: z.object({ id: Id, collectionId: Id.nullable() }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const page = getRecord(ctx.doc.pages, input.id) ?? reject(`page ${input.id} does not exist`);
    if (input.collectionId === null)
      return { changes: [patch("pages", page.id, {}, ["collectionId"])] };
    const collection = requireCollection(ctx.doc, input.collectionId);
    if ((page.path.match(/\[[^\]/]+\]/g) ?? []).length !== 1)
      reject("the path of a page for entries has one [parameter], like /blog/[slug]");
    const other = entryPage(ctx.doc, collection.id);
    if (other && other.id !== page.id)
      reject(`${collection.name} already has a page for its entries: ${other.path}`);
    return { changes: [patch("pages", page.id, { collectionId: collection.id })] };
  },
});

export const contentCommands = [
  nodeBind,
  collectionCreate,
  collectionUpdate,
  collectionRemove,
  collectionAddField,
  collectionUpdateField,
  collectionRemoveField,
  collectionMoveField,
  entryCreate,
  entryUpdate,
  entryDuplicate,
  entryRemove,
  pageSetCollection,
];
