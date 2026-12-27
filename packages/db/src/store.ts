import { apply } from "@pagestead/doc";
import {
  type Change,
  Document,
  emptyDocument,
  Transaction,
  upgradeDocument,
} from "@pagestead/schema";
import type { Kysely, Selectable } from "kysely";
import type { z } from "zod";
import { StoreError } from "./errors.ts";
import { migrate } from "./migrate.ts";
import type { Tables } from "./tables.ts";

export interface StoredEntry {
  seq: number;
  tx: Transaction;
}

export interface HistoryOptions {
  /** Page size. Default 100, at most 1000. */
  limit?: number;
  /** Cursor: only entries with a lower sequence number (pass the last seq of the previous page). */
  beforeSeq?: number;
  actorId?: string;
  actorKind?: "user" | "agent" | "system";
  command?: string;
  /** Only entries with `time >= since` (milliseconds since the epoch). */
  since?: number;
  /** Only entries with `time <= until`. */
  until?: number;
}

/** Persistence for one site's working copy: snapshots plus the change log after them. */
export interface SiteStore {
  /** Latest document and sequence number, or null for a brand-new store. Rebuilds from the last snapshot plus the log after it. */
  load(): Promise<{ doc: Document; seq: number } | null>;
  /** The latest sequence number held (by the log or a snapshot), or null for a brand-new store. Cheap: does not rebuild the document. */
  head(): Promise<number | null>;
  /** Append one confirmed transaction. seq must be exactly previous + 1 (1 for a brand-new store); otherwise StoreError "sequence_gap". */
  append(entry: StoredEntry): Promise<void>;
  /**
   * Store a full snapshot at a sequence number (on first import and periodically).
   * seq may be ahead of the log (a fresh import); it may not be behind the head.
   */
  snapshot(doc: Document, seq: number): Promise<void>;
  /** The change log, newest first, for the history panel and audit. */
  history(opts?: HistoryOptions): Promise<StoredEntry[]>;
  /**
   * Drop log entries at or before the newest snapshot that is at least `keep` entries
   * behind the head (default 10,000), and the snapshots older than that one.
   * load() is unaffected. Returns the number of log entries removed.
   */
  compact(opts?: { keep?: number }): Promise<number>;
  /** Small key-value area for Engine state (e.g. the last Git commit the files were synced at). */
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  close(): Promise<void>;
}

const DEFAULT_KEEP = 10_000;
const DEFAULT_PAGE = 100;
const MAX_PAGE = 1000;

type LogRow = Selectable<Tables["log"]>;

function describe(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "invalid";
  const path = issue.path.join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new StoreError("corrupt", `${what} is not valid JSON`, { cause });
  }
}

/**
 * Validated, but returned as stored rather than as zod's output: zod drops keys it
 * does not know, and load() must give back exactly what was written.
 */
function readSnapshot(row: { seq: number; doc: string }): Document {
  const what = `snapshot at seq ${row.seq}`;
  const value = parseJson(row.doc, what);
  const parsed = Document.safeParse(value);
  if (!parsed.success)
    throw new StoreError("corrupt", `${what} is not a valid document (${describe(parsed.error)})`);
  // A snapshot written before components existed has no table for them.
  return upgradeDocument(value as Document);
}

function readEntry(row: Pick<LogRow, "seq" | "tx">): StoredEntry {
  const what = `log entry ${row.seq}`;
  const tx = parseJson(row.tx, what);
  const parsed = Transaction.safeParse(tx);
  if (!parsed.success)
    throw new StoreError(
      "corrupt",
      `${what} is not a valid transaction (${describe(parsed.error)})`,
    );
  return { seq: Number(row.seq), tx: tx as Transaction };
}

function assertSeq(seq: number, min: number, what: string): void {
  if (!Number.isSafeInteger(seq) || seq < min)
    throw new TypeError(`${what} must be an integer >= ${min}, got ${seq}`);
}

class KyselySiteStore implements SiteStore {
  private closed = false;

  constructor(private readonly db: Kysely<Tables>) {}

  private get open(): Kysely<Tables> {
    if (this.closed) throw new StoreError("closed", "the store is closed");
    return this.db;
  }

  /** Highest sequence number in the log and in the snapshots. */
  private async heads(
    db: Kysely<Tables>,
  ): Promise<{ log: number | null; snapshot: number | null }> {
    const row = await db
      .selectNoFrom((eb) => [
        eb
          .selectFrom("log")
          .select((s) => s.fn.max("seq").as("seq"))
          .as("log"),
        eb
          .selectFrom("snapshots")
          .select((s) => s.fn.max("seq").as("seq"))
          .as("snapshot"),
      ])
      .executeTakeFirstOrThrow();
    return {
      log: row.log === null ? null : Number(row.log),
      snapshot: row.snapshot === null ? null : Number(row.snapshot),
    };
  }

  private async headIn(db: Kysely<Tables>): Promise<number | null> {
    const { log, snapshot } = await this.heads(db);
    if (log === null) return snapshot;
    return snapshot === null ? log : Math.max(log, snapshot);
  }

  head(): Promise<number | null> {
    return this.headIn(this.open);
  }

