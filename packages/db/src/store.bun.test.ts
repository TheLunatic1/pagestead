/// <reference types="bun" />
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFile, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { apply } from "@pagestead/doc";
import { type Document, emptyDocument, type Transaction } from "@pagestead/schema";
import * as fc from "fast-check";
import { Kysely, sql } from "kysely";
import { bunSqliteDialect } from "./dialects/sqlite-bun.ts";
import {
  createSiteStore,
  migrate,
  migrations,
  openSiteStore,
  type SiteStore,
  StoreError,
  type Tables,
} from "./index.ts";
import { principals, registry, seedDoc, styleTx, tempDir } from "./test-helpers.ts";

let tmp: Awaited<ReturnType<typeof tempDir>>;
let counter = 0;
const file = () => join(tmp.dir, `site ${counter++}`, ".cms", "site.db");

beforeAll(async () => {
  tmp = await tempDir();
});
afterAll(() => tmp.remove());

async function rejection(promise: Promise<unknown>): Promise<StoreError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StoreError);
  return error as StoreError;
}

/** Append `count` style edits starting from `doc` at `seq`; returns the resulting document. */
async function fill(
  store: SiteStore,
  doc: Document,
  seq: number,
  count: number,
): Promise<{ doc: Document; txs: Transaction[] }> {
  const txs: Transaction[] = [];
  for (let i = 1; i <= count; i++) {
    const tx = styleTx(doc, seq + i, principals[(seq + i) % principals.length]!.actor);
    await store.append({ seq: seq + i, tx });
    doc = apply(doc, tx.changes);
    txs.push(tx);
  }
  return { doc, txs };
}

describe("load", () => {
  test("a brand-new store loads null", async () => {
    const store = await openSiteStore(":memory:");
    expect(await store.load()).toBeNull();
    expect(await store.head()).toBeNull();
    expect(await store.history()).toEqual([]);
    await store.close();
  });

  test("a log without a snapshot replays onto the empty document", async () => {
    const store = await openSiteStore(":memory:");
    const result = registry.execute(
      "page.create",
      { path: "/", title: "Home" },
      { doc: emptyDocument(), actor: principals[0]!.actor, permissions: "*" },
    );
    await store.append({ seq: 1, tx: result.transaction });
    expect(await store.load()).toEqual({ doc: result.doc, seq: 1 });
    await store.close();
  });

  test("snapshot plus log tail equals the full log equals applying in memory", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 25 }),
        fc.array(fc.nat(25), { maxLength: 4 }),
        async (count, snapshotPoints) => {
          const full = await openSiteStore(":memory:");
          const snapped = await openSiteStore(":memory:");
          const seed = seedDoc();
          await full.snapshot(seed, 0);
          await snapped.snapshot(seed, 0);
          let doc = seed;
          for (let seq = 1; seq <= count; seq++) {
            const tx = styleTx(doc, seq);
            doc = apply(doc, tx.changes);
            await full.append({ seq, tx });
            await snapped.append({ seq, tx });
            if (snapshotPoints.includes(seq)) await snapped.snapshot(doc, seq);
          }
          const expected = { doc, seq: count };
          expect(await full.load()).toEqual(expected);
          expect(await snapped.load()).toEqual(expected);
          await full.close();
          await snapped.close();
        },
      ),
      { numRuns: 40 },
    );
  });

  test("reads back exactly what was written, including keys zod does not know", async () => {
    const store = await openSiteStore(":memory:");
    const doc = seedDoc();
    const root = Object.values(doc.pages)[0]!.rootNodeId;
    const tx: Transaction = {
      id: "t1",
      actor: { kind: "user", id: "u", name: "lone \ud800 surrogate \u0000" },
      time: 1700000000000.5,
      changes: [
        { op: "patch", table: "nodes", id: root, set: { "props.x": [1, { a: null }] }, unset: [] },
      ],
    };
    await store.snapshot(doc, 0);
    await store.append({ seq: 1, tx });
    expect(await store.load()).toEqual({ doc: apply(doc, tx.changes), seq: 1 });
    expect(await store.history()).toStrictEqual([{ seq: 1, tx }]);
    await store.close();
  });
});

