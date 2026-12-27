import { type FSWatcher, watch } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { CommandError, type CommandRegistry, createRegistry } from "@pagestead/commands";
import { openSiteStore, type Persister, persist, type SiteStore } from "@pagestead/db";
import { diff, type Issue, validate } from "@pagestead/doc";
import { openRepo, type SiteRepo, type TreeReader } from "@pagestead/git";
import { type Actor, Document, emptyDocument } from "@pagestead/schema";
import {
  CONFIG_FILE,
  canonicalize,
  collectionFileId,
  entryFile,
  isSiteArea,
  isSiteFile,
  PAGE_DIR,
  parseSite,
  type SiteFiles,
  SourceError,
  STYLE_DIR,
  serializeSite,
} from "@pagestead/source";
import { DocServer, type Principal } from "@pagestead/sync";
import { ComponentHost, type ComponentProblem } from "./components/index.ts";
import {
  type FileStamp,
  listOwned,
  readOwned,
  removeOwned,
  removeStaleTemps,
  sameStamp,
  stampOf,
  TMP_MARK,
  toFsPath,
  writeAtomic,
} from "./files.ts";
import { LibraryStore, type UnreadableItem } from "./library.ts";
import { installPackages, lookAgain } from "./packages.ts";
import { type RetryingStore, retryingStore } from "./retry-store.ts";

export type ProblemKind =
  /** A site file cannot be read as part of the site. */
  | "source"
  /** A site file could not be written. */
  | "write"
  /** The working database refused a write. */
  | "persist"
  /** A file under `code/components/` does not build, load or render. */
  | "component"
  /** A file under `library/` is not a library item. */
  | "library"
  /** Not a fault: something the Engine did on its own that the person should know about. */
  | "info"
  /** Anything else that went wrong while keeping files and document in step. */
  | "sync";

export interface Problem {
  kind: ProblemKind;
  message: string;
  /** Site-relative POSIX path, when the problem is in one file. */
  file?: string;
  /** 1-based line in that file. */
  line?: number;
  time: number;
}

