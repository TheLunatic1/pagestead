import type { Collection, Document, Entry, Field, JsonValue, Node, Page } from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { markdown, safeUrl } from "./markdown.ts";

/** Reading collections and entries: which entries a list shows, and what a page binds to. */

const collections = (doc: Document) => doc.collections ?? {};
const entries = (doc: Document) => doc.entries ?? {};

export function collectionOf(doc: Document, id: string | undefined): Collection | undefined {
  return id === undefined ? undefined : getRecord(collections(doc), id);
}

export function fieldOf(collection: Collection, name: string): Field | undefined {
  return collection.fields.find((field) => field.name === name);
}

/** The field that names an entry: the one the collection says, else its first text. */
export function titleField(collection: Collection): Field | undefined {
  const chosen =
    collection.titleField === undefined ? undefined : fieldOf(collection, collection.titleField);
  return chosen ?? collection.fields.find((field) => field.type === "text");
}

/** What an entry is called in a list. */
export function entryTitle(doc: Document, entry: Entry): string {
  const collection = collectionOf(doc, entry.collectionId);
  const field = collection && titleField(collection);
  const value = field && entry.values[field.name];
  return typeof value === "string" && value.trim() !== "" ? value : entry.slug;
}

const PARAMETER = /\[[^\]/]+\]/;

/** A path with one [parameter], which an entry's slug fills. */
export function entryPath(path: string, slug: string): string {
  return path.replace(PARAMETER, () => slug);
}

/** The page every entry of a collection has its own copy of, if one was designed. */
export function entryPage(doc: Document, collectionId: string): Page | undefined {
  return Object.values(doc.pages)
    .filter((page) => page.collectionId === collectionId && PARAMETER.test(page.path))
    .sort((a, b) => (a.path < b.path ? -1 : 1))[0];
}

/** The slug of the entry `path` asks `page` for, or undefined when it is another address. */
export function slugAt(page: Page, path: string): string | undefined {
  const match = PARAMETER.exec(page.path);
  if (!match) return undefined;
  const before = page.path.slice(0, match.index);
  const after = page.path.slice(match.index + match[0].length);
  if (!path.startsWith(before) || !path.endsWith(after)) return undefined;
  const slug = path.slice(before.length, path.length - after.length);
  return slug === "" || slug.includes("/") ? undefined : slug;
}

export type FilterOp = "is" | "not" | "has" | "gt" | "lt" | "set" | "unset";

export interface Filter {
  /** A field, or "id" for the entry itself. */
  field: string;
  op: FilterOp;
  /** Several values: one of them is enough. */
  value?: JsonValue;
}

export interface EntryQuery {
  /** A field name, with "-" in front for the largest or newest first. */
  sort?: string;
  where?: readonly Filter[];
  limit?: number;
  offset?: number;
  /** Also those that are not published. */
  drafts?: boolean;
  /** Leave this one out: "more posts" beside a post. */
  except?: string;
}

const isEmpty = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

function compareValues(a: JsonValue | undefined, b: JsonValue | undefined): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  const x = String(a).toLowerCase();
  const y = String(b).toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A filter's value is often typed into a box: "12" is meant to equal 12, "true" true. */
function alike(value: JsonValue | undefined, wanted: JsonValue | undefined): boolean {
  if (Array.isArray(wanted)) return wanted.some((one) => alike(value, one));
  if (value === undefined && wanted === false) return true;
  return String(value ?? "").toLowerCase() === String(wanted ?? "").toLowerCase();
}

function matches(entry: Entry, filter: Filter): boolean {
  const value = filter.field === "id" ? entry.id : getRecord(entry.values, filter.field);
  switch (filter.op) {
    case "set":
      return !isEmpty(value);
    case "unset":
      return isEmpty(value);
    case "has":
      if (Array.isArray(value)) return value.some((item) => alike(item, filter.value));
      return String(value ?? "")
        .toLowerCase()
        .includes(String(filter.value ?? "").toLowerCase());
    case "gt":
    case "lt": {
      if (isEmpty(value)) return false;
      const wanted =
        typeof value === "number" && Number.isFinite(Number(filter.value))
          ? Number(filter.value)
          : filter.value;
      const order = compareValues(value, wanted);
      return filter.op === "gt" ? order > 0 : order < 0;
    }
    default: {
      const same = Array.isArray(value)
        ? value.some((item) => alike(item, filter.value))
        : alike(value, filter.value);
      return filter.op === "not" ? !same : same;
    }
  }
}

/**
 * The entries of a collection. Without a sort they come as the collection sorts itself,
 * and entries that are equal, or have nothing in the field, come last and by slug, so the
 * order never depends on how the files were read.
 */
