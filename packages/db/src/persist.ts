import type { Document } from "@pagestead/schema";
import type { DocServer } from "@pagestead/sync";
import type { SiteStore } from "./store.ts";

export interface PersistOptions {
  /** Store a full snapshot after this many transactions. Default 500. */
  snapshotEvery?: number;
  /**
   * Called with every write failure. Without it, the first failure is thrown by the
   * next flush() or stop() instead.
   */
  onError?: (error: unknown) => void;
}

export interface Persister {
  /** Resolves once everything confirmed so far has been written. */
  flush(): Promise<void>;
  /** Stop listening, then flush. */
  stop(): Promise<void>;
}

/**
 * Persist every transaction of a DocServer. The server's listener is synchronous and
 * the store is not, so writes go through a queue and reach the store strictly in order.
 *
 * A failed write is reported, never skipped silently. The transactions that failed are
 * missing from the history, but the document is not lost: the next write first stores a
 * snapshot of the state just before it, which puts the store back in step.
 */
export function persist(server: DocServer, store: SiteStore, opts: PersistOptions = {}): Persister {
  const every = Math.max(1, Math.trunc(opts.snapshotEvery ?? 500));
  let tail: Promise<void> = Promise.resolve();
  let inStep = true;
  let sinceSnapshot = 0;
  let unreported: { error: unknown } | undefined;

  const fail = (error: unknown) => {
    inStep = false;
    if (!opts.onError) {
      unreported ??= { error };
      return;
    }
    try {
      opts.onError(error);
    } catch (handlerError) {
      // A throwing handler must not break the queue or hide the failure.
      unreported ??= { error: handlerError };
    }
  };
  const enqueue = (task: () => Promise<void>) => {
    tail = tail.then(task).catch(fail);
  };
  const resync = async (doc: Document, seq: number) => {
    await store.snapshot(doc, seq);
    inStep = true;
    sinceSnapshot = 0;
  };

  // Documents are immutable values, so holding the previous one costs nothing.
  let previous = { doc: server.doc, seq: server.seq };
  const start = previous;
  enqueue(async () => {
    // A store that is not exactly where the server is (new, or behind after an import)
    // needs the server's document as its base before any transaction can follow.
    if ((await store.head()) !== start.seq) await resync(start.doc, start.seq);
  });

  const unsubscribe = server.onTransaction((entry, doc) => {
    const before = previous;
    previous = { doc, seq: entry.seq };
    enqueue(async () => {
      if (!inStep) await resync(before.doc, before.seq);
      await store.append(entry);
      if (++sinceSnapshot >= every) {
        await store.snapshot(doc, entry.seq);
        sinceSnapshot = 0;
      }
    });
  });

  const flush = async () => {
    // Writes queued while waiting are waited for too.
    for (let seen: Promise<void> | undefined; seen !== tail; ) {
      seen = tail;
      await seen;
    }
    if (unreported) {
      const { error } = unreported;
      unreported = undefined;
      throw error;
    }
  };

  return {
    flush,
    stop() {
      unsubscribe();
      return flush();
    },
  };
}
