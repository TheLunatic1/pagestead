import { ApiError, api, errorText, hasEngine } from "./engine.ts";
import { t } from "./i18n.ts";
import { client, notify, ui } from "./session.ts";
import { createStore, useSelector } from "./store.ts";

export interface ChangedFile {
  path: string;
  state: "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";
}

export interface Commit {
  hash: string;
  shortHash: string;
  message: string;
  authorName: string;
  time: number;
  /** "Name <email>" each. */
  coAuthors: string[];
}

export interface Remote {
  name: string;
  url: string;
}

export interface VersionsState {
  /** False in the in-page demo: versions live in a site folder, and there is none. */
  available: boolean;
  /** The first answer from the Engine has arrived. */
  loaded: boolean;
  isRepo: boolean;
  /** The Engine pushes versions and pulls what others pushed, without being asked. */
  follows: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  files: readonly ChangedFile[];
  remotes: readonly Remote[];
  commits: readonly Commit[];
  busy: "save" | "publish" | "pull" | "resolve" | "remote" | null;
  /** The pull that was stopped because both sides changed the same thing; nothing changed. */
  conflict: PullConflict | null;
}

export interface PullConflict {
  /** Site-relative paths of the files that clash. */
  files: readonly string[];
  /** The published version that clashes, so settling it settles what was shown. */
  theirs?: string;
}

export const versions = createStore<VersionsState>({
  available: false,
  loaded: false,
  isRepo: false,
  follows: false,
  branch: null,
  ahead: 0,
  behind: 0,
  files: [],
  remotes: [],
  commits: [],
  busy: null,
  conflict: null,
});

const subscribe = (listener: () => void) => versions.subscribe(listener);

export function useVersions<R>(selector: (state: VersionsState) => R): R {
  return useSelector(subscribe, versions.get, selector);
}

/** Whether there is anything to save as a version. A folder with no history yet always has. */
export function hasUnsaved(state: VersionsState): boolean {
  return state.available && state.loaded && (!state.isRepo || state.files.length > 0);
}

interface StatusBody {
  isRepo: boolean;
  follows?: boolean;
  branch?: string | null;
  ahead?: number;
  behind?: number;
  files?: { path: string; state: ChangedFile["state"] }[];
  remotes?: Remote[];
}

