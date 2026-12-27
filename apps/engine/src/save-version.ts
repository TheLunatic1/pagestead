import type { SiteStore, StoredEntry } from "@pagestead/db";
import { getRecord } from "@pagestead/doc";
import {
  type CommitInfo,
  creditAgents,
  draftCommitMessage,
  GitError,
  type Identity,
  readAgentCredit,
} from "@pagestead/git";
import { SITE_ID, type Transaction } from "@pagestead/schema";
import type { Site } from "./site.ts";

export interface SaveOptions {
  message?: string;
  author?: Identity;
  /** Named as well, whatever the settings say: they were asked when it was written. */
  coAuthors?: Identity[];
}

/** Where the working database notes how much of the history the last version holds. */
const COMMIT_SEQ = "git.commitSeq";

/** Everything up to now belongs to the version the folder is at (a new draft has just been read). */
export function markSaved(site: Site): Promise<void> {
  return site.store.setMeta(COMMIT_SEQ, String(site.server.seq));
}

/** Log entries after `afterSeq`, oldest first. */
async function transactionsSince(store: SiteStore, afterSeq: number): Promise<Transaction[]> {
  const entries: StoredEntry[] = [];
  let beforeSeq: number | undefined;
  // 50 pages of 1000 is far more than one commit message can describe.
  for (let page = 0; page < 50; page++) {
    const batch = await store.history({ limit: 1000, beforeSeq });
    const fresh = batch.filter((entry) => entry.seq > afterSeq);
    entries.push(...fresh);
    if (fresh.length < batch.length || batch.length < 1000) break;
    beforeSeq = batch[batch.length - 1]?.seq;
  }
  return entries.reverse().map((entry) => entry.tx);
}

/** The commit message drafted from everything done since the last saved version. */
export async function draftSince(site: Site) {
  const since = Number((await site.store.getMeta(COMMIT_SEQ)) ?? 0) || 0;
  return draftCommitMessage(await transactionsSince(site.store, since), site.doc);
}

const moving = new WeakMap<Site, Promise<unknown>>();
/**
 * What moves the versions of a site waits its turn: Git refuses a second commit or a pull
 * while one is under way, and somebody may save just as a followed repo is brought in step.
 */
export function inTurn<T>(site: Site, work: () => Promise<T>): Promise<T> {
  const done = (moving.get(site) ?? Promise.resolve()).then(work);
  moving.set(
    site,
    done.catch(() => {}),
  );
  return done;
}

/**
 * "Save version": everything confirmed so far, as one commit. Null when the files are as
 * the last version left them.
 */
export function saveVersion(site: Site, options: SaveOptions = {}): Promise<CommitInfo | null> {
  return inTurn(site, () => save(site, options));
}

async function save(site: Site, options: SaveOptions): Promise<CommitInfo | null> {
  // The commit must contain the files of everything confirmed so far.
  await site.flush();
  if (!(await site.repo.isRepo())) await site.repo.init();
  const { seq } = site.server;
  const draft = await draftSince(site);
  const drafted = draft.body ? `${draft.subject}\n\n${draft.body}` : draft.subject;
  // Agents are named on the commit only when the site's settings ask for it.
  const settings = getRecord(site.doc.site, SITE_ID)?.settings ?? {};
  try {
    const commit = await site.repo.commit({
      message: options.message?.trim() ? options.message : drafted,
      coAuthors: [
        ...creditAgents(draft.coAuthors, readAgentCredit(settings)),
        ...(options.coAuthors ?? []),
      ],
      // Without an account it is whoever Git on this machine says.
      ...(options.author ? { author: options.author } : {}),
    });
    await site.store.setMeta(COMMIT_SEQ, String(seq));
    return commit;
  } catch (error) {
    if (!(error instanceof GitError) || error.code !== "nothing_to_commit") throw error;
    // Whatever happened since the last version left the files as they were; those
    // transactions should not be credited to a later commit either.
    await site.store.setMeta(COMMIT_SEQ, String(seq));
    return null;
  }
}
