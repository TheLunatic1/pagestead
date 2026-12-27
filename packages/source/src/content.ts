import {
  Collection,
  type Document,
  type Entry,
  type Field,
  isId,
  type JsonValue,
} from "@pagestead/schema";
import { parseDocument, stringify, YAMLParseError } from "yaml";
import {
  COLLECTION_DIR,
  COLLECTION_SUFFIX,
  CONTENT_DIR,
  collectionFileId,
  ENTRY_SUFFIX,
  entryFile,
} from "./paths.ts";
import {
  compareStrings,
  conflictMarkerLine,
  derivedId,
  fileSafe,
  isMap,
  parseJson,
  SourceError,
  setKey,
  sortKeys,
  stableJson,
} from "./util.ts";

/**
 * Collections and entries as files.
 *
 * An entry is Markdown with front matter: the fields between two `---` lines, and under
 * them the text of the field `body`. What a
 * reference points to is written as that entry's slug, which a person can read and type.
 */

/** The field that is the text of the file rather than a line of its front matter. */
const BODY = "body";
const FENCE = "---";
/** Marks a reference that no slug stands for, so it is not taken for one. */
const BY_ID = "id:";

type Values = Record<string, JsonValue>;

/** Text below the front matter is for people to write; a `body` of another type is data. */
function hasBody(collection: Collection): boolean {
  const field = collection.fields.find(({ name }) => name === BODY);
  return field === undefined || field.type === "richtext" || field.type === "longtext";
}

/** `change` applied to what the reference fields of an entry hold. */
function mapReferences(
  collection: Collection,
  values: Values,
  change: (value: string, field: Field) => string,
): Values {
  const out: Values = { ...values };
  for (const field of collection.fields) {
    if (!Object.hasOwn(values, field.name)) continue;
    const value = values[field.name]!;
    const one = (item: JsonValue) => (typeof item === "string" ? change(item, field) : item);
    if (field.type === "reference") setKey(out, field.name, one(value));
    else if (field.type === "references" && Array.isArray(value))
      setKey<JsonValue>(out, field.name, value.map(one));
  }
  return out;
}

/** YAML that reads back as exactly `value`; JSON, which is YAML too, when it would not. */
function writeYaml(value: Values): string {
  const text = stringify(value, { lineWidth: 0 });
  if (fileSafe(text) && conflictMarkerLine(text) === undefined) {
    const back = parseDocument(text);
    if (back.errors.length === 0 && stableJson(back.toJS()) === stableJson(value)) return text;
  }
  return `${JSON.stringify(value)}\n`;
}

function writeEntry(
  collection: Collection,
  entry: Entry,
  slugOf: (id: string) => string | undefined,
) {
  const values = mapReferences(collection, entry.values, (id, field) => {
    const slug = slugOf(`${field.collection ?? ""}/${id}`);
    return slug ?? `${BY_ID}${id}`;
  });
  const body = values[BODY];
  const below =
    hasBody(collection) &&
    typeof body === "string" &&
    body !== "" &&
    fileSafe(body) &&
    conflictMarkerLine(body) === undefined;
  const front: Values = {};
  // In the order the collection has its fields, then the rest by name.
  const names = collection.fields.map((field) => field.name);
  for (const name of [...names, ...Object.keys(values).sort()]) {
    if (Object.hasOwn(front, name) || !Object.hasOwn(values, name)) continue;
    if (name === BODY && below) continue;
    setKey(front, name, sortKeys(values[name]!));
  }
  if (entry.status === "draft") front.status = "draft";
  front.id = entry.id;
  return `${FENCE}\n${writeYaml(front)}${FENCE}\n${below ? `\n${body}\n` : ""}`;
}

// Records are immutable: an entry nobody touched is written once. A slug it refers to may
// change without it, so an entry with references is written each time.
const written = new WeakMap<Entry, { collection: Collection; text: string }>();

export function writeContent(doc: Document): Record<string, string> {
  const files: Record<string, string> = {};
  const collections = doc.collections ?? {};
  const entries = Object.values(doc.entries ?? {});
  for (const id of Object.keys(collections).sort(compareStrings)) {
    const { id: _, ...rest } = Collection.parse(collections[id]);
    const { name, singular, titleField, sort, fields } = rest;
    // Written in this order for whoever opens the file.
    files[`${COLLECTION_DIR}${id}${COLLECTION_SUFFIX}`] = `${JSON.stringify(
      { name, singular, titleField, sort, fields },
      null,
      2,
    )}\n`;
  }
  const slugs = new Map(entries.map((entry) => [`${entry.collectionId}/${entry.id}`, entry.slug]));
  for (const entry of entries.sort((a, b) =>
    compareStrings(`${a.collectionId}/${a.slug}`, `${b.collectionId}/${b.slug}`),
  )) {
    const collection = collections[entry.collectionId]!;
    const refers = collection.fields.some((field) => field.type.startsWith("reference"));
    const before = refers ? undefined : written.get(entry);
    const text =
      before?.collection === collection
        ? before.text
        : writeEntry(collection, entry, (place) => slugs.get(place));
    if (!refers) written.set(entry, { collection, text });
    files[`${CONTENT_DIR}${entry.collectionId}/${entry.slug}${ENTRY_SUFFIX}`] = text;
  }
  return files;
}