/** A file changed in the index and again in the working tree is listed twice; show it once. */
function uniqueFiles(files: StatusBody["files"]): ChangedFile[] {
  const seen = new Map<string, ChangedFile>();
  for (const file of files ?? [])
    if (!seen.has(file.path)) seen.set(file.path, { path: file.path, state: file.state });
  return [...seen.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

let generation = 0;

/** Ask the Engine what has changed since the last version, and for the history. */
export async function refreshVersions(): Promise<void> {
  if (!hasEngine()) return;
  const mine = ++generation;
  try {
    const [status, log] = await Promise.all([
      api<StatusBody>("GET", "git/status"),
      api<{ commits: Commit[] }>("GET", "git/log?limit=100"),
    ]);
    // A slower, older answer must not overwrite a newer one.
    if (mine !== generation) return;
    versions.set({
      available: true,
      loaded: true,
      isRepo: status.isRepo,
      follows: status.follows ?? false,
      branch: status.branch ?? null,
      ahead: status.ahead ?? 0,
      behind: status.behind ?? 0,
      files: uniqueFiles(status.files),
      remotes: status.remotes ?? [],
      commits: log.commits,
    });
  } catch (error) {
    // Polling while the Engine restarts is not news; anything else is.
    if (!(error instanceof ApiError && error.code === "offline"))
      notify(t("versions.error.status", { message: errorText(error) }), "error");
  }
}

let timers: ReturnType<typeof setTimeout>[] = [];

/**
 * Look again soon. The Engine writes the site's files a moment after it confirms an
 * edit, so one look right away would still see the old files: look twice.
 */
function refreshSoon(): void {
  for (const timer of timers) clearTimeout(timer);
  timers = [400, 1600].map((delay) => setTimeout(() => void refreshVersions(), delay));
}

/** The message the Engine would write for the changes waiting to be saved. */
export async function draftMessage(): Promise<string> {
  try {
    const draft = await api<{ subject: string; body: string }>("GET", "git/draft");
    return draft.body ? `${draft.subject}\n\n${draft.body}` : draft.subject;
  } catch (error) {
    // An Engine without the draft route still drafts on save when no message is sent.
    if (error instanceof ApiError && error.status === 404) return "";
    throw error;
  }
}

async function run<T>(
  busy: NonNullable<VersionsState["busy"]>,
  failed:
    | "versions.error.save"
    | "versions.error.publish"
    | "versions.error.pull"
    | "versions.error.resolve"
    | "versions.error.remote",
  action: () => Promise<T>,
): Promise<T | undefined> {
  if (versions.get().busy) return undefined;
  versions.set({ busy });
  try {
    return await action();
  } catch (error) {
    notify(t(failed, { message: errorText(error) }), "error");
    return undefined;
  } finally {
    versions.set({ busy: null });
    await refreshVersions();
  }
}

/** Save everything changed since the last version. Resolves true when a version was made. */
export async function saveVersion(message: string): Promise<boolean> {
  const done = await run("save", "versions.error.save", () =>
    api<{ committed: boolean; commit?: Commit; message?: string }>("POST", "git/commit", {
      message: message.trim() === "" ? undefined : message,
    }),
  );
  if (!done) return false;
  if (!done.committed) {
    notify(t("versions.nothing"), "info");
    return false;
  }
  notify(t("versions.saved", { hash: done.commit?.shortHash ?? "" }), "success");
  return true;
}

export async function publish(): Promise<void> {
  const done = await run("publish", "versions.error.publish", () =>
    api<{ pushed: boolean; static: { branch: string } | { error: string } | null }>(
      "POST",
      "git/push",
      {},
    ),
  );
  if (!done?.pushed) return;
  if (done.static && "error" in done.static)
    notify(t("versions.static.failed", { message: done.static.error }), "error");
  else if (done.static)
    notify(t("versions.published.static", { branch: done.static.branch }), "success");
  else notify(t("versions.published"), "success");
}

export async function pull(): Promise<void> {
  const done = await run("pull", "versions.error.pull", () =>
    api<{ updated: boolean; conflicts: string[]; theirs?: string }>("POST", "git/pull", {}),
  );
  if (!done) return;
  if (done.conflicts.length > 0) {
    // The panel explains it and offers the ways out; a toast would be gone too soon.
    versions.set({ conflict: { files: [...done.conflicts].sort(), theirs: done.theirs } });
    return;
  }
  versions.set({ conflict: null });
  notify(t(done.updated ? "versions.pulled" : "versions.upToDate"), "success");
}

/** Settle the stopped pull for one side. Resolves true when the site is merged. */
export async function resolveConflict(keep: "mine" | "theirs"): Promise<boolean> {
  const conflict = versions.get().conflict;
  if (!conflict) return false;
  const done = await run("resolve", "versions.error.resolve", () =>
    api<{ updated: boolean; resolution: "merged" | "whole" | "none" }>("POST", "git/pull/resolve", {
      keep,
      expect: conflict.theirs,
    }),
  );
  // Refused: nothing was changed, so the choice is still open. If the published version
  // has moved on, pulling again shows the conflict as it is now.
  if (!done) return false;
  versions.set({ conflict: null });
  notify(
    t(
      done.resolution === "none"
        ? "versions.pulled"
        : `versions.resolved.${keep}.${done.resolution}`,
    ),
    "success",
  );
  return true;
}

/** Leave the stopped pull for later. Nothing was changed, so there is nothing to undo. */
export function dismissConflict(): void {
  versions.set({ conflict: null });
}

export async function connectRemote(url: string): Promise<boolean> {
  const done = await run("remote", "versions.error.remote", () =>
    api<unknown>("PUT", "git/remote", { url: url.trim() }),
  );
  if (done === undefined) return false;
  notify(t("versions.connected"), "success");
  return true;
}

/** The first line of a commit message. */
export function subjectOf(message: string): string {
  return message.split("\n", 1)[0] ?? "";
}

/** "Ada Lovelace <ada@example.com>" -> "Ada Lovelace". */
export function coAuthorName(entry: string): string {
  return entry.replace(/\s*<[^>]*>\s*$/, "").trim() || entry;
}

const UNITS: [limit: number, seconds: number, unit: Intl.RelativeTimeFormatUnit][] = [
  [60, 1, "second"],
  [3600, 60, "minute"],
  [86_400, 3600, "hour"],
  [2_592_000, 86_400, "day"],
  [31_536_000, 2_592_000, "month"],
  [Number.POSITIVE_INFINITY, 31_536_000, "year"],
];

/** "3 minutes ago", "yesterday": how long before `now` a moment was. */
export function relativeTime(time: number, now: number = Date.now()): string {
  const seconds = Math.round((time - now) / 1000);
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (Math.abs(seconds) < 10) return t("versions.justNow");
  for (const [limit, size, unit] of UNITS)
    if (Math.abs(seconds) < limit) return format.format(Math.trunc(seconds / size), unit);
  return "";
}

let started = false;

/** Keep the status current: on connecting, after edits settle, and when the window returns. */
export function startVersions(): void {
  if (started) return;
  started = true;
  let connection = ui.get().connection;
  let pending = ui.get().pending;
  if (connection === "online") {
    versions.set({ available: true });
    void refreshVersions();
  }
  ui.subscribe(() => {
    const state = ui.get();
    if (state.connection !== connection) {
      connection = state.connection;
      if (connection === "online") {
        versions.set({ available: true });
        void refreshVersions();
      }
    }
    if (state.pending !== pending) {
      if (state.pending === 0) refreshSoon();
      pending = state.pending;
    }
  });
  // Someone else's edit (an agent, a file saved in an editor) changes the files too.
  client.onChanges(() => {
    if (client.pendingCount === 0) refreshSoon();
  });
  window.addEventListener("focus", () => void refreshVersions());
  setInterval(() => {
    if (document.visibilityState === "visible" && ui.get().connection === "online")
      void refreshVersions();
  }, 20_000);
}