export interface Site {
  readonly id: string;
  readonly name: string;
  /** Absolute folder of the site repo. */
  readonly dir: string;
  readonly server: DocServer;
  readonly registry: CommandRegistry;
  readonly store: SiteStore;
  readonly repo: SiteRepo;
  /** Tells when the files under `code/`, or the packages, may have changed. */
  onCodeChange(listener: () => void): () => void;
  /** The site's React components: built, watched, and ready to render. */
  readonly components: ComponentHost;
  /** The blocks saved under `library/`. */
  readonly library: LibraryStore;
  /** Report the library files that could not be read (none clears the report). */
  noteLibrary(unreadable: readonly UnreadableItem[]): void;
  /** The current document (`server.doc`). */
  readonly doc: Document;
  /** What is currently wrong, newest last. Empty when all is well. */
  readonly problems: readonly Problem[];
  /** Resolves when the files on disk and the database hold everything confirmed so far. */
  flush(): Promise<void>;
  /** Re-read every site file now (after `git pull`), merge what changed, then flush. */
  resync(): Promise<void>;
  /**
   * Run something that may rewrite the site's files from outside (a Git merge) with file
   * sync held still: everything confirmed is on disk before it starts, nothing is read
   * from or written to the folder while it runs, and the folder is read once, whole,
   * when it has ended, whether it succeeded or not.
   */
  whileFilesMove<T>(action: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface OpenSiteOptions {
  id?: string;
  name?: string;
  /** Create a starter site when the folder has no site files. Default true. */
  scaffold?: boolean;
  /** Watch the folder for edits made outside the Engine. Default true. */
  watch?: boolean;
  /** Use the OS file watcher. Default true; without it only the periodic scan runs. */
  nativeWatch?: boolean;
  /** Period of the safety-net scan, in milliseconds. Default 2000. */
  scanIntervalMs?: number;
  /** How long to wait for a burst of changes to end. Default 50. */
  debounceMs?: number;
  registry?: CommandRegistry;
  /** How often old log entries are dropped from the working database. Default 10 minutes. */
  compactEveryMs?: number;
  /** Log entries to keep behind the head when compacting. Default: the store's (10,000). */
  compactKeep?: number;
  /** Waits between attempts to repeat a failed database write. Default: about 30 s in all. */
  persistRetryDelaysMs?: readonly number[];
  /** Extra environment for Git, such as what signs its requests to the remote. */
  gitEnv?: Record<string, string>;
  /** Put something between the Engine and its database (tests make writes fail with it). */
  wrapStore?: (store: SiteStore) => SiteStore;
}

export interface SessionOptions {
  debounceMs: number;
  compactEveryMs: number;
  compactKeep: number | undefined;
  persistRetryDelaysMs: readonly number[] | undefined;
}

const FILES_ACTOR: Actor = { kind: "system", id: "files", name: "Site files" };
const SYSTEM: Principal = {
  actor: { kind: "system", id: "engine", name: "Engine" },
  permissions: "*",
};
const MAX_WAIT_MS = 250;
const RETRY_MS = 1000;
const COMPACT_EVERY_MS = 10 * 60_000;
const DATABASE = "site.db";
/** Databases set aside by `openWorkingCopy`, newest kept. */
const MAX_BACKUPS = 3;
const BACKUP = /^site\.db\.bak-(\d{8}-\d{6}-\d{3})(-wal|-shm)?$/;
const IGNORED_TOP = new Set([".cms", ".git", "node_modules"]);
const PACKAGE_LISTS = new Set(["package.json", "bun.lock"]);
/** Files beside `code/` that decide what a component bundle contains. */
const CODE_INPUTS = new Set(["package.json", "tsconfig.json", "jsconfig.json", "bun.lock"]);

interface Known {
  text: string;
  stamp: FileStamp;
}

class InvalidSite extends Error {
  constructor(readonly issues: Issue[]) {
    const first = issues[0];
    super(
      first
        ? `the files do not form a valid site: ${first.table}/${first.id}: ${first.message}` +
            (issues.length > 1 ? ` (and ${issues.length - 1} more)` : "")
        : "the files do not form a valid site",
    );
  }
}

function sameTexts(a: Map<string, Known>, b: Map<string, Known>): boolean {
  if (a.size !== b.size) return false;
  for (const [path, entry] of a) if (b.get(path)?.text !== entry.text) return false;
  return true;
}

function textsOf(files: Map<string, Known>): SiteFiles {
  const out: SiteFiles = {};
  for (const [path, entry] of files) out[path] = entry.text;
  return out;
}

function slug(text: string): string {
  const out = text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return out || "site";
}

// Styles and page CSS land before the HTML that links them.
function writeRank(path: string): number {
  if (path === CONFIG_FILE) return 0;
  if (path.startsWith(STYLE_DIR)) return 1;
  return path.endsWith(".css") ? 2 : 3;
}

/** Folders open in this process, so a lock file carrying our own pid can be told from a copy. */
const openDirs = new Set<string>();

async function acquireLock(dir: string): Promise<() => Promise<void>> {
  const file = join(dir, ".cms", "engine.lock");
  await mkdir(join(dir, ".cms"), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, JSON.stringify({ pid: process.pid, started: Date.now() }), {
        flag: "wx",
      });
      openDirs.add(dir);
      return async () => {
        openDirs.delete(dir);
        await unlink(file).catch(() => {});
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let pid = 0;
    try {
      pid = Number((JSON.parse(await readFile(file, "utf8")) as { pid?: unknown }).pid) || 0;
    } catch {
      // Unreadable: treat as stale.
    }
    let alive = false;
    if (pid === process.pid) alive = openDirs.has(dir);
    else if (pid > 0) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (error) {
        alive = (error as NodeJS.ErrnoException).code === "EPERM";
      }
    }
    if (alive)
      throw new Error(
        `another Engine (process ${pid}) already has ${dir} open. Two Engines on one site would ` +
          "fight over its database; use the running one (its REST API or /_mcp) or stop it first.",
      );
    await unlink(file).catch(() => {});
  }
  throw new Error(`could not lock ${dir}`);
}

/**
 * One open site: the authoritative document, its database, and the files of the repo,
 * kept in step in both directions.
 *
 * How files and document stay in step
 * -----------------------------------
 * The Engine remembers, for every file it owns, the exact text it last saw on disk
 * (`known`: read from disk or written by itself) and the document that text stands for
 * (`base`). One loop, never two at once, does all file work in two phases:
 *
 * 1. READ. Look at the disk. A file whose text equals `known` is not news: this is how the
 *    Engine's own writes, duplicate watcher events and editors that "save" unchanged text
 *    are ignored, and why there can be no feedback loop. If anything differs, the whole
 *    site is parsed (`theirs`) and `diff(base, theirs)` - only what changed on disk since
 *    the Engine last looked - is applied to the live document. That is a three-way merge
 *    per record field: a command that ran in the meantime keeps its effect unless the file
 *    edit touched the very same field, in which case the file, being later on disk, wins.
 *    If the two cannot be combined into a valid document, the files win whole.
 *    If the files do not parse, nothing is applied: the problem is reported, `known` stays
 *    as it was, and phase 2 is paused so the Engine never writes over an edit it has not
 *    understood. The broken text is remembered and parsing is retried when it changes.
 *
 * 2. WRITE. Serialize the document and write the files whose text differs from `known`
 *    (temp file + rename, LF). Before writing, each target is checked against `known`
 *    again; if someone changed one in the meantime nothing is written and the loop goes
 *    back to phase 1, so that edit is merged first and written back after. What remains
 *    is the instant between that check and the rename, which no program can close
 *    without file locks.
 *
 * The loop runs a moment after a transaction or a watcher event (bursts are coalesced)
 * and on a slow timer, because file watching on Windows and network drives drops events:
 * the timer compares modification time and size, and reads only files where they moved.
 */
class SiteSession implements Site {
  readonly problemList: Problem[] = [];
  private known = new Map<string, Known>();
  /** The document `known` stands for; null when it has to be worked out by parsing. */
  private base: Document | null = null;
  /** Disk content that failed to parse; while set, writing is paused. */
  private failed: Map<string, Known> | null = null;
  /** Every path the Engine has written or would write: only these may be deleted. */
  private readonly managed = new Set<string>();
  /** Paths a watcher event named: read them even if time and size look unchanged. */
  private suspects = new Set<string>();
  private rereadAll = false;
  private outDirty = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstKick: number | undefined;
  private chain: Promise<void> = Promise.resolve();
  private lastWrite: "done" | "again" | "failed" = "done";
  private watcher: FSWatcher | undefined;
  private scanTimer: ReturnType<typeof setInterval> | undefined;
  private compactTimer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private persister!: Persister;
  private retrying!: RetryingStore;
  private closed = false;
  private readonly codeListeners = new Set<() => void>();
  /** Said once, not on every change of the list. */
  private packageProblem: string | undefined;
  readonly components: ComponentHost;
  readonly library: LibraryStore;