describe("append and snapshot", () => {
  test("rejects a sequence gap, a repeat, and going backwards", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await store.snapshot(seed, 0);
    const tx = styleTx(seed, 1);
    expect((await rejection(store.append({ seq: 2, tx }))).code).toBe("sequence_gap");
    await store.append({ seq: 1, tx });
    expect((await rejection(store.append({ seq: 1, tx }))).code).toBe("sequence_gap");
    expect((await rejection(store.append({ seq: 3, tx }))).code).toBe("sequence_gap");
    await store.append({ seq: 2, tx });
    // Nothing from the rejected calls was written.
    expect((await store.history()).map((e) => e.seq)).toEqual([2, 1]);
    await store.close();
  });

  test("a brand-new store only accepts seq 1", async () => {
    const store = await openSiteStore(":memory:");
    const tx = styleTx(seedDoc(), 1);
    expect((await rejection(store.append({ seq: 5, tx }))).code).toBe("sequence_gap");
    expect(await store.load()).toBeNull();
    await store.close();
  });

  test("a snapshot ahead of the log moves the head; one behind it is refused", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await store.snapshot(seed, 0);
    const { doc } = await fill(store, seed, 0, 3);
    // A fresh import from files jumps ahead of the log.
    await store.snapshot(seed, 10);
    expect(await store.head()).toBe(10);
    expect(await store.load()).toEqual({ doc: seed, seq: 10 });
    expect((await rejection(store.snapshot(doc, 3))).code).toBe("stale_snapshot");
    expect((await rejection(store.append({ seq: 4, tx: styleTx(seed, 4) }))).code).toBe(
      "sequence_gap",
    );
    await store.append({ seq: 11, tx: styleTx(seed, 11) });
    expect((await store.load())?.seq).toBe(11);
    // Replacing the snapshot at the head is allowed.
    await store.snapshot(apply(seed, styleTx(seed, 11).changes), 11);
    await store.close();
  });

  test("refuses to write what could not be read back", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await expect(
      store.append({ seq: 1, tx: { ...styleTx(seed, 1), time: Number.NaN } }),
    ).rejects.toThrow(TypeError);
    await expect(store.snapshot({ ...seed, version: 2 } as unknown as Document, 0)).rejects.toThrow(
      TypeError,
    );
    await expect(store.append({ seq: 1.5, tx: styleTx(seed, 1) })).rejects.toThrow(TypeError);
    expect(await store.load()).toBeNull();
    await store.close();
  });

  test("concurrent calls are serialized, not interleaved", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    let doc = seed;
    const pending: Promise<unknown>[] = [store.snapshot(seed, 0)];
    for (let seq = 1; seq <= 50; seq++) {
      const tx = styleTx(doc, seq);
      doc = apply(doc, tx.changes);
      pending.push(store.append({ seq, tx }));
      if (seq % 10 === 0) pending.push(store.snapshot(doc, seq), store.history(), store.load());
    }
    await Promise.all(pending);
    expect(await store.load()).toEqual({ doc, seq: 50 });
    await store.close();
  });
});

describe("history", () => {
  test("filters and paginates, newest first", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await store.snapshot(seed, 0);
    const { txs } = await fill(store, seed, 0, 40);
    // Sequence n was made by principals[n % 4] at time 1000 + n.
    const all = txs.map((tx, i) => ({ seq: i + 1, tx })).reverse();

    expect(await store.history()).toEqual(all);
    expect(await store.history({ limit: 7 })).toEqual(all.slice(0, 7));

    const pages: number[] = [];
    let cursor: number | undefined;
    for (;;) {
      const page = await store.history({ limit: 9, beforeSeq: cursor });
      if (page.length === 0) break;
      pages.push(...page.map((e) => e.seq));
      cursor = page.at(-1)!.seq;
    }
    expect(pages).toEqual(all.map((e) => e.seq));

    expect(await store.history({ actorId: "bob" })).toEqual(
      all.filter((e) => e.tx.actor.id === "bob"),
    );
    expect(await store.history({ actorKind: "agent" })).toEqual(
      all.filter((e) => e.tx.actor.kind === "agent"),
    );
    expect((await store.history({ actorKind: "user" })).length).toBe(20);
    expect(
      await store.history({ actorKind: "user", actorId: "ada", beforeSeq: 21, limit: 2 }),
    ).toEqual(all.filter((e) => e.tx.actor.id === "ada" && e.seq < 21).slice(0, 2));
    expect(await store.history({ command: "style.set", limit: 1000 })).toEqual(all);
    expect(await store.history({ command: "node.remove" })).toEqual([]);
    expect((await store.history({ since: 1010, until: 1015 })).map((e) => e.seq)).toEqual([
      15, 14, 13, 12, 11, 10,
    ]);
    await store.close();
  });

  test("the filter queries use their indexes", async () => {
    const path = file();
    const store = await openSiteStore(path);
    const raw = new Database(path);
    const plan = (where: string) =>
      (
        raw
          .query(
            `explain query plan select seq, tx from log where ${where} order by seq desc limit 5`,
          )
          .all() as { detail: string }[]
      )
        .map((row) => row.detail)
        .join("; ");
    expect(plan("actor_id = 'a'")).toContain("log_actor_id");
    expect(plan("actor_kind = 'user'")).toContain("log_actor_kind");
    expect(plan("command = 'x'")).toContain("log_command");
    expect(plan("actor_id = 'a'")).not.toContain("TEMP B-TREE");
    raw.close();
    await store.close();
  });
});

