import {
  Collection,
  Component,
  type Document,
  TABLES,
  type TableName,
  upgradeDocument,
} from "@pagestead/schema";

const FIELDS: Record<TableName, readonly string[]> = {
  site: ["id", "name", "settings", "customCss", "config"],
  pages: ["id", "path", "title", "meta", "rootNodeId", "collectionId"],
  nodes: [
    "id",
    "pageId",
    "parentId",
    "order",
    "kind",
    "tag",
    "text",
    "props",
    "bindings",
    "classes",
  ],
  styleSources: ["id", "kind", "name"],
  styles: ["id", "sourceId", "breakpointId", "state", "property", "value"],
  breakpoints: ["id", "label", "minWidth", "maxWidth"],
  tokens: ["id", "kind", "name", "value", "modes"],
  components: ["id", "name", "rootNodeId", "props", "variants", "slots"],
  collections: ["id", "name", "singular", "fields", "titleField", "sort"],
  entries: ["id", "collectionId", "slug", "status", "values"],
};

/**
 * The document that site files can hold: `parseSite(serializeSite(doc))` deep-equals
 * `canonicalize(doc)` for every valid document. It differs from `doc` only in what JSON
 * text cannot carry: -0 becomes 0, undefined members disappear, and fields that the
 * schema does not define are dropped.
 */
export function canonicalize(doc: Document): Document {
  const copy = JSON.parse(JSON.stringify(upgradeDocument(doc))) as Document;
  for (const table of TABLES) {
    const known = FIELDS[table];
    for (const record of Object.values(copy[table]) as Record<string, unknown>[])
      for (const key of Object.keys(record)) if (!known.includes(key)) delete record[key];
  }
  return {
    version: copy.version,
    site: copy.site,
    pages: copy.pages,
    nodes: copy.nodes,
    styleSources: copy.styleSources,
    styles: copy.styles,
    breakpoints: copy.breakpoints,
    tokens: copy.tokens,
    // The parts of a component are lists of small records; the schema says what is in one.
    components: Object.fromEntries(
      Object.entries(copy.components).map(([id, record]) => {
        const parsed = Component.safeParse(record);
        return [id, parsed.success ? parsed.data : record];
      }),
    ),
    collections: Object.fromEntries(
      Object.entries(copy.collections).map(([id, record]) => {
        const parsed = Collection.safeParse(record);
        return [id, parsed.success ? parsed.data : record];
      }),
    ),
    entries: copy.entries,
  };
}