export function queryEntries(doc: Document, collectionId: string, query: EntryQuery = {}): Entry[] {
  const collection = collectionOf(doc, collectionId);
  if (!collection) return [];
  let out = Object.values(entries(doc)).filter(
    (entry) =>
      entry.collectionId === collectionId &&
      entry.id !== query.except &&
      (query.drafts || entry.status === "published") &&
      (query.where ?? []).every((filter) => matches(entry, filter)),
  );
  const sort = query.sort || collection.sort || "";
  const down = sort.startsWith("-");
  const field = down ? sort.slice(1) : sort;
  const sortValue = (entry: Entry) =>
    field === "slug" ? entry.slug : getRecord(entry.values, field);
  out.sort((a, b) => {
    const x = sortValue(a);
    const y = sortValue(b);
    if (isEmpty(x) !== isEmpty(y)) return isEmpty(x) ? 1 : -1;
    const order = isEmpty(x) ? 0 : compareValues(x, y);
    return (down ? -order : order) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  });
  const from = Math.max(0, query.offset ?? 0);
  if (from > 0 || query.limit !== undefined)
    out = out.slice(from, query.limit === undefined ? undefined : from + Math.max(0, query.limit));
  return out;
}

const OPS: ReadonlySet<string> = new Set(["is", "not", "has", "gt", "lt", "set", "unset"]);
const count = (value: JsonValue | undefined): number | undefined => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number >= 0 ? number : undefined;
};

/** Props of a `collection-list` node that say what it lists; they are no attributes. */
export const LIST_PROPS = ["collection", "sort", "where", "limit", "offset", "except"] as const;

/**
 * What a list node shows. A page file can hold anything there, so nothing is assumed.
 *
 * `around` is the entry the list is drawn in: that of the page, or of a list around it. A
 * filter with `entry` in place of `value` reads what it looks for there, so on an author's
 * page `{field: "author", op: "is", entry: "id"}` lists what they wrote, and on a post
 * `{field: "id", op: "is", entry: "tags"}` lists its tags. `except` leaves that entry out.
 */
export function listQuery(
  node: Node,
  around?: Entry,
): { collectionId: string; query: EntryQuery } | undefined {
  const { collection, sort, where, limit, offset, except } = node.props;
  if (typeof collection !== "string" || collection === "") return undefined;
  const query: EntryQuery = {};
  if (typeof sort === "string") query.sort = sort;
  if (Array.isArray(where))
    query.where = where.flatMap((item): Filter[] => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
      const { field, op, value, entry } = item;
      if (typeof field !== "string" || typeof op !== "string" || !OPS.has(op)) return [];
      if (typeof entry === "string") {
        const found = entry === "id" ? around?.id : getRecord(around?.values ?? {}, entry);
        // Where nothing is said to look for, nothing is found, instead of what is empty too.
        return [{ field, op: op as FilterOp, value: isEmpty(found) ? [] : found }];
      }
      return [{ field, op: op as FilterOp, value }];
    });
  query.limit = count(limit);
  query.offset = count(offset);
  if (except === true) query.except = around?.id;
  return { collectionId: collection, query };
}

/**
 * The entry a page made for a collection is designed with: the one asked for, else the
 * first there is, drafts included.
 */
export function shownEntry(
  doc: Document,
  pageId: string,
  entryId: string | undefined,
): Entry | undefined {
  const collectionId = getRecord(doc.pages, pageId)?.collectionId;
  if (collectionId === undefined) return undefined;
  const asked = entryId === undefined ? undefined : getRecord(entries(doc), entryId);
  if (asked?.collectionId === collectionId) return asked;
  return queryEntries(doc, collectionId, { drafts: true, limit: 1 })[0];
}

/** Which collection `{entry.…}` reads at a node: that of the list around it, else the page's. */
export function entryScope(doc: Document, nodeId: string): Collection | undefined {
  let node = getRecord(doc.nodes, nodeId);
  const pageId = node?.pageId;
  while (node?.parentId) {
    node = getRecord(doc.nodes, node.parentId);
    if (node?.kind !== "collection-list") continue;
    const list = listQuery(node);
    if (list) return collectionOf(doc, list.collectionId);
  }
  return pageId === undefined
    ? undefined
    : collectionOf(doc, getRecord(doc.pages, pageId)?.collectionId);
}

function dateText(value: string, withTime: boolean, lang: string): string {
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  // A date is the same day everywhere, and a build gives the same page on every machine.
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "long",
    timeZone: "UTC",
    ...(withTime ? { timeStyle: "short" } : {}),
  };
  try {
    return new Intl.DateTimeFormat(lang, options).format(parsed);
  } catch {
    return new Intl.DateTimeFormat("en", options).format(parsed);
  }
}

type Data = Record<string, unknown>;
interface Cached {
  pages: Document["pages"];
  collections: Document["collections"];
  data: Map<string, Data>;
}
const cache = new WeakMap<object, Cached>();

/**
 * What `{entry.…}` reads: every field in the form a page shows it, and beside them
 * `id`, `slug`, `url` (its own page, when the collection has one) and for some fields a second
 * name: `<image>_alt` for the description, `<date>_iso` for the date as a machine reads it.
 * A reference is the other entry, one level deep, so two that name each other end.
 */
