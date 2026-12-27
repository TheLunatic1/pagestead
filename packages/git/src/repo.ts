import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { classifyFailure, GitError, summarize } from "./errors.ts";
import { type RunResult, runGit } from "./exec.ts";
import {
  assertBranchName,
  assertIdentity,
  assertRef,
  assertRemoteName,
  assertRemoteUrl,
  assertRepoPath,
  isSecretPath,
} from "./validate.ts";

export interface FileStatus {
  /** POSIX, repo-relative. */
  path: string;
  state: "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";
  /**
   * Whether this entry describes the index. A file changed both in the index and
   * again in the working tree is listed twice, once with each value.
   */
  staged: boolean;
  /** Previous path of a renamed file. */
  origPath?: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  /** The full message, trailers included. */
  message: string;
  authorName: string;
  authorEmail: string;
  /** Milliseconds since the epoch. */
  time: number;
  /** "Name <email>" for each Co-authored-by trailer. */
  coAuthors: string[];
}

export interface Identity {
  name: string;
  email: string;
}

export interface RepoStatus {
  /** null when HEAD is detached. */
  branch: string | null;
  ahead: number;
  behind: number;
  files: FileStatus[];
  clean: boolean;
}

export interface SiteRepo {
  /** The absolute folder this repo lives in. */
  readonly dir: string;
  /** True when the folder is the top of a work tree (a folder inside another repo is not). */
  isRepo(): Promise<boolean>;
  init(opts?: { defaultBranch?: string }): Promise<void>;
  status(): Promise<RepoStatus>;
  commit(opts: {
    message: string;
    author?: Identity;
    coAuthors?: Identity[];
    paths?: string[];
  }): Promise<CommitInfo>;
  log(opts?: { limit?: number; path?: string }): Promise<CommitInfo[]>;
  diffStat(
    from?: string,
    to?: string,
    /** Without renames a moved file is two entries: the old path and the new one. */
    opts?: { renames?: boolean },
  ): Promise<{ path: string; additions: number; deletions: number }[]>;
  readFileAt(ref: string, path: string): Promise<string | null>;
  branches(): Promise<{ current: string | null; all: string[] }>;
  createBranch(name: string, opts?: { checkout?: boolean }): Promise<void>;
  checkout(name: string): Promise<void>;
  remotes(): Promise<{ name: string; url: string }[]>;
  setRemote(name: string, url: string): Promise<void>;
  push(opts?: { remote?: string; branch?: string; setUpstream?: boolean }): Promise<void>;
  /** Learn what the remote has, for `status` to count. No file of the site is touched. */
  fetch(opts?: { remote?: string; branch?: string }): Promise<void>;
  /**
   * Fetch and merge. A merge that would conflict is not started: the work tree, the index
   * and HEAD stay exactly as they were, and the result names the files that clash.
   */
  pull(opts?: { remote?: string; branch?: string }): Promise<PullResult>;
  /**
   * Settle a pull that conflicts, in favour of one side. The result is one merge commit
   * whose content was decided, and may be checked, before the work tree is touched; the
   * work tree then moves to it the way a fast-forward does.
   */
  resolvePull(opts: ResolveOptions): Promise<ResolveResult>;
  abortMerge(): Promise<void>;
  /** Write the files of a version into an empty folder. The work tree is not touched. */
  exportTo(ref: string, folder: string): Promise<void>;
  /**
   * A second work tree of this repo in `folder`, on `branch`. The branch is made at the
   * current version when there is none of that name. A folder that went missing is made
   * again, and one that was moved together with the repo is found again.
   */
  addWorktree(folder: string, branch: string): Promise<void>;
  /** Take a work tree away with everything in it, and its branch. */
  removeWorktree(folder: string, branch: string): Promise<void>;
  /**
   * Make a folder that is not part of the work tree the whole content of a branch at the
   * remote, as one more commit on it. Null when the branch holds exactly that already.
   *
   * `marker` is a file the folder has: a branch without it was made by somebody for
   * something else, and is refused rather than replaced.
   */
  pushFolder(opts: {
    folder: string;
    branch: string;
    marker: string;
    message: string;
    remote?: string;
  }): Promise<string | null>;
}

export interface PullResult {
  updated: boolean;
  /** POSIX, repo-relative. Not empty means nothing was changed. */
  conflicts: string[];
  /** The commit the pull would have merged, when it conflicts. */
  theirs?: string;
}

/** The files of a merge result that exists only in the object store so far. */
export interface TreeReader {
  /** POSIX, repo-relative, every file in the tree. */
  paths(): Promise<string[]>;
  read(path: string): Promise<string | null>;
}

export interface ResolveOptions {
  /** Whose content wins where the two sides clash. */
  keep: "mine" | "theirs";
  remote?: string;
  branch?: string;
  /** The `theirs` of the pull being settled; refused if the remote has moved since. */
  expect?: string;
  /**
   * Look at a result before it is used. Return why it must not be (it does not read as
   * a site, say), or null to accept it.
   */
  check?: (tree: TreeReader) => Promise<string | null>;
}

