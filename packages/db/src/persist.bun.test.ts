/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { apply } from "@pagestead/doc";
import { DocServer } from "@pagestead/sync";
import * as fc from "fast-check";
import { openSiteStore, persist, type SiteStore, StoreError } from "./index.ts";
import {
  admin,
  type Op,
  opArb,
  registry,
  runOp,
  seedDoc,
  styleTx,
  tempDir,
} from "./test-helpers.ts";

let tmp: Awaited<ReturnType<typeof tempDir>>;
let counter = 0;
const file = () => join(tmp.dir, `site ${counter++}`, ".cms", "site.db");

beforeAll(async () => {
  tmp = await tempDir();
});
afterAll(() => tmp.remove());

const rootOf = (server: DocServer) => Object.values(server.doc.pages)[0]!.rootNodeId;
const edit = (server: DocServer, n: number) =>
  server.execute(admin, "style.set", {
    sourceId: rootOf(server),
    declarations: { "--n": String(n) },
  });

/** A store whose chosen calls fail, to see how persist() reacts. */
function failing(
  store: SiteStore,
  shouldFail: (method: "append" | "snapshot", seq: number) => boolean,
) {
  return {
    ...store,
    load: () => store.load(),
    head: () => store.head(),
    append(entry: Parameters<SiteStore["append"]>[0]) {
      if (shouldFail("append", entry.seq))
        return Promise.reject(new Error(`disk full at ${entry.seq}`));
      return store.append(entry);
    },
    snapshot(doc: Parameters<SiteStore["snapshot"]>[0], seq: number) {
      if (shouldFail("snapshot", seq))
        return Promise.reject(new Error(`disk full at snapshot ${seq}`));
      return store.snapshot(doc, seq);
    },
    history: (opts?: Parameters<SiteStore["history"]>[0]) => store.history(opts),
    compact: (opts?: Parameters<SiteStore["compact"]>[0]) => store.compact(opts),
    getMeta: (key: string) => store.getMeta(key),
    setMeta: (key: string, value: string) => store.setMeta(key, value),
    close: () => store.close(),
  } satisfies SiteStore;
}

type Step =
  | { kind: "op"; op: Op }
  | { kind: "compact"; keep: number }
  | { kind: "flush" }
  | { kind: "restart" };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 12, arbitrary: opArb.map((op) => ({ kind: "op" as const, op })) },
  { weight: 2, arbitrary: fc.nat(12).map((keep) => ({ kind: "compact" as const, keep })) },
  { weight: 1, arbitrary: fc.constant({ kind: "flush" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "restart" as const }) },
);