export function entryData(doc: Document, entry: Entry, lang = "en", depth = 0): Data {
  // The tables are immutable values: while all three are the same, so is what comes out.
  let known = cache.get(entries(doc));
  if (!known || known.pages !== doc.pages || known.collections !== doc.collections) {
    known = { pages: doc.pages, collections: doc.collections, data: new Map() };
    cache.set(entries(doc), known);
  }
  const key = `${entry.id}|${lang}|${depth}`;
  const found = known.data.get(key);
  if (found) return found;

  const page = entryPage(doc, entry.collectionId);
  const out: Data = {};
  const collection = collectionOf(doc, entry.collectionId);
  const set = (name: string, value: unknown) =>
    Object.defineProperty(out, name, { value, enumerable: true, configurable: true });
  for (const [name, value] of Object.entries(entry.values)) if (!isEmpty(value)) set(name, value);
  set("id", entry.id);
  set("slug", entry.slug);
  if (page) set("url", entryPath(page.path, encodeURIComponent(entry.slug)));
  for (const field of collection?.fields ?? []) {
    const { name } = field;
    const value = getRecord(entry.values, name);
    if (isEmpty(value)) continue;
    switch (field.type) {
      case "richtext":
        if (typeof value === "string") set(name, markdown(value));
        break;
      case "date":
      case "datetime":
        if (typeof value !== "string") break;
        set(name, dateText(value, field.type === "datetime", lang));
        if (!fieldOf(collection!, `${name}_iso`)) set(`${name}_iso`, value);
        break;
      case "image": {
        const image = typeof value === "string" ? { src: value } : value;
        if (typeof image !== "object" || image === null || Array.isArray(image)) break;
        const src = typeof image.src === "string" ? safeUrl(image.src) : undefined;
        set(name, src);
        if (!fieldOf(collection!, `${name}_alt`))
          set(`${name}_alt`, typeof image.alt === "string" ? image.alt : "");
        break;
      }
      case "url":
      case "file":
        set(name, typeof value === "string" ? safeUrl(value) : undefined);
        break;
      case "multiselect":
        if (Array.isArray(value)) set(name, value.map(String).join(", "));
        break;
      case "reference": {
        const other = typeof value === "string" ? getRecord(entries(doc), value) : undefined;
        const shown = other?.status === "published" && depth === 0;
        set(name, shown ? entryData(doc, other, lang, depth + 1) : undefined);
        break;
      }
      case "references": {
        if (!Array.isArray(value)) break;
        const names = value.flatMap((item) => {
          const other = typeof item === "string" ? getRecord(entries(doc), item) : undefined;
          return other?.status === "published" ? [entryTitle(doc, other)] : [];
        });
        set(name, names.length > 0 ? names.join(", ") : undefined);
        break;
      }
    }
  }
  known.data.set(key, out);
  return out;
}

/** What is wrong with an entry's values, by field: for the editor and for `pagestead check`. */
export function entryProblems(doc: Document, entry: Entry): { field: string; message: string }[] {
  const collection = collectionOf(doc, entry.collectionId);
  if (!collection) return [];
  return collection.fields.flatMap((field) => {
    const message = valueProblem(doc, field, getRecord(entry.values, field.name));
    return message === undefined ? [] : [{ field: field.name, message }];
  });
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  // February 31 parses, as March 3.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** Why `value` cannot be what `field` holds, or undefined when it can. */
export function valueProblem(
  doc: Document,
  field: Field,
  value: JsonValue | undefined,
): string | undefined {
  if (isEmpty(value)) return field.required ? "this field is required" : undefined;
  const text = typeof value === "string" ? value : undefined;
  switch (field.type) {
    case "number":
      return typeof value === "number" ? undefined : "this is not a number";
    case "boolean":
      return typeof value === "boolean" ? undefined : "this is not true or false";
    case "date":
      return text !== undefined && isDate(text) ? undefined : "a date is written 2026-01-31";
    case "datetime":
      return text !== undefined && !Number.isNaN(Date.parse(text))
        ? undefined
        : "a date and time is written 2026-01-31T18:30:00Z";
    case "email":
      return text !== undefined && /^[^\s@]+@[^\s@]+$/.test(text)
        ? undefined
        : "this is not an email address";
    case "url":
    case "file":
      return text !== undefined && safeUrl(text) !== undefined
        ? undefined
        : "this is not an address a page can link to";
    case "select":
      return text !== undefined && (field.options ?? []).includes(text)
        ? undefined
        : "this is not one of the choices";
    case "multiselect":
      return Array.isArray(value) &&
        value.every((item) => typeof item === "string" && (field.options ?? []).includes(item))
        ? undefined
        : "this has a value that is not one of the choices";
    case "image": {
      const src =
        typeof value === "object" && value !== null && !Array.isArray(value) ? value.src : value;
      return typeof src === "string" && safeUrl(src) !== undefined
        ? undefined
        : "this is not the address of an image";
    }
    case "reference":
    case "references": {
      const ids = field.type === "reference" ? [value] : value;
      const good =
        Array.isArray(ids) &&
        ids.every(
          (id) =>
            typeof id === "string" &&
            getRecord(entries(doc), id)?.collectionId === field.collection,
        );
      return good ? undefined : "this points to an entry that does not exist";
    }
    case "json":
      return undefined;
    default:
      return text !== undefined ? undefined : "this is not text";
  }
}