describe("compact", () => {
  test("drops the log up to the newest old-enough snapshot and keeps load() exact", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await store.snapshot(seed, 0);
    let doc = seed;
    for (const upTo of [10, 20, 30]) {
      doc = (await fill(store, doc, upTo - 10, 10)).doc;
      await store.snapshot(doc, upTo);
    }
    doc = (await fill(store, doc, 30, 5)).doc;

    // Nothing is at least 100 entries old.
    expect(await store.compact({ keep: 100 })).toBe(0);
    expect((await store.history({ limit: 1000 })).length).toBe(35);

    // Head 35, keep 12: the newest snapshot at or before 23 is the one at 20.
    expect(await store.compact({ keep: 12 })).toBe(20);
    expect((await store.history({ limit: 1000 })).map((e) => e.seq).at(-1)).toBe(21);
    expect(await store.load()).toEqual({ doc, seq: 35 });
    expect(await store.compact({ keep: 12 })).toBe(0);

    expect(await store.compact({ keep: 0 })).toBe(10);
    expect((await store.history({ limit: 1000 })).map((e) => e.seq)).toEqual([35, 34, 33, 32, 31]);
    expect(await store.load()).toEqual({ doc, seq: 35 });

    // Appending still works after compaction.
    doc = (await fill(store, doc, 35, 2)).doc;
    expect(await store.load()).toEqual({ doc, seq: 37 });
    await store.close();
  });

  test("never removes anything from a store that has no snapshot", async () => {
    const store = await openSiteStore(":memory:");
    const first = registry.execute(
      "page.create",
      { path: "/", title: "Home" },
      { doc: emptyDocument(), actor: principals[0]!.actor, permissions: "*" },
    );
    await store.append({ seq: 1, tx: first.transaction });
    const { doc } = await fill(store, first.doc, 1, 5);
    expect(await store.compact({ keep: 0 })).toBe(0);
    expect(await store.load()).toEqual({ doc, seq: 6 });
    await store.close();
  });

  test("removes the snapshots older than the cut", async () => {
    const path = file();
    const store = await openSiteStore(path);
    const seed = seedDoc();
    await store.snapshot(seed, 0);
    let doc = seed;
    for (let upTo = 5; upTo <= 40; upTo += 5) {
      doc = (await fill(store, doc, upTo - 5, 5)).doc;
      await store.snapshot(doc, upTo);
    }
    await store.compact({ keep: 18 });
    const raw = new Database(path);
    const seqs = (
      raw.query("select seq from snapshots order by seq").all() as { seq: number }[]
    ).map((row) => row.seq);
    raw.close();
    expect(seqs).toEqual([20, 25, 30, 35, 40]);
    expect(await store.load()).toEqual({ doc, seq: 40 });
    await store.close();
  });
});