export interface ResolveResult {
  updated: boolean;
  /**
   * "merged": both sides' changes combined, the kept side winning each clash.
   * "whole": they could not be combined that way, so the kept side's content was taken
   * as it is and the other side is only in the history.
   * "none": there was no conflict (any more); an ordinary pull was done.
   */
  resolution: "merged" | "whole" | "none";
}

export interface OpenOptions {
  /** Limit for local operations. Default 30 s. */
  timeoutMs?: number;
  /** Limit for fetch and push. Default 120 s. */
  networkTimeoutMs?: number;
  /** Extra environment for git, merged over the process environment. */
  env?: Record<string, string | undefined>;
  /**
   * Work out a merge in the object store before touching any file (Git 2.38 and later).
   * Default true. False is what an older Git gives: the merge is tried in the work tree
   * and taken back if it conflicts.
   */
  mergeInMemory?: boolean;
}

export interface CloneOptions {
  /** Check out this branch instead of the remote's default. */
  branch?: string;
  /** Fetch only this many commits of history. */
  depth?: number;
  /** Limit for the whole clone. Default 120 s, as for fetch and push. */
  timeoutMs?: number;
  /** One call per progress line git reports ("Receiving objects:  42% ..."). */
  onProgress?: (line: string) => void;
  /** Extra environment for git, also used by the returned repo. */
  env?: Record<string, string | undefined>;
}

/** Files `init` and the Engine's starter write; a remote's own copy may replace them. */
const GENERATED = new Set([".gitignore", ".gitattributes"]);

const NEUTRAL_IDENTITY: Identity = { name: "Site Editor", email: "editor@localhost" };
const IGNORED = [".cms/", "node_modules/"];
const UNIT = "\x1f";
const GROUP = "\x1d";
const LOG_FORMAT = [
  "%H",
  "%h",
  "%an",
  "%ae",
  "%at",
  `%(trailers:key=Co-authored-by,valueonly=true,separator=%x1d)`,
  "%B",
].join("%x1f");

/** Everything after the first `count` space-separated fields of a status line. */
function afterFields(line: string, count: number): string {
  let index = 0;
  for (let i = 0; i < count; i++) index = line.indexOf(" ", index) + 1;
  return line.slice(index);
}

function stateOf(letter: string): FileStatus["state"] {
  switch (letter) {
    case "A":
    case "C":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    default:
      return "modified";
  }
}

/** Parse `git status --porcelain=v2 -z --branch`. */
export function parseStatus(output: string): RepoStatus {
  const status: RepoStatus = { branch: null, ahead: 0, behind: 0, files: [], clean: true };
  const tokens = output.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const line = tokens[i];
    if (!line) continue;
    if (line.startsWith("# branch.head ")) {
      const head = line.slice("# branch.head ".length);
      status.branch = head === "(detached)" ? null : head;
    } else if (line.startsWith("# branch.ab ")) {
      const match = /\+(\d+) -(\d+)/.exec(line);
      status.ahead = Number(match?.[1] ?? 0);
      status.behind = Number(match?.[2] ?? 0);
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const renamed = line.startsWith("2 ");
      const path = afterFields(line, renamed ? 9 : 8);
      // With -z the original path of a rename follows as its own token.
      const origPath = renamed ? tokens[++i] : undefined;
      const [index, tree] = [line[2] ?? ".", line[3] ?? "."];
      for (const [letter, staged] of [
        [index, true],
        [tree, false],
      ] as const) {
        if (letter === ".") continue;
        const state = stateOf(letter);
        status.files.push({
          path,
          state,
          staged,
          ...(state === "renamed" && origPath ? { origPath } : {}),
        });
      }
    } else if (line.startsWith("u ")) {
      status.files.push({ path: afterFields(line, 10), state: "conflicted", staged: false });
    } else if (line.startsWith("? ")) {
      status.files.push({ path: line.slice(2), state: "untracked", staged: false });
    }
  }
  status.clean = status.files.length === 0;
  return status;
}

function parseLog(output: string): CommitInfo[] {
  const commits: CommitInfo[] = [];
  for (const record of output.split("\0")) {
    const fields = record.replace(/^\n+/, "").split(UNIT);
    if (fields.length < 7) continue;
    const [
      hash = "",
      shortHash = "",
      authorName = "",
      authorEmail = "",
      time = "0",
      trailers = "",
    ] = fields;
    commits.push({
      hash,
      shortHash,
      authorName,
      authorEmail,
      time: Number(time) * 1000,
      coAuthors: trailers
        .split(GROUP)
        .map((value) => value.trim())
        .filter(Boolean),
      // A message may itself contain the separator; everything after field six is message.
      message: fields.slice(6).join(UNIT).trimEnd(),
    });
  }
  return commits;
}