  async load(): Promise<{ doc: Document; seq: number } | null> {
    // One transaction, so the snapshot and the log tail are read at the same instant.
    const { snapshot, rows } = await this.open.transaction().execute(async (trx) => {
      const snapshot = await trx
        .selectFrom("snapshots")
        .selectAll()
        .orderBy("seq", "desc")
        .limit(1)
        .executeTakeFirst();
      const rows = await trx
        .selectFrom("log")
        .select(["seq", "tx"])
        .where("seq", ">", snapshot ? snapshot.seq : -1)
        .orderBy("seq", "asc")
        .execute();
      return { snapshot, rows };
    });
    if (!snapshot && rows.length === 0) return null;

    // Without a snapshot the log is complete from the first transaction on an empty document.
    const base = snapshot ? readSnapshot(snapshot) : emptyDocument();
    let seq = snapshot ? Number(snapshot.seq) : 0;
    const changes: Change[] = [];
    for (const row of rows) {
      const entry = readEntry(row);
      if (entry.seq !== seq + 1)
        throw new StoreError(
          "corrupt",
          `log entry ${seq + 1} is missing (found ${entry.seq} after ${seq})`,
        );
      seq = entry.seq;
      for (const change of entry.tx.changes) changes.push(change);
    }
    // Applying every change in one pass equals applying each transaction in turn,
    // and copies each table once instead of once per transaction.
    return { doc: apply(base, changes), seq };
  }

  async append(entry: StoredEntry): Promise<void> {
    const db = this.open;
    assertSeq(entry.seq, 1, "seq");
    const parsed = Transaction.safeParse(entry.tx);
    if (!parsed.success)
      throw new TypeError(`transaction ${entry.seq} is not valid (${describe(parsed.error)})`);
    const { tx } = entry;
    // The transaction is stored whole, so it reads back exactly; the other columns
    // are copies of the fields history() filters on.
    const row: Tables["log"] = {
      seq: entry.seq,
      tx_id: tx.id,
      actor_kind: tx.actor.kind,
      actor_id: tx.actor.id,
      command: tx.command ?? null,
      time: tx.time,
      tx: JSON.stringify(tx),
    };
    await db.transaction().execute(async (trx) => {
      const head = (await this.headIn(trx)) ?? 0;
      if (entry.seq !== head + 1)
        throw new StoreError(
          "sequence_gap",
          `cannot append transaction ${entry.seq}: the store is at ${head}, so the next must be ${head + 1}`,
        );
      await trx.insertInto("log").values(row).execute();
    });
  }

  async snapshot(doc: Document, seq: number): Promise<void> {
    const db = this.open;
    assertSeq(seq, 0, "seq");
    // A snapshot that cannot be read back would make the store unloadable, so refuse it now.
    const parsed = Document.safeParse(doc);
    if (!parsed.success)
      throw new TypeError(
        `snapshot at seq ${seq} is not a valid document (${describe(parsed.error)})`,
      );
    const text = JSON.stringify(doc);
    await db.transaction().execute(async (trx) => {
      const head = await this.headIn(trx);
      if (head !== null && seq < head)
        throw new StoreError(
          "stale_snapshot",
          `cannot store a snapshot at seq ${seq}: the store is already at ${head}`,
        );
      const created_at = Date.now();
      await trx
        .insertInto("snapshots")
        .values({ seq, doc: text, created_at })
        .onConflict((oc) => oc.column("seq").doUpdateSet({ doc: text, created_at }))
        .execute();
    });
  }

  async history(opts: HistoryOptions = {}): Promise<StoredEntry[]> {
    const limit = Math.min(MAX_PAGE, Math.max(1, Math.trunc(opts.limit ?? DEFAULT_PAGE)));
    let query = this.open.selectFrom("log").select(["seq", "tx"]);
    if (opts.beforeSeq !== undefined) query = query.where("seq", "<", opts.beforeSeq);
    if (opts.actorId !== undefined) query = query.where("actor_id", "=", opts.actorId);
    if (opts.actorKind !== undefined) query = query.where("actor_kind", "=", opts.actorKind);
    if (opts.command !== undefined) query = query.where("command", "=", opts.command);
    if (opts.since !== undefined) query = query.where("time", ">=", opts.since);
    if (opts.until !== undefined) query = query.where("time", "<=", opts.until);
    const rows = await query.orderBy("seq", "desc").limit(limit).execute();
    return rows.map(readEntry);
  }

  async compact(opts: { keep?: number } = {}): Promise<number> {
    const keep = Math.max(0, Math.trunc(opts.keep ?? DEFAULT_KEEP));
    return this.open.transaction().execute(async (trx) => {
      const head = await this.headIn(trx);
      const snapshots = (
        await trx.selectFrom("snapshots").select("seq").orderBy("seq", "asc").execute()
      ).map((row) => Number(row.seq));
      // No snapshot: the log is the only copy of the document.
      if (head === null || snapshots.length === 0) return 0;
      const cut = snapshots.findLast((seq) => seq <= head - keep);
      if (cut === undefined) return 0;
      // load() reads the latest snapshot, which is at or after the cut, and the log after
      // it. Snapshots before the cut can never be a cut point again: dead weight.
      await trx.deleteFrom("snapshots").where("seq", "<", cut).execute();
      const result = await trx.deleteFrom("log").where("seq", "<=", cut).executeTakeFirst();
      return Number(result.numDeletedRows);
    });
  }

  async getMeta(key: string): Promise<string | null> {
    const row = await this.open
      .selectFrom("meta")
      .select("value")
      .where("key", "=", key)
      .executeTakeFirst();
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.open
      .insertInto("meta")
      .values({ key, value })
      .onConflict((oc) => oc.column("key").doUpdateSet({ value }))
      .execute();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.db.destroy();
  }
}

/**
 * A store on any Kysely database: the dialect-neutral half. Migrates on open.
 * Takes ownership of `db` (close() destroys it; so does a failed open).
 */
export async function createSiteStore(db: Kysely<Tables>): Promise<SiteStore> {
  try {
    await migrate(db);
  } catch (error) {
    await db.destroy().catch(() => {});
    throw error;
  }
  return new KyselySiteStore(db);
}
