import {
  CONFIG_KEYS,
  type Document,
  LATER_TABLES,
  RECORD_SCHEMAS,
  SITE_ID,
  styleDeclId,
  TABLES,
} from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import {
  componentCycles,
  componentOf,
  isInstanceNode,
  masterOf,
  variantSource,
} from "./components.ts";
import { children, isLeafKind } from "./tree.ts";

export interface Issue {
  table: string;
  id: string;
  message: string;
}

/**
 * Everything that must hold for a document to be valid. The Engine rejects any
 * command whose result has issues, so these never reach disk or other clients.
 */
export function validate(doc: Document): Issue[] {
  const issues: Issue[] = [];
  const add = (table: string, id: string, message: string) => issues.push({ table, id, message });

  for (const table of TABLES) {
    const schema = RECORD_SCHEMAS[table];
    // Documents saved before a table existed do not have it: an empty one.
    const records: Record<string, unknown> | undefined = (
      LATER_TABLES as readonly string[]
    ).includes(table)
      ? (doc[table] ?? {})
      : doc[table];
    if (typeof records !== "object" || records === null) {
      add(table, "", "the table is missing");
      continue;
    }
    for (const [id, record] of Object.entries(records)) {
      const parsed = schema.safeParse(record);
      if (!parsed.success) add(table, id, parsed.error.issues[0]?.message ?? "invalid record");
      else if ((record as { id: string }).id !== id) add(table, id, "id does not match its key");
    }
  }
  if (issues.length > 0) return issues;

  const site = getRecord(doc.site, SITE_ID);
  if (!site) add("site", SITE_ID, "the site record is missing");
  else
    for (const key of CONFIG_KEYS)
      if (Object.hasOwn(site.config, key))
        add("site", SITE_ID, `config cannot hold "${key}": that key has a meaning of its own`);
  for (const id of Object.keys(doc.site))
    if (id !== SITE_ID) add("site", id, "a site has exactly one site record");

  if (!getRecord(doc.breakpoints, "base"))
    add("breakpoints", "base", "the base breakpoint is missing");

  const paths = new Map<string, string>();
  for (const page of Object.values(doc.pages)) {
    const other = paths.get(page.path);
    if (other) add("pages", page.id, `path ${page.path} is already used by page ${other}`);
    paths.set(page.path, page.id);
    const root = getRecord(doc.nodes, page.rootNodeId);
    if (!root) add("pages", page.id, "root node is missing");
    else if (root.pageId !== page.id || root.parentId !== null)
      add("pages", page.id, "root node does not belong to this page");
  }

  for (const node of Object.values(doc.nodes)) {
    // A style's sourceId names a node or a class; one id for both would make it ambiguous.
    if (Object.hasOwn(doc.styleSources, node.id)) add("nodes", node.id, "a class has the same id");
    const page = getRecord(doc.pages, node.pageId) ?? masterOf(doc, node);
    if (!page) {
      add("nodes", node.id, "page is missing");
      continue;
    }
    if (node.parentId === null) {
      if (page.rootNodeId !== node.id) add("nodes", node.id, "orphan: no parent and not a root");
    } else {
      const parent = getRecord(doc.nodes, node.parentId);
      if (!parent) add("nodes", node.id, "parent is missing");
      else if (parent.pageId !== node.pageId) add("nodes", node.id, "parent is on another page");
      else if (isLeafKind(parent.kind))
        add("nodes", node.id, `a ${parent.kind} node cannot have children`);
    }
    if (isLeafKind(node.kind) && node.text === undefined) add("nodes", node.id, "text is missing");
    if (node.kind === "element" && !node.tag) add("nodes", node.id, "tag is missing");
    for (const cls of node.classes) {
      if (!Object.hasOwn(doc.styleSources, cls)) add("nodes", node.id, `class ${cls} is missing`);
      // A tag source styles every element of its tag by itself; no node lists it.
      else if (doc.styleSources[cls]!.kind !== "class")
        add("nodes", node.id, `${cls} is not a class`);
    }
  }

  // Cycles: every node must reach a root by following parents.
  const safe = new Set<string>();
  for (const start of Object.values(doc.nodes)) {
    const path = new Set<string>();
    let current: string | null = start.id;
    while (current !== null && !safe.has(current)) {
      if (path.has(current)) {
        add("nodes", start.id, "cycle in parent chain");
        break;
      }
      path.add(current);
      current = getRecord(doc.nodes, current)?.parentId ?? null;
    }
    for (const id of path) safe.add(id);
  }

  for (const decl of Object.values(doc.styles)) {
    if (decl.id !== styleDeclId(decl.sourceId, decl.breakpointId, decl.state, decl.property))
      add("styles", decl.id, "id does not match its fields");
    if (!Object.hasOwn(doc.breakpoints, decl.breakpointId))
      add("styles", decl.id, "breakpoint is missing");
    if (
      !Object.hasOwn(doc.nodes, decl.sourceId) &&
      !Object.hasOwn(doc.styleSources, decl.sourceId) &&
      !variantSource(doc, decl.sourceId)
    )
      add("styles", decl.id, "style source is missing");
  }

  validateComponents(doc, add);
  validateContent(doc, add);

  return issues;
}