  constructor(
    readonly id: string,
    readonly name: string,
    readonly dir: string,
    readonly server: DocServer,
    readonly registry: CommandRegistry,
    readonly store: SiteStore,
    readonly repo: SiteRepo,
    private readonly release: () => Promise<void>,
    private readonly options: SessionOptions,
  ) {
    this.library = new LibraryStore(dir);
    // Nothing has been read yet. Comparing the first read against the stored document
    // turns "what the files say that the database does not" into the first merge.
    this.base = server.doc;
    this.components = new ComponentHost(dir, {
      onProblems: (problems) => this.setComponentProblems(problems),
    });
  }

  get doc(): Document {
    return this.server.doc;
  }

  get problems(): readonly Problem[] {
    return [...this.problemList];
  }

  private setProblem(kind: ProblemKind, problem: Omit<Problem, "kind" | "time">): void {
    this.clearProblems(kind);
    this.problemList.push({ kind, ...problem, time: Date.now() });
  }

  private setComponentProblems(problems: readonly ComponentProblem[]): void {
    this.clearProblems("component");
    const time = Date.now();
    for (const problem of problems) this.problemList.push({ kind: "component", ...problem, time });
  }

  private clearProblems(kind: ProblemKind): void {
    for (let i = this.problemList.length - 1; i >= 0; i--)
      if (this.problemList[i]?.kind === kind) this.problemList.splice(i, 1);
  }

  noteLibrary(unreadable: readonly UnreadableItem[]): void {
    this.clearProblems("library");
    const time = Date.now();
    for (const { file, message } of unreadable)
      this.problemList.push({ kind: "library", file, message, time });
  }

  /** Something the person should know that is not wrong and does not go away by itself. */
  note(message: string): void {
    this.problemList.push({ kind: "info", message, time: Date.now() });
  }