describe("persist", () => {
  test("property: a freshly opened store loads exactly the server's document", async () => {
    let transactions = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepArb, { maxLength: 80, size: "max" }),
        fc.integer({ min: 1, max: 9 }),
        fc.boolean(),
        async (steps, snapshotEvery, seeded) => {
          const path = file();
          const errors: unknown[] = [];
          const onError = (e: unknown) => errors.push(e);
          let store = await openSiteStore(path);
          // Either the Engine imported a site first, or it starts from nothing.
          let server = seeded
            ? new DocServer(registry, seedDoc())
            : new DocServer(
                registry,
                registry.execute(
                  "page.create",
                  { path: "/start" },
                  { doc: seedDoc(), actor: admin.actor, permissions: "*" },
                ).doc,
                7,
              );
          let persister = persist(server, store, { snapshotEvery, onError });
          // Compactions run while writes are still queued; they must not disturb them.
          const background: Promise<unknown>[] = [];

          for (const step of steps) {
            if (step.kind === "op") {
              if (runOp(server, step.op)) transactions++;
            } else if (step.kind === "compact") background.push(store.compact({ keep: step.keep }));
            else if (step.kind === "flush") await persister.flush();
            else {
              // The Engine stops and starts again from what is on disk.
              await persister.stop();
              await Promise.all(background);
              await store.close();
              store = await openSiteStore(path);
              const state = await store.load();
              expect(state).toEqual({ doc: server.doc, seq: server.seq });
              server = new DocServer(registry, state!.doc, state!.seq);
              persister = persist(server, store, { snapshotEvery, onError });
            }
          }
          await persister.flush();
          await Promise.all(background);

          // A second connection to the same file, while the first is still open.
          const fresh = await openSiteStore(path);
          const loaded = await fresh.load();
          expect(loaded).toEqual({ doc: server.doc, seq: server.seq });
          // What is left of the log is unbroken and ends at the head.
          const seqs = (await fresh.history({ limit: 1000 })).map((e) => e.seq);
          expect(seqs).toEqual(seqs.map((_, i) => (seqs[0] ?? 0) - i));
          if (seqs.length > 0) expect(seqs[0]).toBe(server.seq);
          expect(errors).toEqual([]);
          await fresh.close();
          await persister.stop();
          await store.close();
        },
      ),
      { numRuns: 60 },
    );
    // The generator must actually exercise the store, not just produce rejected commands.
    expect(transactions).toBeGreaterThan(500);
  }, 120_000);

  test("keeps order under a burst of 1,000 synchronous transactions", async () => {
    const path = file();
    const store = await openSiteStore(path);
    const server = new DocServer(registry, seedDoc());
    const appended: number[] = [];
    const recording = failing(store, (method, seq) => {
      if (method === "append") appended.push(seq);
      return false;
    });
    const persister = persist(server, recording, { snapshotEvery: 64 });
    const ids: string[] = [];
    for (let n = 1; n <= 1000; n++) ids.push(edit(server, n).tx.id);
    // Nothing has been awaited yet: every write is still queued behind the first.
    expect(appended.length).toBeLessThan(1000);
    await persister.flush();
    expect(appended).toEqual(Array.from({ length: 1000 }, (_, i) => i + 1));

    const fresh = await openSiteStore(path);
    expect(await fresh.load()).toEqual({ doc: server.doc, seq: 1000 });
    const log = await fresh.history({ limit: 1000 });
    expect(log.map((e) => e.seq)).toEqual(Array.from({ length: 1000 }, (_, i) => 1000 - i));
    expect(log.map((e) => e.tx.id)).toEqual(ids.reverse());
    await fresh.close();
    await persister.stop();
    await store.close();
  });

  test("stop() flushes and stops listening", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc());
    const persister = persist(server, store);
    edit(server, 1);
    edit(server, 2);
    await persister.stop();
    expect((await store.load())?.seq).toBe(2);
    edit(server, 3);
    await persister.flush();
    expect((await store.load())?.seq).toBe(2);
    await store.close();
  });

  test("gives a new store the server's document as its base", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc(), 41);
    const persister = persist(server, store);
    await persister.flush();
    expect(await store.load()).toEqual({ doc: server.doc, seq: 41 });
    edit(server, 1);
    await persister.stop();
    expect(await store.load()).toEqual({ doc: server.doc, seq: 42 });
    await store.close();
  });

  test("onError receives a failed write, and the store recovers on the next one", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc());
    const errors: unknown[] = [];
    const flaky = failing(store, (method, seq) => method === "append" && (seq === 3 || seq === 4));
    const persister = persist(server, flaky, { onError: (e) => errors.push(e) });
    for (let n = 1; n <= 4; n++) edit(server, n);
    await persister.flush();
    expect(errors.map((e) => (e as Error).message)).toEqual(["disk full at 3", "disk full at 4"]);
    // The failed transactions are not on disk yet, and nothing after them was written out of order.
    expect((await store.load())?.seq).toBe(3);

    for (let n = 5; n <= 8; n++) edit(server, n);
    await persister.flush();
    expect(errors.length).toBe(2);
    // The document is whole again; only the two failed entries are absent from the history.
    expect(await store.load()).toEqual({ doc: server.doc, seq: 8 });
    expect((await store.history()).map((e) => e.seq)).toEqual([8, 7, 6, 5, 2, 1]);
    await persister.stop();
    await store.close();
  });

  test("a failed snapshot is reported too and does not lose transactions", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc());
    const errors: unknown[] = [];
    let failures = 0;
    const flaky = failing(
      store,
      (method, seq) => method === "snapshot" && seq === 2 && failures++ === 0,
    );
    const persister = persist(server, flaky, { snapshotEvery: 2, onError: (e) => errors.push(e) });
    for (let n = 1; n <= 5; n++) edit(server, n);
    await persister.stop();
    expect(errors.map((e) => (e as Error).message)).toEqual(["disk full at snapshot 2"]);
    expect(await store.load()).toEqual({ doc: server.doc, seq: 5 });
    expect((await store.history()).map((e) => e.seq)).toEqual([5, 4, 3, 2, 1]);
    await store.close();
  });

  test("without onError, flush() throws the failure instead of swallowing it", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc());
    const persister = persist(
      server,
      failing(store, (method, seq) => method === "append" && seq === 2),
    );
    for (let n = 1; n <= 3; n++) edit(server, n);
    await expect(persister.flush()).rejects.toThrow("disk full at 2");
    // Reported once; the store has caught up since.
    await persister.flush();
    expect(await store.load()).toEqual({ doc: server.doc, seq: 3 });
    await persister.stop();
    await store.close();
  });

  test("a throwing onError does not break the queue", async () => {
    const store = await openSiteStore(":memory:");
    const server = new DocServer(registry, seedDoc());
    const persister = persist(
      server,
      failing(store, (method, seq) => method === "append" && seq === 1),
      {
        onError: () => {
          throw new Error("handler broke");
        },
      },
    );
    edit(server, 1);
    edit(server, 2);
    await expect(persister.flush()).rejects.toThrow("handler broke");
    expect(await store.load()).toEqual({ doc: server.doc, seq: 2 });
    await persister.stop();
    await store.close();
  });

  test("reports a store that is ahead of the server", async () => {
    const store = await openSiteStore(":memory:");
    const seed = seedDoc();
    await store.snapshot(seed, 10);
    const server = new DocServer(registry, seed, 4);
    const errors: unknown[] = [];
    const persister = persist(server, store, { onError: (e) => errors.push(e) });
    await persister.stop();
    expect(errors.length).toBe(1);
    expect(errors[0]).toBeInstanceOf(StoreError);
    expect((errors[0] as StoreError).code).toBe("stale_snapshot");
    await store.close();
  });
});