describe("meta", () => {
  test("round-trips and overwrites", async () => {
    const path = file();
    let store = await openSiteStore(path);
    expect(await store.getMeta("git.head")).toBeNull();
    await store.setMeta("git.head", "abc123");
    await store.setMeta("other", "");
    await store.setMeta("git.head", "def456 \u{1F600} 'quoted'");
    expect(await store.getMeta("git.head")).toBe("def456 \u{1F600} 'quoted'");
    expect(await store.getMeta("other")).toBe("");
    await store.close();
    store = await openSiteStore(path);
    expect(await store.getMeta("git.head")).toBe("def456 \u{1F600} 'quoted'");
    await store.close();
  });
});

describe("files", () => {
  test("reopens a file-backed database in a directory whose path contains a space", async () => {
    const path = file();
    expect(path).toContain(" ");
    const seed = seedDoc();
    let store = await openSiteStore(path);
    await store.snapshot(seed, 0);
    const first = await fill(store, seed, 0, 12);
    await store.close();
    expect((await stat(path)).isFile()).toBe(true);

    store = await openSiteStore(path);
    expect(await store.load()).toEqual({ doc: first.doc, seq: 12 });
    const second = await fill(store, first.doc, 12, 3);
    await store.close();

    store = await openSiteStore(path);
    expect(await store.load()).toEqual({ doc: second.doc, seq: 15 });
    await store.close();
  });

  test("applies the pragmas of a local working database", async () => {
    const db = new Kysely<Tables>({ dialect: bunSqliteDialect(join(tmp.dir, "pragma.db")) });
    const pragma = async (name: string) =>
      Object.values(
        (await sql.raw<Record<string, unknown>>(`pragma ${name}`).execute(db)).rows[0]!,
      )[0];
    expect(await pragma("journal_mode")).toBe("wal");
    expect(await pragma("synchronous")).toBe(1);
    expect(await pragma("foreign_keys")).toBe(1);
    expect(await pragma("busy_timeout")).toBe(5000);
    await db.destroy();
  });

  test("a closed store refuses further use", async () => {
    const store = await openSiteStore(":memory:");
    await store.close();
    await store.close();
    expect((await rejection(store.load())).code).toBe("closed");
    expect((await rejection(store.setMeta("a", "b"))).code).toBe("closed");
  });

  test("a torn final write loses at most the tail, never the store", async () => {
    const path = file();
    const seed = seedDoc();
    const store = await openSiteStore(path);
    await store.snapshot(seed, 0);
    const docs = [seed];
    for (let seq = 1; seq <= 30; seq++) {
      docs.push((await fill(store, docs[seq - 1]!, seq - 1, 1)).doc);
      if (seq === 15) await store.snapshot(docs[seq]!, seq);
    }
    // The store is still open, as after a crash: the latest commits live in the
    // write-ahead log. Copy the files as a crash would leave them, cutting the WAL short.
    const wal = await readFile(`${path}-wal`);
    expect(wal.length).toBeGreaterThan(0);
    const loaded: number[] = [];
    for (const cut of [1, 100, 2000, Math.floor(wal.length / 2), wal.length - 7, wal.length]) {
      const copy = file();
      await openSiteStore(copy).then((s) => s.close());
      await copyFile(path, copy);
      await writeFile(`${copy}-wal`, wal.subarray(0, Math.max(0, wal.length - cut)));
      const crashed = await openSiteStore(copy);
      const state = await crashed.load();
      await crashed.close();
      // Whatever survived is a prefix of what was written, and exactly right for its seq.
      const seq = state?.seq ?? -1;
      if (state) expect(state.doc).toEqual(docs[seq]!);
      loaded.push(seq);
    }
    expect(loaded[0]).toBe(29);
    expect(Math.max(...loaded)).toBeLessThan(30);
    await store.close();
  });
});

