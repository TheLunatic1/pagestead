import type { Change, Document, JsonValue, TableName } from "@pagestead/schema";

type Rec = Record<string, JsonValue>;
type Patch = Extract<Change, { op: "patch" }>;

function isMap(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function equal(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  // Object.is, so that 0 and -0 count as different and the result is exact.
  if (a === b || Object.is(a, b)) return typeof a !== "number" || Object.is(a, b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => equal(item, b[i]));
  }
  if (!isMap(a) || !isMap(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

/** The patch that turns `from` into `to`, or undefined when only a put can. */
function patchOf(table: TableName, id: string, from: Rec, to: Rec): Patch | undefined {
  const set: Rec = {};
  const unset: string[] = [];
  const put = (path: string, value: JsonValue) =>
    Object.defineProperty(set, path, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });

  for (const field of new Set([...Object.keys(from), ...Object.keys(to)])) {
    // A patch path splits at its first dot, so such a field name cannot be addressed.
    if (field.includes(".")) return undefined;
    const before = Object.hasOwn(from, field) ? from[field] : undefined;
    const after = Object.hasOwn(to, field) ? to[field] : undefined;
    if (after === undefined) {
      if (Object.hasOwn(from, field)) unset.push(field);
      continue;
    }
    if (before !== undefined && equal(before, after)) continue;
    if (!isMap(before) || !isMap(after)) {
      put(field, after);
      continue;
    }
    // Map fields (props, bindings, meta, modes, settings) change one entry at a time, so two
    // people editing different entries do not overwrite each other.
    for (const key of Object.keys(before))
      if (!Object.hasOwn(after, key)) unset.push(`${field}.${key}`);
    for (const key of Object.keys(after))
      if (!Object.hasOwn(before, key) || !equal(before[key], after[key]))
        put(`${field}.${key}`, after[key]!);
  }
  return { op: "patch", table, id, set, unset };
}

/** Distance of each node from its root, to order inserts and deletes of whole subtrees. */
function depths(nodes: Document["nodes"]): (id: string) => number {
  const memo = new Map<string, number>();
  return (id) => {
    const chain: string[] = [];
    let depth = 0;
    for (let at: string | null = id; at !== null; ) {
      const known = memo.get(at);
      if (known !== undefined) {
        depth = known + 1;
        break;
      }
      if (chain.includes(at)) break;
      chain.push(at);
      at = Object.hasOwn(nodes, at) ? (nodes[at]?.parentId ?? null) : null;
    }
    for (let i = chain.length - 1; i >= 0; i--) memo.set(chain[i]!, depth++);
    return memo.get(id) ?? 0;
  };
}

// Things other records point at come first when adding and last when removing.
const ADD_ORDER: TableName[] = [
  "site",
  "breakpoints",
  "tokens",
  "styleSources",
  "nodes",
  "components",
  "collections",
  "entries",
  "pages",
  "styles",
];

/**
 * The smallest list of changes with `apply(from, diff(from, to))` deep-equal to `to`:
 * a put for each new record, a del for each missing one, and for a record on both sides
 * one patch naming only the fields and map entries that differ.
 */
export function diff(from: Document, to: Document): Change[] {
  const adds: Change[] = [];
  const dels: Change[] = [];
  for (const table of ADD_ORDER) {
    // A document saved before a table existed has none: an empty one.
    const before = (from[table] ?? {}) as unknown as Record<string, Rec>;
    const after = (to[table] ?? {}) as unknown as Record<string, Rec>;
    if (before === after) continue;

    let added = Object.keys(after).filter((id) => !Object.hasOwn(before, id));
    let removed = Object.keys(before).filter((id) => !Object.hasOwn(after, id));
    if (table === "nodes") {
      // Parents before children on the way in, children before parents on the way out,
      // so the tree is whole after every single change.
      const inDepth = depths(to.nodes);
      const outDepth = depths(from.nodes);
      added = added.sort((a, b) => inDepth(a) - inDepth(b));
      removed = removed.sort((a, b) => outDepth(b) - outDepth(a));
    }
    for (const id of added) adds.push({ op: "put", table, id, value: after[id]! });
    for (const id of Object.keys(after)) {
      if (!Object.hasOwn(before, id) || before[id] === after[id]) continue;
      const patch = patchOf(table, id, before[id]!, after[id]!);
      if (!patch) adds.push({ op: "put", table, id, value: after[id]! });
      else if (Object.keys(patch.set).length + patch.unset.length > 0) adds.push(patch);
    }
    dels.unshift(...removed.map((id): Change => ({ op: "del", table, id })));
  }
  return [...adds, ...dels];
}
