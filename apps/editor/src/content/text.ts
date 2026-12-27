import { freeSlug, slugify } from "@pagestead/commands";
import { collectionOf, titleField } from "@pagestead/doc";
import { type Document, type Entry, FieldName, type JsonValue } from "@pagestead/schema";

/** The rules about words the Content screen follows. Nothing here touches the page. */

/**
 * The slug a new title gives an entry, or undefined when it keeps the one it has. It
 * follows the title until the entry is published or somebody has written a slug by hand:
 * an address people may have must not move.
 */
export function slugForTitle(doc: Document, entry: Entry, title: JsonValue): string | undefined {
  const collection = collectionOf(doc, entry.collectionId);
  const field = collection && titleField(collection);
  if (!field || entry.status !== "draft" || typeof title !== "string") return undefined;
  const stem = (slug: string) => slug.replace(/-\d+$/, "");
  const before = entry.values[field.name];
  const made = [typeof before === "string" ? before : "", collection.singular ?? "", "entry"]
    .map(slugify)
    .filter(Boolean);
  if (!made.some((slug) => slug === entry.slug || stem(slug) === stem(entry.slug)))
    return undefined;
  const wanted = slugify(title);
  if (wanted === "" || wanted === entry.slug) return undefined;
  return freeSlug(doc, entry.collectionId, wanted);
}

/** "Cover image" -> "coverImage", made different from the names there are. */
export function fieldNameFrom(label: string, taken: readonly string[]): string {
  const parts = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ");
  const joined = parts
    .map((part, i) =>
      i === 0 ? part.toLowerCase() : part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase(),
    )
    .join("")
    .replace(/^[^a-z]+/, "")
    .slice(0, 36);
  const base = FieldName.safeParse(joined).success ? joined : `field${joined ? "_" : ""}${joined}`;
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}${n}`)) return `${base}${n}`;
}

/** A selection with `before` and `after` around it, or without them when it has them. */
export function wrap(text: string, before: string, after: string): string {
  return text.startsWith(before) &&
    text.endsWith(after) &&
    text.length >= before.length + after.length
    ? text.slice(before.length, text.length - after.length)
    : `${before}${text}${after}`;
}

/** Every line with `mark` in front, or without it when all have it. "1. " counts up. */
export function markLines(text: string, mark: string): string {
  const lines = text.split("\n");
  const numbered = mark === "1. ";
  const has = numbered ? /^\d+\. / : undefined;
  const marked = (line: string) => (has ? has.test(line) : line.startsWith(mark));
  if (lines.every(marked))
    return lines.map((line) => (has ? line.replace(has, "") : line.slice(mark.length))).join("\n");
  return lines.map((line, i) => `${numbered ? `${i + 1}. ` : mark}${line}`).join("\n");
}