  /** Start persisting and writing through. Called once, before the first transaction. */
  attach(): void {
    // The site's files hold the content either way; what a failed database write puts
    // at risk is the history, so the write is repeated before any of it is given up.
    this.retrying = retryingStore(this.store, {
      delaysMs: this.options.persistRetryDelaysMs,
      onFailure: (error, attempt, delayMs) =>
        this.setProblem("persist", {
          message:
            `the working database could not be written (attempt ${attempt}): ${messageOf(error)}. ` +
            `Trying again in ${delayMs} ms; nothing is lost while the Engine keeps running.`,
        }),
      onRecovered: () => this.clearProblems("persist"),
    });
    this.persister = persist(this.server, this.retrying, {
      onError: (error) =>
        this.setProblem("persist", {
          message:
            `the working database could not be written: ${messageOf(error)}. ` +
            "The site files are complete; the change history is missing the steps that could not be stored.",
        }),
    });
    this.unsubscribe = this.server.onTransaction(() => {
      this.outDirty = true;
      this.kick(this.options.debounceMs);
    });
    this.compactTimer = setInterval(() => {
      void this.compact();
    }, this.options.compactEveryMs);
    this.compactTimer.unref?.();
  }

  /**
   * Drop log entries that are behind a snapshot and further back than the history keeps.
   * After the queue of writes, so it never runs between a transaction and its snapshot.
   */
  private async compact(): Promise<void> {
    try {
      await this.persister.flush();
      await this.store.compact(
        this.options.compactKeep === undefined ? {} : { keep: this.options.compactKeep },
      );
    } catch {
      // A database that cannot be written has been reported by the write that failed.
    }
  }

  startWatching(native: boolean, scanIntervalMs: number): void {
    if (native) {
      try {
        this.watcher = watch(this.dir, { recursive: true }, (_event, name) => this.onFsEvent(name));
        // A watcher that dies (folder removed, handle limit) leaves the periodic scan.
        this.watcher.on("error", () => {
          this.watcher?.close();
          this.watcher = undefined;
        });
      } catch {
        this.watcher = undefined;
      }
    }
    this.scanTimer = setInterval(() => {
      this.kick(0);
      // The same safety net for code: rebuilds only if a file's time or size moved.
      void this.components.refresh();
      this.codeChanged();
    }, scanIntervalMs);
    this.scanTimer.unref?.();
    void this.getPackages();
  }

  /** The code in the site's folder may have changed. */
  onCodeChange(listener: () => void): () => void {
    this.codeListeners.add(listener);
    return () => this.codeListeners.delete(listener);
  }

  /** What the code needs and a clone or a pull did not bring along. */
  private async getPackages(listed = false): Promise<void> {
    const { changed, problem } = await installPackages(this.dir);
    if (this.closed) return;
    if (problem !== undefined && problem !== this.packageProblem)
      this.note(`The npm packages of this site could not be installed: ${problem}`);
    this.packageProblem = problem;
    // Somebody may have installed them from a terminal.
    if (!changed && listed) await lookAgain(this.dir);
    if (!(changed || listed) || this.closed) return;
    this.components.touch();
    this.codeChanged();
  }

  private codeChanged(): void {
    for (const listener of this.codeListeners) listener();
  }

  private onFsEvent(name: string | Buffer | null): void {
    if (this.closed) return;
    if (name === null) {
      this.rereadAll = true;
      this.kick(this.options.debounceMs);
      return;
    }
    const path = String(name).replaceAll("\\", "/");
    const top = path.split("/")[0] ?? "";
    // `library/` is the Engine's too, but nothing in the document is made from it and it
    // is read on request, so a change there (its own write or a `git pull`) is not news.
    if (IGNORED_TOP.has(top) || path.includes(TMP_MARK)) return;
    // Code is the person's, never rewritten here; a change only means "bundle again".
    if (top === "code" || CODE_INPUTS.has(path)) {
      if (PACKAGE_LISTS.has(path)) {
        // Says that the code changed when they are there, not before.
        void this.getPackages(true);
        return;
      }
      this.components.touch();
      this.codeChanged();
      return;
    }
    if (isSiteFile(path)) this.suspects.add(path);
    else if (!isSiteArea(path)) return;
    this.kick(this.options.debounceMs);
  }

