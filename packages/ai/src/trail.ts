import { getPath, getRecord } from "@pagestead/doc";
import type { Change, Document, JsonValue } from "@pagestead/schema";

type Rec = Record<string, JsonValue>;

/** One record the assistant touched, as it left it. */
interface Touched {
  table: Change["table"];
  id: string;
  /** Written or deleted as a whole; otherwise only `paths` are the assistant's. */
  whole: boolean;
  paths: Set<string>;
  left: Rec | undefined;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && same(x[key], y[key]))
  );
}

const recordOf = (doc: Document, table: Change["table"], id: string): Rec | undefined =>
  getRecord((doc[table] ?? {}) as unknown as Record<string, Rec>, id);

const pathOf = (record: Rec | undefined, path: string) => record && getPath(record, path);

/**
 * Everything one reply changed, so that it can be taken back as one step. Other people work on
 * the site at the same time: what they did to the same things, during the reply or after it, is
 * not the assistant's to throw away, and then there is no clean way back.
 */
export class ChangeTrail {
  private readonly touched = new Map<string, Touched>();
  private readonly inverses: Change[][] = [];
  private crossed = false;

  get empty(): boolean {
    return this.inverses.length === 0;
  }

  /** Note one transaction: the document before and after it, its changes and its inverse. */
  add(before: Document, after: Document, changes: readonly Change[], inverse: Change[]): void {
    if (inverse.length === 0) return;
    for (const { table, id } of changes) {
      const known = this.touched.get(`${table}\n${id}`);
      if (known && !this.untouchedSince(known, before)) this.crossed = true;
    }
    for (const change of changes) {
      const { table, id } = change;
      const key = `${table}\n${id}`;
      const entry = this.touched.get(key) ?? {
        table,
        id,
        whole: false,
        paths: new Set<string>(),
        left: undefined,
      };
      if (change.op === "patch")
        for (const path of [...Object.keys(change.set), ...change.unset]) entry.paths.add(path);
      else entry.whole = true;
      entry.left = recordOf(after, table, id);
      this.touched.set(key, entry);
    }
    this.inverses.push(inverse);
  }

  private untouchedSince(entry: Touched, doc: Document): boolean {
    const now = recordOf(doc, entry.table, entry.id);
    if (entry.whole || !now || !entry.left) return same(entry.left, now);
    return [...entry.paths].every((path) => same(pathOf(entry.left, path), pathOf(now, path)));
  }

  /**
   * The changes that take it all back from `doc`, last step first, or undefined when somebody
   * has changed the same things since. The result still has to be validated: something new may
   * have been put inside what goes away.
   */
  takeBack(doc: Document): Change[] | undefined {
    if (this.crossed) return undefined;
    for (const entry of this.touched.values())
      if (!this.untouchedSince(entry, doc)) return undefined;
    return [...this.inverses].reverse().flat();
  }
}