function withTrailers(message: string, coAuthors: Identity[]): string {
  const text = message.replace(/\r\n/g, "\n").trim();
  if (coAuthors.length === 0) return `${text}\n`;
  const paragraphs = text.split(/\n{2,}/);
  const last = paragraphs[paragraphs.length - 1] ?? "";
  // Trailers must form the final paragraph; join an existing trailer block, else start one.
  const lastIsTrailers =
    paragraphs.length > 1 && last.split("\n").every((line) => /^[A-Za-z][A-Za-z-]*: \S/.test(line));
  const lines = coAuthors.map((who) => `Co-authored-by: ${who.name} <${who.email}>`);
  return `${text}${lastIsTrailers ? "\n" : "\n\n"}${lines.join("\n")}\n`;
}

async function ensureLines(file: string, wanted: string[]) {
  if (!existsSync(file)) {
    await writeFile(file, `${wanted.join("\n")}\n`, "utf8");
    return;
  }
  const current = await readFile(file, "utf8");
  const present = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missing = wanted.filter((line) => !present.has(line) && !present.has(`/${line}`));
  if (missing.length === 0) return;
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const gap = current.length === 0 || current.endsWith("\n") ? "" : eol;
  await writeFile(file, `${current}${gap}${missing.join(eol)}${eol}`, "utf8");
}