interface EntryText {
  front: Values;
  body: string | undefined;
}

function readEntry(file: string, text: string): EntryText {
  const lines = text.split("\n");
  // No front matter: the whole file is the text.
  if (lines[0] !== FENCE) return { front: {}, body: text.replace(/\n$/, "") };
  const end = lines.indexOf(FENCE, 1);
  if (end < 0)
    throw new SourceError(file, 1, "the front matter has no closing --- line under its fields");
  const yaml = lines.slice(1, end).join("\n");
  const parsed = parseDocument(yaml);
  const problem = parsed.errors[0];
  if (problem) {
    const line = problem instanceof YAMLParseError ? (problem.linePos?.[0].line ?? 1) : 1;
    const reason = problem.message.split("\n")[0]!.replace(/ at line \d+.*$/, "");
    throw new SourceError(file, line + 1, `the front matter is not valid YAML: ${reason}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(JSON.stringify(parsed.toJS() ?? {}));
  } catch {
    throw new SourceError(file, 2, "the front matter holds something that is not plain data");
  }
  if (!isMap(value))
    throw new SourceError(file, 2, "the front matter must be a list of `field: value` lines");
  const rest = lines.slice(end + 1);
  if (rest.length <= 1 && (rest[0] ?? "") === "") return { front: value, body: undefined };
  if (rest[0] === "") rest.shift();
  if (rest.at(-1) === "") rest.pop();
  return { front: value, body: rest.join("\n") };
}

/** Take a string field out of the front matter, or undefined when it is not there. */
function take(front: Values, key: string): JsonValue | undefined {
  if (!Object.hasOwn(front, key)) return undefined;
  const value = front[key]!;
  delete front[key];
  return value;
}

export function readContent(
  files: ReadonlyMap<string, string>,
): Pick<Document, "collections" | "entries"> {
  const collections: Document["collections"] = {};
  const paths = [...files.keys()].sort();
  for (const file of paths) {
    const id = collectionFileId(file);
    if (id === undefined) continue;
    const raw = parseJson(files.get(file)!, file, 1, "the collection");
    const parsed = Collection.safeParse(isMap(raw) ? { fields: [], name: id, ...raw, id } : raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new SourceError(
        file,
        1,
        `the collection is not valid: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`.trim(),
      );
    }
    collections[id] = parsed.data;
  }

  interface Read extends EntryText {
    file: string;
    collection: Collection;
    slug: string;
    stated: string | undefined;
  }
  const read: Read[] = [];
  const stated = new Set<string>();
  for (const file of paths) {
    const place = entryFile(file);
    // A folder in content/ that no collection describes is not ours.
    const collection = place && collections[place.collectionId];
    if (!place || !collection) continue;
    const { front, body } = readEntry(file, files.get(file)!);
    const id = take(front, "id");
    const own = typeof id === "string" && isId(id) ? id : undefined;
    // A copied file brings the id along: the first in path order keeps it.
    const free = own !== undefined && !stated.has(own) ? own : undefined;
    if (free !== undefined) stated.add(free);
    read.push({ file, collection, slug: place.slug, front, body, stated: free });
  }

  const entries: Document["entries"] = {};
  const ids = new Map<string, string>();
  for (const { collection, slug, stated: own } of read) {
    const place = `${collection.id}/${slug}`;
    const id = own ?? derivedId(`entry|${place}`, (candidate) => stated.has(candidate));
    stated.add(id);
    ids.set(place, id);
  }
  for (const { file, collection, slug, front, body } of read) {
    const id = ids.get(`${collection.id}/${slug}`)!;
    const status = take(front, "status") ?? "published";
    if (status !== "draft" && status !== "published")
      throw new SourceError(file, 2, 'status is "draft" or "published"');
    delete front.slug;
    if (body !== undefined) setKey<JsonValue>(front, BODY, body);
    const values = mapReferences(collection, front, (value, field) => {
      if (value.startsWith(BY_ID)) return value.slice(BY_ID.length);
      return ids.get(`${field.collection ?? ""}/${value}`) ?? value;
    });
    entries[id] = { id, collectionId: collection.id, slug, status, values };
  }
  return { collections, entries };
}
