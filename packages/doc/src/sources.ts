import type { Document, StyleSource } from "@pagestead/schema";
import { getRecord } from "./apply.ts";

/**
 * The `styleSources` table holds two kinds of record: classes, and tag sources (the base
 * style of a bare element such as `h1`). Whatever lists, names or attaches "classes" reads
 * the table through these, so a base style never turns up as a class.
 */
export function classSources(doc: Document): StyleSource[] {
  return Object.values(doc.styleSources).filter((source) => source.kind === "class");
}

/** Tag sources: the base element styles. */
export function tagSources(doc: Document): StyleSource[] {
  return Object.values(doc.styleSources).filter((source) => source.kind === "tag");
}

/** The class with this id. Undefined for a tag source, a node id or an id nothing has. */
export function classSource(doc: Document, id: string): StyleSource | undefined {
  const source = getRecord(doc.styleSources, id);
  return source?.kind === "class" ? source : undefined;
}