/** Open a site folder. The folder and the repository need not exist yet. */
export function openRepo(dir: string, options: OpenOptions = {}): SiteRepo {
  const root = resolve(dir);
  const localTimeout = options.timeoutMs ?? 30_000;
  const networkTimeout = options.networkTimeoutMs ?? 120_000;

  function raw(args: string[], o: { input?: string | Buffer; network?: boolean } = {}) {
    return runGit(root, args, {
      input: o.input,
      timeoutMs: o.network ? networkTimeout : localTimeout,
      env: options.env,
    });
  }

  function failure(args: string[], result: RunResult, code = classifyFailure(result.stderr)) {
    // Skip leading "-c key=value" pairs to name the subcommand.
    let i = 0;
    while (args[i] === "-c") i += 2;
    const fallback = `git ${args[i] ?? ""} failed with exit code ${result.code}`;
    return new GitError(code, summarize(result.stderr, fallback), result.stderr);
  }

  async function git(args: string[], o: { input?: string | Buffer; network?: boolean } = {}) {
    const result = await raw(args, o);
    if (result.code !== 0) throw failure(args, result);
    return result.stdout;
  }

  /** A query whose exit code 1 means "no": returns null then, throws on real errors. */
  async function ask(args: string[]): Promise<string | null> {
    const result = await raw(args);
    if (result.code === 0) return result.stdout.trim();
    if (result.code === 1 && result.stderr.trim() === "") return null;
    throw failure(args, result);
  }

  const currentBranch = () => ask(["symbolic-ref", "-q", "--short", "HEAD"]);
  const head = () => ask(["rev-parse", "-q", "--verify", "HEAD"]);
  const config = (key: string) => ask(["config", "--get", key]);
  const mergeInProgress = async () =>
    (await ask(["rev-parse", "-q", "--verify", "MERGE_HEAD"])) !== null;

  async function identityArgs(author?: Identity): Promise<string[]> {
    if (author) {
      const who = assertIdentity(author, "author");
      return ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`];
    }
    // Only fill in what is missing, and only for this one call: the user's
    // configuration is never written.
    const args: string[] = [];
    if (!(await config("user.name"))) args.push("-c", `user.name=${NEUTRAL_IDENTITY.name}`);
    if (!(await config("user.email"))) args.push("-c", `user.email=${NEUTRAL_IDENTITY.email}`);
    return args;
  }

  async function isRepo() {
    if (!existsSync(root)) return false;
    const result = await raw(["rev-parse", "--is-inside-work-tree", "--show-cdup"]);
    if (result.code !== 0) return false;
    const [inside, cdup = ""] = result.stdout.split(/\r?\n/);
    return inside === "true" && cdup === "";
  }

  async function status() {
    return parseStatus(
      await git(["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"]),
    );
  }

  async function log(opts: { limit?: number; path?: string } = {}) {
    const limit = opts.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1)
      throw new GitError("rejected", `invalid limit ${limit}`);
    const args = ["log", "-z", `--max-count=${limit}`, `--format=${LOG_FORMAT}`, "--"];
    if (opts.path !== undefined) args.push(assertRepoPath(opts.path));
    const result = await raw(args);
    if (result.code !== 0) {
      // A repository without commits has no log; that is not an error.
      if (classifyFailure(result.stderr) !== "not_a_repo" && (await head()) === null) return [];
      throw failure(args, result);
    }
    return parseLog(result.stdout);
  }

  async function hasConflictMarkers(path: string) {
    try {
      const text = await readFile(join(root, ...path.split("/")), "utf8");
      return /^<{7}( |$)/m.test(text) && /^>{7}( |$)/m.test(text);
    } catch {
      return false;
    }
  }

  /**
   * Git refuses a merge that would write over a file it does not track. That is what a
   * first pull into a starter folder meets: `.gitignore` and `.gitattributes` are there
   * already, perhaps a whole starter site. Untracked files the merge would create are
   * removed first when nothing is lost by it: a file equal to the incoming one, and the
   * two generated files whatever they hold. Any other difference is someone's work, so
   * the pull stops before touching anything. Returns what was removed, to put back
   * should the merge fail.
   */
  async function clearTheWay(
    before: string | null,
    untracked: string[],
    /** The commit the work tree is about to move to, when it is not a merge of FETCH_HEAD. */
    target?: string,
  ): Promise<Map<string, Buffer>> {
    const setAside = new Map<string, Buffer>();
    if (untracked.length === 0) return setAside;
    const source = target ?? "FETCH_HEAD";
    const incoming =
      before === null
        ? await git(["ls-tree", "-r", "-z", "--name-only", "FETCH_HEAD"])
        : target !== undefined
          ? await git(["diff", "--name-only", "-z", "--diff-filter=A", "HEAD", target])
          : // Three dots: what the remote added since the common ancestor. Unrelated
            // histories have none, and the merge itself reports that.
            ((await raw(["diff", "--name-only", "-z", "--diff-filter=A", "HEAD...FETCH_HEAD"]))
              .stdout ?? "");
    const created = new Set(incoming.split("\0").filter(Boolean));
    const inTheWay = untracked.filter((path) => created.has(path));
    const differing: string[] = [];
    const removable: string[] = [];
    for (const path of inTheWay) {
      const theirs = await ask(["rev-parse", "-q", "--verify", `${source}:${path}`]);
      // Hashed the way `git add` would, so line endings alone are not a difference.
      const ours = (
        await git(["hash-object", `--path=${path}`, "--stdin"], {
          input: await readFile(join(root, ...path.split("/"))),
        })
      ).trim();
      if (ours === theirs || GENERATED.has(path)) removable.push(path);
      else differing.push(path);
    }
    if (differing.length > 0)
      throw new GitError(
        "conflict",
        `these files exist here and, with other content, in the version being pulled: ${differing
          .sort()
          .join(", ")}. Move or delete them, or save them as a version first, then pull again`,
      );
    for (const path of removable) {
      const file = join(root, ...path.split("/"));
      setAside.set(path, await readFile(file));
      await rm(file, { force: true });
    }
    return setAside;
  }

  /** What was moved out of the way goes back as it was. */
  async function putBack(setAside: Map<string, Buffer>) {
    for (const [path, bytes] of setAside)
      await writeFile(join(root, ...path.split("/")), bytes).catch(() => {});
  }

  /** The checks every pull starts with, then the fetch. Nothing local changes. */
  async function fetchForMerge(opts: { remote?: string; branch?: string }) {
    if (await mergeInProgress())
      throw new GitError("conflict", "a merge is already in progress; finish or abort it first");
    const { branch: current, files } = await status();
    // Merging over unsaved work cannot always be undone, so it is not attempted.
    if (files.some((f) => f.state !== "untracked"))
      throw new GitError("rejected", "save your changes as a version before pulling");

    const { remote, branch } = await fetchBranch(current, opts);
    return { before: await head(), untracked: files.map((f) => f.path), remote, branch };
  }

  /** Fetch one branch: the one asked for, else the one the current branch follows. */
  async function fetchBranch(current: string | null, opts: { remote?: string; branch?: string }) {
    const tracked = current ? await config(`branch.${current}.remote`) : null;
    const merge = current ? await config(`branch.${current}.merge`) : null;
    const remote = assertRemoteName(opts.remote ?? tracked ?? "origin");
    const branch = opts.branch
      ? assertBranchName(opts.branch)
      : (merge?.replace(/^refs\/heads\//, "") ?? current);
    if (!branch) throw new GitError("failed", "not on a branch, so there is nothing to pull");

    await git(["fetch", "--", remote, `refs/heads/${branch}`], { network: true });
    return { remote, branch };
  }

  /**
   * Merge HEAD and FETCH_HEAD in the object store only: no file, no index entry and no
   * ref changes. Null when this cannot be done (unrelated histories, a Git older than
   * 2.38); the real merge then reports what is wrong.
   */
  async function dryMerge(extra: string[]): Promise<{ tree: string; conflicts: string[] } | null> {
    if (options.mergeInMemory === false) return null;
    const result = await raw([
      "merge-tree",
      "--write-tree",
      "--name-only",
      "-z",
      "--no-messages",
      ...extra,
      "HEAD",
      "FETCH_HEAD",
    ]);
    if (result.code !== 0 && result.code !== 1) return null;
    const [tree = "", ...paths] = result.stdout.split("\0");
    if (!/^[0-9a-f]{40,64}$/.test(tree)) return null;
    const conflicts = [...new Set(paths.filter(Boolean))];
    // Exit code 1 means "conflicted" even if no path was named.
    if (result.code === 1 && conflicts.length === 0) return null;
    return { tree, conflicts };
  }

  async function conflictResult(conflicts: string[]): Promise<PullResult> {
    const theirs = await ask(["rev-parse", "-q", "--verify", "FETCH_HEAD^{commit}"]);
    return { updated: false, conflicts, ...(theirs ? { theirs } : {}) };
  }

  /** Merge what was fetched into the work tree, leaving no merge open whatever happens. */
  async function mergeFetched(before: string | null, untracked: string[]): Promise<PullResult> {
    const setAside = await clearTheWay(before, untracked);
    const args = [...(await identityArgs()), "merge", "--no-edit", "FETCH_HEAD"];
    const result = await raw(args);
    if (result.code === 0) {
      // The remote's ignore file replaced the generated one; the working database
      // must stay ignored whatever it says.
      if (setAside.has(".gitignore")) await ensureLines(join(root, ".gitignore"), IGNORED);
      return { updated: (await head()) !== before, conflicts: [] };
    }

    // Reached with a conflict only when it could not be seen beforehand. The files hold
    // conflict markers now, so the merge is taken back before anyone can read them.
    const unmerged = await raw(["diff", "--name-only", "--diff-filter=U", "-z"]);
    const conflicts = unmerged.stdout.split("\0").filter(Boolean);
    if (await mergeInProgress()) await git(["merge", "--abort"]);
    await putBack(setAside);
    if (conflicts.length > 0) return conflictResult(conflicts);
    throw failure(args, result);
  }

  function treeReader(tree: string): TreeReader {
    return {
      async paths() {
        const output = await git(["ls-tree", "-r", "-z", "--name-only", tree]);
        return output.split("\0").filter(Boolean);
      },
      async read(path) {
        const result = await raw(["cat-file", "blob", `${tree}:${assertRepoPath(path)}`]);
        return result.code === 0 ? result.stdout : null;
      },
    };
  }

  return {
    dir: root,
    isRepo,
    status,
    log,

    async init(opts = {}) {
      const branch = assertBranchName(opts.defaultBranch ?? "main");
      await mkdir(root, { recursive: true });
      if (!(await isRepo())) await git(["init", `--initial-branch=${branch}`]);
      await ensureLines(join(root, ".gitignore"), IGNORED);
      const attributes = join(root, ".gitattributes");
      // Site files are LF everywhere, so a Windows checkout does not rewrite every line.
      if (!existsSync(attributes)) await writeFile(attributes, "* text=auto eol=lf\n", "utf8");
    },

    async commit(opts) {
      if (typeof opts.message !== "string" || opts.message.trim() === "")
        throw new GitError("rejected", "a commit message is required");
      const coAuthors = (opts.coAuthors ?? []).map((who) => assertIdentity(who, "co-author"));
      const paths = opts.paths?.map(assertRepoPath);
      const identity = await identityArgs(opts.author);

      const inPaths = (path: string) =>
        !paths || paths.some((p) => path === p || path.startsWith(`${p}/`));
      const merging = await mergeInProgress();
      // What this commit would contain: whatever is staged already plus what we stage.
      const files = (await status()).files.filter(
        (f) => f.staged || inPaths(f.path) || (f.origPath !== undefined && inPaths(f.origPath)),
      );

      const secrets = new Set(
        files.filter((f) => f.state !== "deleted" && isSecretPath(f.path)).map((f) => f.path),
      );
      // Ignored files never show in status, so check what was asked for by name too.
      for (const path of paths ?? [])
        if (isSecretPath(path) && existsSync(join(root, ...path.split("/")))) secrets.add(path);
      if (secrets.size > 0)
        throw new GitError(
          "rejected",
          `refusing to commit files that look like secrets: ${[...secrets].sort().join(", ")}`,
        );

      if (files.length === 0 && !merging)
        throw new GitError("nothing_to_commit", "there are no changes to save");

      const unresolved: string[] = [];
      for (const file of files)
        if (file.state === "conflicted" && (await hasConflictMarkers(file.path)))
          unresolved.push(file.path);
      if (unresolved.length > 0)
        throw new GitError(
          "conflict",
          `resolve the conflict markers first: ${unresolved.sort().join(", ")}`,
        );

      if (paths) {
        // Paths go over stdin: no command-line length limit, nothing to quote.
        await git(["add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], {
          input: paths.join("\0"),
        });
      } else {
        await git(["add", "--all"]);
      }

      // Exit code 1 means the index differs from HEAD.
      const staged = await raw(["diff", "--cached", "--quiet"]);
      if (staged.code === 0 && !merging)
        throw new GitError("nothing_to_commit", "there are no changes to save");

      await git([...identity, "commit", "--cleanup=whitespace", "--file=-"], {
        input: withTrailers(opts.message, coAuthors),
      });
      const [commit] = await log({ limit: 1 });
      if (!commit) throw new GitError("failed", "the commit was not recorded");
      return commit;
    },

    async diffStat(from, to, opts = {}) {
      let base = from === undefined ? await head() : assertRef(from);
      // Before the first commit, compare against the empty tree.
      base ??= (await git(["hash-object", "-t", "tree", "--stdin"])).trim();
      const revs = to === undefined ? [base] : [base, assertRef(to)];
      const output = await git([
        "diff",
        "--numstat",
        "-z",
        "--no-ext-diff",
        ...(opts.renames === false ? ["--no-renames"] : []),
        "--end-of-options",
        ...revs,
        "--",
      ]);
      const stats: { path: string; additions: number; deletions: number }[] = [];
      const tokens = output.split("\0");
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token) continue;
        const [added = "", deleted = "", ...rest] = token.split("\t");
        let path = rest.join("\t");
        // A rename has an empty path here, followed by the old and the new path.
        if (path === "") {
          path = tokens[i + 2] ?? "";
          i += 2;
        }
        // Binary files report "-".
        stats.push({ path, additions: Number(added) || 0, deletions: Number(deleted) || 0 });
      }
      return stats;
    },

    async readFileAt(ref, path) {
      const spec = `${assertRef(ref)}:${assertRepoPath(path)}`;
      const result = await raw(["cat-file", "blob", spec]);
      if (result.code === 0) return result.stdout;
      const known = await raw([
        "rev-parse",
        "-q",
        "--verify",
        "--end-of-options",
        `${ref}^{commit}`,
      ]);
      if (known.code !== 0) {
        if (classifyFailure(known.stderr) === "not_a_repo") throw failure(["rev-parse"], known);
        throw new GitError("failed", `unknown version ${ref}`, known.stderr);
      }
      return null;
    },

    async branches() {
      const current = await currentBranch();
      const output = await git(["for-each-ref", "--format=%(refname:short)", "refs/heads/"]);
      const all = output.split(/\r?\n/).filter(Boolean);
      // Before the first commit the current branch exists in name only.
      if (current && !all.includes(current)) all.unshift(current);
      return { current, all };
    },

    async createBranch(name, opts = {}) {
      assertBranchName(name);
      const args = opts.checkout
        ? ["switch", "--create", name]
        : ["branch", "--end-of-options", name];
      const result = await raw(args);
      if (result.code !== 0)
        throw failure(
          args,
          result,
          /already exists/i.test(result.stderr) ? "rejected" : classifyFailure(result.stderr),
        );
    },

    async checkout(name) {
      assertBranchName(name);
      const { files } = await status();
      if (files.length > 0)
        throw new GitError(
          "rejected",
          `save or discard your changes before switching (${files.length} changed file${files.length === 1 ? "" : "s"})`,
        );
      await git(["switch", "--end-of-options", name]);
    },

    async remotes() {
      const output = await ask(["config", "--local", "-z", "--get-regexp", "^remote\\..*\\.url$"]);
      const seen = new Map<string, string>();
      for (const entry of (output ?? "").split("\0")) {
        // Each entry is "key\nvalue".
        const split = entry.indexOf("\n");
        if (split < 0) continue;
        const name = entry.slice(0, split).trim().slice("remote.".length, -".url".length);
        if (name && !seen.has(name)) seen.set(name, entry.slice(split + 1));
      }
      return [...seen].map(([name, url]) => ({ name, url }));
    },

    async setRemote(name, url) {
      assertRemoteName(name);
      assertRemoteUrl(url);
      const exists = (await config(`remote.${name}.url`)) !== null;
      await git(["remote", exists ? "set-url" : "add", "--", name, url]);
    },

    async push(opts = {}) {
      const branch = opts.branch ? assertBranchName(opts.branch) : await currentBranch();
      if (!branch) throw new GitError("failed", "not on a branch, so there is nothing to push");
      const tracked = await config(`branch.${branch}.remote`);
      const remote = assertRemoteName(opts.remote ?? tracked ?? "origin");
      const args = ["push", "--porcelain"];
      // Track the remote branch on the first push so status can report ahead and behind.
      if (opts.setUpstream ?? tracked === null) args.push("--set-upstream");
      args.push("--", remote, `refs/heads/${branch}:refs/heads/${branch}`);
      const result = await raw(args, { network: true });
      if (result.code === 0) return;
      const code = classifyFailure(result.stderr);
      // In porcelain output a line flagged "!" is a ref the remote refused.
      const refused = /^!\t/m.test(result.stdout);
      throw failure(args, result, refused && code === "failed" ? "rejected" : code);
    },

    async exportTo(ref, folder) {
      const own = await mkdtemp(join(tmpdir(), "cms-index-"));
      const o = { indexFile: join(own, "index"), timeoutMs: networkTimeout, env: options.env };
      try {
        const prefix = `${resolve(folder).replaceAll("\\", "/")}/`;
        for (const args of [
          ["read-tree", `${assertRef(ref)}^{tree}`],
          ["-c", "core.autocrlf=false", "checkout-index", "--all", `--prefix=${prefix}`],
        ]) {
          const result = await runGit(root, args, o);
          if (result.code !== 0) throw failure(args, result);
        }
      } finally {
        await rm(own, { recursive: true, force: true });
      }
    },

    async addWorktree(folder, branch) {
      assertBranchName(branch);
      const target = resolve(folder);
      if (existsSync(target)) {
        // Git keeps absolute paths on both sides; this corrects them after a move.
        await git(["worktree", "repair", target]);
        return;
      }
      await git(["worktree", "prune"]);
      const known = await ask(["rev-parse", "-q", "--verify", `refs/heads/${branch}`]);
      await git(
        known === null
          ? ["worktree", "add", "--quiet", "-b", branch, target, "HEAD"]
          : ["worktree", "add", "--quiet", target, branch],
      );
    },

    async removeWorktree(folder, branch) {
      assertBranchName(branch);
      await rm(resolve(folder), { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
      await git(["worktree", "prune"]);
      const known = await ask(["rev-parse", "-q", "--verify", `refs/heads/${branch}`]);
      if (known !== null) await git(["branch", "--quiet", "-D", "--end-of-options", branch]);
    },

    async pushFolder(opts) {
      const branch = assertBranchName(opts.branch);
      const remote = assertRemoteName(opts.remote ?? "origin");
      if (branch === (await currentBranch()))
        throw new GitError("rejected", `"${branch}" is the branch the site itself is on`);
      const kept = `refs/cms/${branch}`;
      const fetched = await raw(
        ["fetch", "--no-tags", "--", remote, `+refs/heads/${branch}:${kept}`],
        { network: true },
      );
      const missing = /couldn't find remote ref/i.test(fetched.stderr);
      if (fetched.code !== 0 && !missing) throw failure(["fetch"], fetched);
      const parent = missing ? null : (await git(["rev-parse", "--verify", kept])).trim();
      if (parent && (await raw(["cat-file", "-e", `${parent}:${opts.marker}`])).code !== 0)
        throw new GitError(
          "rejected",
          `the branch "${branch}" was not made by publishing; choose another name, or delete it`,
        );

      const own = await mkdtemp(join(tmpdir(), "cms-index-"));
      let tree: string;
      try {
        const gitDir = (await git(["rev-parse", "--absolute-git-dir"])).trim();
        const inFolder = async (...args: string[]) => {
          const all = [`--git-dir=${gitDir}`, `--work-tree=${opts.folder}`, ...args];
          const result = await runGit(opts.folder, all, {
            indexFile: join(own, "index"),
            timeoutMs: networkTimeout,
            env: options.env,
          });
          if (result.code !== 0) throw failure(args, result);
          return result.stdout.trim();
        };
        // Exactly the bytes that were built, whatever this machine does to line ends or ignores.
        await inFolder("-c", "core.autocrlf=false", "add", "--all", "--force", "--", ".");
        tree = await inFolder("write-tree");
      } finally {
        await rm(own, { recursive: true, force: true });
      }
      if (parent && (await git(["rev-parse", `${parent}^{tree}`])).trim() === tree) return null;
      const commit = (
        await git(
          [
            ...(await identityArgs()),
            "commit-tree",
            tree,
            ...(parent ? ["-p", parent] : []),
            "-F",
            "-",
          ],
          { input: opts.message },
        )
      ).trim();
      const args = ["push", "--porcelain", "--", remote, `${commit}:refs/heads/${branch}`];
      const pushed = await raw(args, { network: true });
      if (pushed.code !== 0)
        throw failure(
          args,
          pushed,
          /^!\t/m.test(pushed.stdout) ? "rejected" : classifyFailure(pushed.stderr),
        );
      return commit;
    },

    async fetch(opts = {}) {
      await fetchBranch(await currentBranch(), opts);
    },

    async pull(opts = {}) {
      const { before, untracked } = await fetchForMerge(opts);
      if (before !== null) {
        const dry = await dryMerge([]);
        if (dry?.conflicts.length) return conflictResult(dry.conflicts);
      }
      return mergeFetched(before, untracked);
    },

    async resolvePull(opts) {
      if (opts.keep !== "mine" && opts.keep !== "theirs")
        throw new GitError("rejected", 'keep must be "mine" or "theirs"');
      const { before, untracked, remote, branch } = await fetchForMerge(opts);
      const theirs = (await git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"])).trim();
      if (opts.expect !== undefined && opts.expect !== theirs)
        throw new GitError(
          "rejected",
          "the published version changed after the conflict was shown; pull again to see what clashes now",
        );
      const plain = before === null ? null : await dryMerge([]);
      // No history here, histories that do not meet, a Git without this kind of merge:
      // nothing this can settle, and the ordinary pull says what is wrong.
      if (before === null || plain === null || plain.conflicts.length === 0) {
        const pulled = await mergeFetched(before, untracked);
        if (pulled.conflicts.length > 0)
          throw new GitError(
            "conflict",
            "this Git cannot settle the conflict without touching the files; nothing was changed",
          );
        return { updated: pulled.updated, resolution: "none" };
      }

      const mine = opts.keep === "mine";
      const candidates: { tree: string; resolution: "merged" | "whole"; checked: boolean }[] = [];
      // Changes on both sides, the kept side winning each clash. What a favoured side
      // cannot decide (one deleted what the other edited) leaves this merge conflicted.
      const favoured = await dryMerge(["-X", mine ? "ours" : "theirs"]);
      if (favoured && favoured.conflicts.length === 0)
        candidates.push({ tree: favoured.tree, resolution: "merged", checked: true });
      candidates.push({
        tree: (await git(["rev-parse", "--verify", `${mine ? "HEAD" : theirs}^{tree}`])).trim(),
        resolution: "whole",
        // The content saved here is what is on screen now; there is nothing to protect it from.
        checked: !mine,
      });

      let refusal = "";
      for (const candidate of candidates) {
        const reason =
          candidate.checked && opts.check ? await opts.check(treeReader(candidate.tree)) : null;
        if (reason !== null) {
          refusal = reason;
          continue;
        }
        const message =
          `Merge ${remote}/${branch}, ${mine ? "keeping this version" : "taking the published version"}` +
          ` ${candidate.resolution === "merged" ? "where the two clash" : "as a whole"}\n`;
        const commit = (
          await git(
            [
              ...(await identityArgs()),
              "commit-tree",
              candidate.tree,
              "-p",
              before,
              "-p",
              theirs,
              "-F",
              "-",
            ],
            { input: message },
          )
        ).trim();
        const setAside = await clearTheWay(before, untracked, commit);
        // The new commit descends from HEAD, so this only moves forward: it cannot
        // conflict and never writes a half-merged file.
        const args = ["merge", "--ff-only", commit];
        const result = await raw(args);
        if (result.code !== 0) {
          await putBack(setAside);
          throw failure(args, result);
        }
        if (setAside.has(".gitignore")) await ensureLines(join(root, ".gitignore"), IGNORED);
        return { updated: true, resolution: candidate.resolution };
      }
      throw new GitError(
        "rejected",
        `the published version cannot be used as it is (${refusal}); nothing was changed`,
      );
    },

    async abortMerge() {
      if (await mergeInProgress()) await git(["merge", "--abort"]);
    },
  };
}

/**
 * Clone `url` into `dir`, which must be missing or empty. Uses the same transports, the
 * same refusal to prompt and the same time limit as fetch and push. A clone that fails
 * leaves nothing behind: a folder made here is removed, an empty one is emptied again.
 */
export async function clone(url: string, dir: string, opts: CloneOptions = {}): Promise<SiteRepo> {
  assertRemoteUrl(url);
  const root = resolve(dir);
  const args = ["clone", "--progress"];
  if (opts.branch !== undefined) args.push(`--branch=${assertBranchName(opts.branch)}`);
  if (opts.depth !== undefined) {
    if (!Number.isInteger(opts.depth) || opts.depth < 1)
      throw new GitError("rejected", `invalid depth ${opts.depth}`);
    args.push(`--depth=${opts.depth}`);
  }
  args.push("--", url, root);

  const existed = existsSync(root);
  if (existed) {
    let names: string[];
    try {
      names = await readdir(root);
    } catch {
      throw new GitError("rejected", `${root} is not a folder`);
    }
    if (names.length > 0)
      throw new GitError("rejected", `${root} is not empty; clone into a new or empty folder`);
  }
  // The first folder that exists: git needs somewhere to run, and must not find a
  // repository above the target.
  let cwd = dirname(root);
  while (!existsSync(cwd) && dirname(cwd) !== cwd) cwd = dirname(cwd);

  const undo = async () => {
    if (!existed) await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    else
      for (const name of await readdir(root).catch(() => [] as string[]))
        await rm(join(root, name), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  };

  let pending = "";
  const onStderr = opts.onProgress
    ? (chunk: string) => {
        // Git redraws a progress line with a carriage return.
        const lines = (pending + chunk).split(/[\r\n]+/);
        pending = lines.pop() ?? "";
        for (const line of lines) if (line.trim() !== "") opts.onProgress?.(line.trim());
      }
    : undefined;

  let result: RunResult;
  try {
    result = await runGit(cwd, args, {
      timeoutMs: opts.timeoutMs ?? 120_000,
      env: opts.env,
      onStderr,
    });
  } catch (error) {
    await undo();
    throw error;
  }
  if (result.code !== 0) {
    await undo();
    throw new GitError(
      classifyFailure(result.stderr),
      summarize(result.stderr, `git clone failed with exit code ${result.code}`),
      result.stderr,
    );
  }
  if (pending.trim() !== "") opts.onProgress?.(pending.trim());
  return openRepo(root, { env: opts.env });
}
