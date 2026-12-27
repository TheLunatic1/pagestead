import type { Change, Document, JsonValue, TableName } from "@pagestead/schema";

type Rec = Record<string, JsonValue>;
type Table = Record<string, Rec>;

function splitPath(path: string): [string, string | undefined] {
  const dot = path.indexOf(".");
  return dot === -1 ? [path, undefined] : [path.slice(0, dot), path.slice(dot + 1)];
}

function isMap(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The record with this id, or undefined. Use it wherever the id comes from outside
 * (a request, a file, another record): a plain `table[id]` would answer with an inherited
 * member for an id such as "constructor".
 */
export function getRecord<T>(table: Record<string, T>, id: string): T | undefined {
  return Object.hasOwn(table, id) ? table[id] : undefined;
}

// Assignment to "__proto__" would replace the prototype instead of adding a key.
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__")
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  else target[key] = value;
}

/** Read the value at a patch path, or undefined when absent. */
export function getPath(record: Rec, path: string): JsonValue | undefined {
  const [field, key] = splitPath(path);
  const value = getRecord(record, field);
  if (key === undefined) return value;
  return isMap(value) ? getRecord(value, key) : undefined;
}

function setPath(record: Rec, path: string, value: JsonValue): void {
  const [field, key] = splitPath(path);
  if (key === undefined) {
    setOwn(record, field, value);
    return;
  }
  const current = getRecord(record, field);
  const next: Rec = { ...(isMap(current) ? current : {}) };
  setOwn(next, key, value);
  setOwn(record, field, next);
}

function unsetPath(record: Rec, path: string): void {
  const [field, key] = splitPath(path);
  if (key === undefined) {
    delete record[field];
    return;
  }
  const current = getRecord(record, field);
  if (!isMap(current) || !Object.hasOwn(current, key)) return;
  const next = { ...current };
  delete next[key];
  setOwn(record, field, next);
}

/** A copy-on-write view of a document: tables are cloned the first time they are written. */
class Draft {
  readonly doc: Document;
  private readonly copied = new Set<TableName>();

  constructor(base: Document) {
    this.doc = { ...base };
  }

  read(table: TableName): Table {
    return (this.doc[table] ?? {}) as unknown as Table;
  }

  write(table: TableName): Table {
    if (!this.copied.has(table)) {
      (this.doc as Record<TableName, unknown>)[table] = { ...this.doc[table] };
      this.copied.add(table);
    }
    return this.doc[table] as unknown as Table;
  }

  apply(change: Change): void {
    switch (change.op) {
      case "put":
        setOwn(this.write(change.table), change.id, change.value);
        return;
      case "del":
        if (Object.hasOwn(this.read(change.table), change.id))
          delete this.write(change.table)[change.id];
        return;
      case "patch": {
        const existing = getRecord(this.read(change.table), change.id);
        if (!existing) return;
        const next: Rec = { ...existing };
        for (const [path, value] of Object.entries(change.set)) setPath(next, path, value);
        for (const path of change.unset) unsetPath(next, path);
        setOwn(this.write(change.table), change.id, next);
        return;
      }
    }
  }

  /** The change that undoes `change` against the current state, if it has any effect. */
  inverse(change: Change): Change | undefined {
    const existing = getRecord(this.read(change.table), change.id);
    switch (change.op) {
      case "put":
        return existing
          ? { op: "put", table: change.table, id: change.id, value: existing }
          : { op: "del", table: change.table, id: change.id };
      case "del":
        return existing
          ? { op: "put", table: change.table, id: change.id, value: existing }
          : undefined;
      case "patch": {
        if (!existing) return undefined;
        const set: Rec = {};
        const unset: string[] = [];
        for (const path of [...Object.keys(change.set), ...change.unset]) {
          const before = getPath(existing, path);
          if (before === undefined) {
            if (!unset.includes(path)) unset.push(path);
          } else set[path] = before;
        }
        return { op: "patch", table: change.table, id: change.id, set, unset };
      }
    }
  }
}

/** Apply changes in order. Never throws; the input document is not modified. */
export function apply(doc: Document, changes: readonly Change[]): Document {
  if (changes.length === 0) return doc;
  const draft = new Draft(doc);
  for (const change of changes) draft.apply(change);
  return draft.doc;
}

/**
 * The changes that undo `changes` when applied to `apply(doc, changes)`.
 * Compute this before applying.
 */
export function invert(doc: Document, changes: readonly Change[]): Change[] {
  const draft = new Draft(doc);
  const inverse: Change[] = [];
  for (const change of changes) {
    const undo = draft.inverse(change);
    if (undo) inverse.unshift(undo);
    draft.apply(change);
  }
  return inverse;
}
