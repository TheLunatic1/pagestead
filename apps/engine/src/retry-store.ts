import { type SiteStore, StoreError } from "@pagestead/db";

export interface RetryOptions {
  /** Waits between attempts, in milliseconds. One more attempt is made than there are waits. */
  delaysMs?: readonly number[];
  /** A write failed and will be tried again after `delayMs`. */
  onFailure(error: unknown, attempt: number, delayMs: number): void;
  /** A write went through after at least one failure. */
  onRecovered(): void;
}

export interface RetryingStore extends SiteStore {
  /** Stop waiting between attempts: what is pending gets one more try, at once. */
  hurry(): void;
}

/** About half a minute in all: a locked file, a full disk being emptied, a slow network drive. */
const DEFAULT_DELAYS = [100, 200, 400, 800, 1600, 3200, 5000, 5000, 5000, 5000];

/**
 * Errors that say the request itself is wrong (a sequence gap, an invalid transaction,
 * a closed store). Trying again would fail the same way.
 */
function isPermanent(error: unknown): boolean {
  return error instanceof StoreError || error instanceof TypeError;
}

/**
 * A store whose writes are tried again, with growing waits, before a failure is passed
 * on.
 *
 * `persist()` writes transactions strictly in order and reacts to a failed write by
 * leaving that transaction out of the history for good (it re-bases on a snapshot at the
 * next write, so the document is safe, but the entry is gone). Most write failures are
 * short: an antivirus or a backup tool holding the database file, a disk that is full
 * for a moment. Retrying here, inside the write, keeps the queue behind it waiting in
 * order, so when the write goes through nothing is missing. Only a failure that outlasts
 * every attempt reaches `persist()` and costs the history its entries; by then it has
 * been in `site.problems` since the first attempt.
 */
export function retryingStore(store: SiteStore, options: RetryOptions): RetryingStore {
  const delays = options.delaysMs ?? DEFAULT_DELAYS;
  let hurried = false;
  let failing = false;
  const sleepers = new Set<() => void>();

  const wait = (ms: number) =>
    new Promise<void>((done) => {
      const wake = () => {
        clearTimeout(timer);
        sleepers.delete(wake);
        done();
      };
      const timer = setTimeout(wake, ms);
      sleepers.add(wake);
    });

  async function attempt<T>(write: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        const result = await write();
        if (failing) {
          failing = false;
          options.onRecovered();
        }
        return result;
      } catch (error) {
        const delay = delays[tries];
        if (isPermanent(error) || delay === undefined || (hurried && tries > 0)) throw error;
        failing = true;
        options.onFailure(error, tries + 1, hurried ? 0 : delay);
        if (!hurried) await wait(delay);
      }
    }
  }

  return {
    load: () => store.load(),
    head: () => store.head(),
    append: (entry) => attempt(() => store.append(entry)),
    snapshot: (doc, seq) => attempt(() => store.snapshot(doc, seq)),
    history: (opts) => store.history(opts),
    compact: (opts) => store.compact(opts),
    getMeta: (key) => store.getMeta(key),
    setMeta: (key, value) => store.setMeta(key, value),
    close: () => store.close(),
    hurry() {
      hurried = true;
      for (const wake of [...sleepers]) wake();
    },
  };
}