  /**
   * Run the loop after `delay`, restarting the wait on each call so a burst (a `git
   * checkout`, a find-and-replace across files) is handled once, but never later than
   * MAX_WAIT_MS after the first call.
   */
  private kick(delay: number): void {
    if (this.closed) return;
    const now = Date.now();
    this.firstKick ??= now;
    const due = Math.min(this.firstKick + MAX_WAIT_MS, now + delay);
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        this.run();
      },
      Math.max(0, due - now),
    );
  }

  private run(): Promise<void> {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.firstKick = undefined;
    this.chain = this.chain.then(() =>
      this.pump().catch((error) => {
        this.setProblem("sync", { message: `file sync failed: ${messageOf(error)}` });
      }),
    );
    return this.chain;
  }

  private async pump(): Promise<void> {
    for (let round = 0; round < 8; round++) {
      await this.readPhase();
      this.lastWrite = await this.writePhase();
      if (this.lastWrite !== "again") break;
    }
    if (this.lastWrite !== "done" && !this.closed) {
      this.timer ??= setTimeout(() => {
        this.run();
      }, RETRY_MS);
    }
  }

  private async scan(): Promise<{ disk: Map<string, Known>; changed: boolean }> {
    const suspects = this.suspects;
    const all = this.rereadAll;
    this.suspects = new Set();
    this.rereadAll = false;
    const disk = new Map<string, Known>();
    let changed = false;
    for (const path of await listOwned(this.dir)) {
      const file = toFsPath(this.dir, path);
      const stamp = await stampOf(file);
      if (!stamp) continue;
      const before = this.known.get(path);
      if (before && !all && !suspects.has(path) && sameStamp(before.stamp, stamp)) {
        disk.set(path, before);
        continue;
      }
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        // Locked by its writer for a moment: keep what we knew and look again next round.
        this.suspects.add(path);
        if (before) disk.set(path, before);
        continue;
      }
      disk.set(path, { text, stamp });
      if (before?.text !== text) changed = true;
    }
    for (const path of this.known.keys()) if (!disk.has(path)) changed = true;
    return { disk, changed };
  }

  private async readPhase(): Promise<void> {
    const { disk, changed } = await this.scan();
    if (!changed) {
      // Same text, possibly newer time stamps.
      this.known = disk;
      if (this.failed) {
        // A broken edit was undone: the disk is back to what the Engine knows.
        this.failed = null;
        this.clearProblems("source");
      }
      return;
    }
    if (this.failed && sameTexts(this.failed, disk)) return;

    let theirs: Document;
    try {
      theirs = parseSite(textsOf(disk));
      const issues = validate(theirs);
      if (issues.length > 0) throw new InvalidSite(issues);
    } catch (error) {
      if (!(error instanceof SourceError) && !(error instanceof InvalidSite)) throw error;
      this.failed = disk;
      this.setProblem(
        "source",
        error instanceof SourceError
          ? { file: error.file, line: error.line, message: error.reason }
          : { message: error.message },
      );
      return;
    }

    const base = this.baseDoc();
    try {
      this.server.applyChanges(FILES_ACTOR, diff(base ?? this.server.doc, theirs), "files.sync");
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      // The file edit and what happened in the Engine since cannot be combined (a command
      // added a child to an element the file no longer has, say). Files win whole.
      this.server.applyChanges(FILES_ACTOR, diff(this.server.doc, theirs), "files.sync");
    }
    this.known = disk;
    this.base = theirs;
    this.failed = null;
    // The document may now differ from the files (merged edits, or text that is not in
    // the form the Engine writes), so they are due a write.
    this.outDirty = true;
    this.clearProblems("source");
  }

  private baseDoc(): Document | null {
    // Serializing drops what files cannot hold; compare against that, not the original.
    if (this.base) return canonicalize(this.base);
    try {
      return parseSite(textsOf(this.known));
    } catch {
      return null;
    }
  }

  private async writePhase(): Promise<"done" | "again" | "failed"> {
    if (!this.outDirty || this.failed) return "done";
    this.outDirty = false;
    const doc = this.server.doc;
    let target: SiteFiles;
    try {
      target = serializeSite(doc);
    } catch (error) {
      // The document itself cannot be written; only another edit can change that.
      this.setProblem("write", {
        message: `the site could not be written to files: ${messageOf(error)}`,
      });
      return "done";
    }
    const foreign = [...this.known.keys()].filter((path) => !this.managed.has(path));
    for (const path of Object.keys(target)) this.managed.add(path);
    const writes = Object.keys(target)
      .filter((path) => this.known.get(path)?.text !== target[path])
      .sort((a, b) => writeRank(a) - writeRank(b) || (a < b ? -1 : 1));
    const deletes = [...this.known.keys()].filter(
      (path) => !Object.hasOwn(target, path) && this.managed.has(path),
    );

    for (const path of [...writes, ...deletes]) {
      const now = await stampOf(toFsPath(this.dir, path));
      if (sameStamp(now, this.known.get(path)?.stamp)) continue;
      // Changed under us since the read phase: merge it before writing anything.
      this.suspects.add(path);
      this.outDirty = true;
      return "again";
    }

    const write = async (path: string) => {
      const file = toFsPath(this.dir, path);
      const text = target[path]!;
      await writeAtomic(file, text);
      this.known.set(path, { text, stamp: (await stampOf(file)) ?? { mtimeMs: 0, size: -1 } });
    };
    try {
      if (await this.adoptEntries(foreign, writes, write)) return "again";
      for (const path of writes) await write(path);
      for (const path of deletes) {
        await removeOwned(this.dir, path);
        this.known.delete(path);
      }
    } catch (error) {
      // Some files are new and some are not, so `known` no longer matches one document.
      this.base = null;
      this.outDirty = true;
      const code = (error as NodeJS.ErrnoException).code;
      this.setProblem("write", {
        message: `a site file could not be written${code ? ` (${code})` : ""}: ${messageOf(error)}`,
      });
      return "failed";
    }
    this.base = doc;
    this.clearProblems("write");
    return "done";
  }

  /**
   * A collection made in the Studio may be given a folder that already has files in it,
   * which meant nothing until now. Its own file is written first and those are read as new,
   * so they become its entries instead of being written over by one with the same name.
   */
  private async adoptEntries(
    foreign: readonly string[],
    writes: readonly string[],
    write: (path: string) => Promise<void>,
  ): Promise<boolean> {
    const added = writes.filter(
      (path) => collectionFileId(path) !== undefined && !this.known.has(path),
    );
    const ids = new Set(added.map(collectionFileId));
    const found = foreign.filter((path) => {
      const entry = entryFile(path);
      return entry !== undefined && ids.has(entry.collectionId);
    });
    if (added.length === 0 || found.length === 0) return false;
    for (const path of added) await write(path);
    for (const path of found) this.known.delete(path);
    this.outDirty = true;
    return true;
  }

  /** Run the loop until the document has reached the disk (or cannot). */
  private async settle(): Promise<void> {
    do await this.run();
    while (this.outDirty && !this.failed && this.lastWrite === "done" && !this.closed);
  }

  async flush(): Promise<void> {
    await this.settle();
    try {
      await this.persister.flush();
    } catch (error) {
      this.setProblem("persist", {
        message: `the working database could not be written: ${messageOf(error)}`,
      });
    }
  }

  resync(): Promise<void> {
    this.rereadAll = true;
    return this.flush();
  }

  async whileFilesMove<T>(action: () => Promise<T>): Promise<T> {
    await this.flush();
    let outcome: { value: T } | { error: unknown } | undefined;
    // In the same queue as the read and write phases: one that is running ends first,
    // and one asked for meanwhile (the watcher saw a file move) waits its turn, so a
    // state that exists only half way through the action is never looked at.
    const held = this.chain.then(async () => {
      try {
        outcome = { value: await action() };
      } catch (error) {
        outcome = { error };
      }
    });
    this.chain = held;
    await held;
    await this.resync();
    if (outcome === undefined || "error" in outcome) throw outcome?.error;
    return outcome.value;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.watcher?.close();
    if (this.scanTimer) clearInterval(this.scanTimer);
    if (this.compactTimer) clearInterval(this.compactTimer);
    await this.components.close();
    await this.settle();
    this.closed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.unsubscribe?.();
    try {
      // Waiting out the retry delays would hold the folder for half a minute; what is
      // still pending gets one more try now.
      this.retrying.hurry();
      await this.persister.stop();
      await this.compact();
    } catch {
      // Already reported through onError; closing must still release the folder.
    }
    await this.store.close();
    await this.release();
  }

  /** The first look at the disk. Returns whether the folder holds any site file. */
  async firstRead(): Promise<boolean> {
    this.rereadAll = true;
    await this.readPhase();
    return this.known.size > 0 || this.failed !== null;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function ensureLine(file: string, line: string): Promise<void> {
  let current = "";
  try {
    current = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (current.split(/\r?\n/).some((existing) => existing.trim() === line)) return;
  const gap = current === "" || current.endsWith("\n") ? "" : "\n";
  await writeFile(file, `${current}${gap}${line}\n`, "utf8");
}

/**
 * A starter site, made the way every edit is made: through commands. It has the standard theme,
 * so that the first thing anybody adds already looks like it belongs.
 */
function scaffold(server: DocServer, title: string): void {
  server.execute(SYSTEM, "theme.applyPreset", { preset: "default" });
  const created = server.execute(SYSTEM, "page.create", { path: "/", title });
  const { rootNodeId } = created.result as { rootNodeId: string };
  server.execute(SYSTEM, "style.set", {
    sourceId: rootNodeId,
    declarations: {
      margin: "0",
      "background-color": "var(--color-bg)",
      color: "var(--color-text)",
      "font-family": "var(--font-body)",
    },
  });
  server.execute(SYSTEM, "node.insert", {
    parentId: rootNodeId,
    node: {
      tag: "main",
      styles: { padding: "96px 24px", "text-align": "center" },
      children: [
        {
          tag: "h1",
          text: title,
          styles: {
            margin: "0 0 16px",
            "font-family": "var(--font-heading)",
            "font-size": "var(--text-4xl)",
            "line-height": "var(--leading-tight)",
          },
        },
        {
          tag: "p",
          text: "This is your new site. Edit this page in the Studio or in your editor.",
          styles: { margin: "0", color: "var(--color-muted)" },
        },
      ],
    },
  });
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** Move the database (and SQLite's two side files) out of the way; returns the new name. */
async function setAside(cms: string): Promise<string> {
  const taken = new Set(await readdir(cms).catch(() => [] as string[]));
  let name: string;
  for (;;) {
    const now = new Date();
    // To the millisecond, and never a name that exists: the stamp is also the order in
    // which backups are dropped, so two must not share one.
    name =
      `${DATABASE}.bak-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-` +
      `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}-` +
      pad(now.getUTCMilliseconds(), 3);
    if (!taken.has(name)) break;
    await new Promise((done) => setTimeout(done, 2));
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(join(cms, DATABASE), join(cms, name));
      break;
    } catch (error) {
      // Windows lets go of a database file a moment after it is closed.
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 8 || (code !== "EBUSY" && code !== "EPERM" && code !== "EACCES")) throw error;
      await new Promise((done) => setTimeout(done, 25 * (attempt + 1)));
    }
  }
  // SQLite finds a database's journal by name, so the side files keep the same stem.
  for (const side of ["-wal", "-shm"])
    await rename(join(cms, `${DATABASE}${side}`), join(cms, `${name}${side}`)).catch(() => {});

  const stamps = new Set<string>();
  const names = await readdir(cms).catch(() => [] as string[]);
  for (const entry of names) {
    const match = BACKUP.exec(entry);
    if (match?.[1]) stamps.add(match[1]);
  }
  // The stamp sorts as text in time order.
  const drop = new Set([...stamps].sort().slice(0, -MAX_BACKUPS));
  for (const entry of names) {
    const match = BACKUP.exec(entry);
    if (match?.[1] && drop.has(match[1])) await rm(join(cms, entry), { force: true });
  }
  return name;
}

/**
 * Open the working database and load the document it holds.
 *
 * `.cms/site.db` is a cache with a history in it, never the site: the files are. A
 * database written by an older build (before the `site` record existed, say), by a newer
 * one, or damaged by a crash therefore does not need a decision from anyone. It is moved
 * aside, a new one is started, and the caller rebuilds the document from the files. The
 * old file is kept (the three newest are) because it holds the undo history, which the
 * files cannot give back.
 */
async function openWorkingCopy(
  root: string,
): Promise<{ store: SiteStore; loaded: { doc: Document; seq: number } | null; note?: string }> {
  const cms = join(root, ".cms");
  const file = join(cms, DATABASE);
  let store: SiteStore | undefined;
  let why: string;
  try {
    store = await openSiteStore(file);
    const loaded = await store.load();
    if (loaded === null) return { store, loaded };
    const parsed = Document.safeParse(loaded.doc);
    if (parsed.success) {
      const issues = validate(loaded.doc);
      if (issues.length === 0) return { store, loaded };
      why = new InvalidSite(issues).message.replace("the files do not", "its document does not");
    } else {
      const issue = parsed.error.issues[0];
      why = `its document is not in the current format (${issue?.path.join(".") || "document"}: ${issue?.message ?? "invalid"})`;
    }
  } catch (error) {
    why = messageOf(error);
  }
  await store?.close().catch(() => {});
  if (!(await stampOf(file))) throw new Error(`the working database could not be opened: ${why}`);
  const kept = await setAside(cms);
  return {
    store: await openSiteStore(file),
    loaded: null,
    note:
      `The working copy in .cms/${DATABASE} could not be used (${why}), so it was rebuilt from ` +
      `the site files. The old database was kept as .cms/${kept}; the undo history it held ` +
      "does not carry over.",
  };
}

/**
 * Open a site folder: load its database, bring the document in line with the files,
 * and keep both in step until `close()`.
 */
export async function openSite(dir: string, options: OpenSiteOptions = {}): Promise<Site> {
  const root = resolve(dir);
  const allowScaffold = options.scaffold ?? true;
  if (allowScaffold) await mkdir(root, { recursive: true });
  else if (!(await stat(root).catch(() => undefined))?.isDirectory())
    throw new Error(`${root} is not a folder`);

  if (!allowScaffold && (await listOwned(root)).length === 0)
    throw new Error(`${root} has no site in it (expected ${CONFIG_FILE} and ${PAGE_DIR})`);

  const release = await acquireLock(root);
  let store: SiteStore | undefined;
  try {
    const working = await openWorkingCopy(root);
    const { loaded } = working;
    store = options.wrapStore ? options.wrapStore(working.store) : working.store;
    await removeStaleTemps(root);

    const name = options.name ?? basename(root);
    const registry = options.registry ?? createRegistry();
    const server = new DocServer(registry, loaded?.doc ?? emptyDocument(), loaded?.seq ?? 0);
    const site = new SiteSession(
      options.id ?? slug(name),
      name,
      root,
      server,
      registry,
      store,
      openRepo(root, { env: options.gitEnv }),
      release,
      {
        debounceMs: options.debounceMs ?? 50,
        compactEveryMs: options.compactEveryMs ?? COMPACT_EVERY_MS,
        compactKeep: options.compactKeep,
        persistRetryDelaysMs: options.persistRetryDelaysMs,
      },
    );
    site.attach();
    if (working.note) site.note(working.note);

    // Files are the source of truth for content, the database for history: whatever the
    // files say that the stored document does not becomes one `files.sync` transaction.
    const hasFiles = await site.firstRead();
    if (!hasFiles && Object.keys(server.doc.pages).length === 0) {
      scaffold(server, name);
      // Not site files: created once, then left to the person.
      await ensureLine(join(root, ".gitignore"), ".cms/");
      if (!(await stampOf(join(root, ".gitattributes"))))
        await writeFile(join(root, ".gitattributes"), "* text=auto eol=lf\n", "utf8");
    }
    // A folder that lost its files but kept its database is written out again from it.
    await site.flush();
    // Before the first request: pages with components render complete from the start.
    await site.components.refresh();
    if (options.watch ?? true)
      site.startWatching(options.nativeWatch ?? true, options.scanIntervalMs ?? 2000);
    return site;
  } catch (error) {
    await store?.close().catch(() => {});
    await release();
    throw error;
  }
}

/**
 * Why the files in a Git tree could not be opened as this kind of site, or null when
 * they can. Asked about a merge result before the work tree is moved to it.
 */
export async function siteTreeProblem(tree: TreeReader): Promise<string | null> {
  const paths = (await tree.paths()).filter(isSiteFile);
  const files: SiteFiles = {};
  // A few at a time: each read is a git process, and a site can have hundreds of pages.
  for (let i = 0; i < paths.length; i += 8)
    await Promise.all(
      paths.slice(i, i + 8).map(async (path) => {
        const text = await tree.read(path);
        if (text !== null) files[path] = text;
      }),
    );
  if (!paths.includes(CONFIG_FILE) && !paths.some((path) => path.startsWith(PAGE_DIR)))
    return "it has no site files";
  try {
    const issues = validate(parseSite(files));
    return issues.length > 0 ? new InvalidSite(issues).message : null;
  } catch (error) {
    if (error instanceof SourceError) return error.message;
    throw error;
  }
}

export interface LoadedSite {
  files: SiteFiles;
  /** The parsed document; undefined when the files have problems. */
  doc?: Document;
  problems: Problem[];
}

/** Read and check a site folder without opening its database or changing anything. */
export async function loadSite(dir: string): Promise<LoadedSite> {
  const root = resolve(dir);
  const files = await readOwned(root);
  const time = Date.now();
  if (Object.keys(files).length === 0)
    return {
      files,
      problems: [{ kind: "source", message: `no site files found in ${root}`, time }],
    };
  try {
    const doc = parseSite(files);
    const problems = validate(doc).map(
      (issue): Problem => ({
        kind: "source",
        message: `${issue.table}/${issue.id}: ${issue.message}`,
        time,
      }),
    );
    return problems.length > 0 ? { files, problems } : { files, doc, problems };
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    return {
      files,
      problems: [
        { kind: "source", file: error.file, line: error.line, message: error.reason, time },
      ],
    };
  }
}