/**
 * The structure of the content, not its values: a file written by hand with a wrong date
 * must still open, and the editor shows what is wrong with it (`entryProblems`).
 */
function validateContent(
  doc: Document,
  add: (table: string, id: string, message: string) => void,
): void {
  const collections = doc.collections ?? {};
  for (const { id, fields } of Object.values(collections)) {
    const names = new Set<string>();
    for (const { name } of fields) {
      if (names.has(name)) add("collections", id, `field ${name} is listed twice`);
      names.add(name);
    }
  }
  const slugs = new Map<string, string>();
  for (const { id, collectionId, slug } of Object.values(doc.entries ?? {})) {
    if (!Object.hasOwn(collections, collectionId)) add("entries", id, "collection is missing");
    const place = `${collectionId}/${slug}`;
    const other = slugs.get(place);
    if (other) add("entries", id, `the slug ${slug} is already used by entry ${other}`);
    slugs.set(place, id);
  }
}

function validateComponents(
  doc: Document,
  add: (table: string, id: string, message: string) => void,
): void {
  const all = doc.components ?? {};
  for (const component of Object.values(all)) {
    const { id } = component;
    if (Object.hasOwn(doc.pages, id)) add("components", id, "a page has the same id");
    const root = getRecord(doc.nodes, component.rootNodeId);
    if (!root) add("components", id, "root node is missing");
    else if (root.pageId !== id || root.parentId !== null)
      add("components", id, "root node does not belong to this component");
    else if (children(doc, root.id).filter((node) => !isLeafKind(node.kind)).length !== 1)
      add("components", id, "a component has exactly one root element");

    const names = new Set<string>();
    for (const prop of component.props) {
      if (names.has(prop.name)) add("components", id, `prop ${prop.name} is listed twice`);
      names.add(prop.name);
    }
    const variants = new Set<string>();
    for (const variant of component.variants) {
      if (variants.has(variant.id)) add("components", id, `variant ${variant.id} is listed twice`);
      variants.add(variant.id);
    }
    const slots = new Set<string>();
    const slotNodes = new Set<string>();
    for (const slot of component.slots) {
      if (slots.has(slot.name)) add("components", id, `slot ${slot.name} is listed twice`);
      slots.add(slot.name);
      const node = getRecord(doc.nodes, slot.nodeId);
      if (!node || node.pageId !== id || node.parentId === null || isLeafKind(node.kind))
        add("components", id, `slot ${slot.name} is not an element of this component`);
      else if (slotNodes.has(node.id)) add("components", id, `two slots share an element`);
      else if (isInstanceNode(node))
        add("components", id, `slot ${slot.name} is another component, which has slots of its own`);
      slotNodes.add(slot.nodeId);
    }
  }

  for (const node of Object.values(doc.nodes)) {
    if (!isInstanceNode(node)) continue;
    const component = componentOf(doc, node);
    if (!component) {
      add("nodes", node.id, `component ${node.tag} is missing`);
      continue;
    }
    const filled = new Set<string>();
    for (const child of children(doc, node.id)) {
      const name = child.props.name;
      if (child.kind !== "slot" || typeof name !== "string")
        add("nodes", child.id, "what an instance holds must be in one of its slots");
      else if (!component.slots.some((slot) => slot.name === name))
        add("nodes", child.id, `the component has no slot ${name}`);
      else if (filled.has(name)) add("nodes", child.id, `slot ${name} is filled twice`);
      else filled.add(name);
    }
  }

  for (const id of componentCycles(doc)) add("components", id, "the component contains itself");
}