describe("migrations", () => {
  test("are idempotent on reopen", async () => {
    const path = file();
    const seed = seedDoc();
    let store = await openSiteStore(path);
    await store.snapshot(seed, 0);
    await store.close();
    for (let i = 0; i < 3; i++) {
      store = await openSiteStore(path);
      expect(await store.load()).toEqual({ doc: seed, seq: 0 });
      await store.close();
    }
    const raw = new Database(path);
    expect(raw.query("select version, name from schema_migrations").all()).toEqual(
      migrations.map((m, i) => ({ version: i + 1, name: m.name })),
    );
    raw.close();
  });

  test("apply only what is pending, each exactly once, and roll back as a whole", async () => {
    const db = new Kysely<Tables>({ dialect: bunSqliteDialect(":memory:") });
    const ran: string[] = [];
    const step = (name: string, fail = false) => ({
      name,
      async up(trx: Kysely<any>) {
        ran.push(name);
        await trx.schema.createTable(name).addColumn("a", "integer").execute();
        if (fail) throw new Error("boom");
      },
    });
    expect(await migrate(db, [step("one")])).toEqual([1]);
    expect(await migrate(db, [step("one")])).toEqual([]);
    await expect(migrate(db, [step("one"), step("two"), step("three", true)])).rejects.toThrow(
      "boom",
    );
    // The failed run left nothing behind, not even the migration that succeeded before it.
    const tables = async () => (await db.introspection.getTables()).map((t) => t.name).sort();
    expect(await tables()).toEqual(["one", "schema_migrations"]);
    expect(await migrate(db, [step("one"), step("two")])).toEqual([2]);
    expect(await tables()).toEqual(["one", "schema_migrations", "two"]);
    expect(ran).toEqual(["one", "two", "three", "two"]);
    await db.destroy();
  });

  test("refuses a database with a newer schema, and leaves it untouched", async () => {
    const path = file();
    const seed = seedDoc();
    const store = await openSiteStore(path);
    await store.snapshot(seed, 0);
    await store.close();

    const future = migrations.length + 1;
    let raw = new Database(path);
    raw.run("insert into schema_migrations (version, name, applied_at) values (?, 'future', 0)", [
      future,
    ]);
    raw.close();

    const error = await rejection(openSiteStore(path));
    expect(error.code).toBe("newer_schema");
    expect(error.message).toContain(`schema version ${future}`);

    raw = new Database(path);
    expect(raw.query("select count(*) as n from schema_migrations").get()).toEqual({
      n: migrations.length + 1,
    });
    expect(raw.query("select count(*) as n from snapshots").get()).toEqual({ n: 1 });
    raw.close();
  });
});

describe("corruption", () => {
  async function corrupted(statement: string): Promise<SiteStore> {
    const path = file();
    const seed = seedDoc();
    const store = await openSiteStore(path);
    await store.snapshot(seed, 0);
    const { doc } = await fill(store, seed, 0, 4);
    await store.snapshot(doc, 4);
    await fill(store, doc, 4, 4);
    await store.close();
    const raw = new Database(path);
    raw.run(statement);
    raw.close();
    return openSiteStore(path);
  }

  const cases: [name: string, statement: string, message: string, history: boolean][] = [
    [
      "a log row that is not JSON",
      "update log set tx = '{\"id\":' where seq = 6",
      "log entry 6 is not valid JSON",
      true,
    ],
    [
      "a log row that is not a transaction",
      `update log set tx = '{"id":"x","actor":{"kind":"robot","id":"r"},"time":1,"changes":[]}' where seq = 7`,
      "log entry 7 is not a valid transaction (actor.kind",
      true,
    ],
    ["a missing log row", "delete from log where seq = 6", "log entry 6 is missing", false],
    [
      "a snapshot that is not JSON",
      "update snapshots set doc = 'nope' where seq = 4",
      "snapshot at seq 4 is not valid JSON",
      false,
    ],
    [
      "a snapshot that is not a document",
      `update snapshots set doc = '{"version":1,"pages":{}}' where seq = 4`,
      "snapshot at seq 4 is not a valid document (site",
      false,
    ],
  ];
  for (const [name, statement, message, history] of cases) {
    test(`load() names ${name}`, async () => {
      const store = await corrupted(statement);
      const error = await rejection(store.load());
      expect(error.code).toBe("corrupt");
      expect(error.message).toContain(message);
      if (history) expect((await rejection(store.history())).message).toContain(message);
      await store.close();
    });
  }

  test("damage before the latest snapshot does not stop load()", async () => {
    const store = await corrupted("update log set tx = 'garbage' where seq = 2");
    expect((await store.load())?.seq).toBe(8);
    await store.close();
  });
});

describe("dialect neutrality", () => {
  test("createSiteStore works on any Kysely database", async () => {
    const store = await createSiteStore(
      new Kysely<Tables>({ dialect: bunSqliteDialect(":memory:") }),
    );
    await store.setMeta("k", "v");
    expect(await store.getMeta("k")).toBe("v");
    await store.close();
  });
});