describe("throughput", () => {
  test("append on a file-backed store", async () => {
    const count = 5000;
    const seed = seedDoc();
    let doc = seed;
    const txs = Array.from({ length: count }, (_, i) => {
      const tx = styleTx(doc, i + 1);
      doc = apply(doc, tx.changes);
      return tx;
    });
    const store = await openSiteStore(file());
    await store.snapshot(seed, 0);
    const started = performance.now();
    for (let i = 0; i < count; i++) await store.append({ seq: i + 1, tx: txs[i]! });
    const seconds = (performance.now() - started) / 1000;
    console.log(
      `append: ${Math.round(count / seconds)} transactions/second (file-backed, ${count} appends)`,
    );
    expect(await store.load()).toEqual({ doc, seq: count });
    await store.close();

    const viaPersist = await openSiteStore(file());
    const server = new DocServer(registry, seed);
    const persister = persist(server, viaPersist);
    const startedPersist = performance.now();
    for (let n = 1; n <= count; n++) edit(server, n);
    await persister.stop();
    const persistSeconds = (performance.now() - startedPersist) / 1000;
    console.log(
      `persist: ${Math.round(count / persistSeconds)} transactions/second (commands + writes, snapshot every 500)`,
    );
    expect((await viaPersist.load())?.seq).toBe(count);
    await viaPersist.close();
  }, 60_000);
});
