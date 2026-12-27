import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { classifyFailure, GitError } from "./errors.ts";
import { clone, openRepo, parseStatus, type SiteRepo } from "./repo.ts";

// Everything happens under one temporary folder whose name contains a space, with a
// private, empty git configuration: no identity, no credential helper, no autocrlf.
let base: string;
let env: Record<string, string | undefined>;
let counter = 0;

// Each step starts a git process, which is slow on Windows.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "cms git "));
  const config = join(base, "empty.gitconfig");
  await writeFile(config, "");
  env = {
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: undefined,
    GIT_AUTHOR_EMAIL: undefined,
    GIT_COMMITTER_NAME: undefined,
    GIT_COMMITTER_EMAIL: undefined,
    EMAIL: undefined,
  };
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function fresh(name = "site"): string {
  counter += 1;
  return join(base, `${name} ${counter}`);
}

function open(dir: string): SiteRepo {
  return openRepo(dir, { env });
}

/** Plain git for test setup and for checking results independently of the wrapper. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, ...env, GIT_CEILING_DIRECTORIES: dirname(cwd) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function write(dir: string, path: string, content: string) {
  const file = join(dir, ...path.split("/"));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, "utf8");
}

async function failure(promise: Promise<unknown>): Promise<GitError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(GitError);
    return error as GitError;
  }
  throw new Error("expected a GitError");
}

async function seeded(name?: string): Promise<{ dir: string; repo: SiteRepo }> {
  const dir = fresh(name);
  const repo = open(dir);
  await repo.init();
  await write(dir, "pages/index.page.html", "<h1>Home</h1>\n");
  await repo.commit({ message: "First version" });
  return { dir, repo };
}

describe("a site repo from scratch", () => {
  it("goes from init to history", async () => {
    const dir = fresh("my site");
    const repo = open(dir);

    expect(await repo.isRepo()).toBe(false);
    expect((await failure(repo.status())).code).toBe("not_a_repo");

    await repo.init();
    expect(await repo.isRepo()).toBe(true);
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(".cms/\nnode_modules/\n");
    expect(await readFile(join(dir, ".gitattributes"), "utf8")).toBe("* text=auto eol=lf\n");
    expect(await repo.log()).toEqual([]);
    expect(await repo.branches()).toEqual({ current: "main", all: ["main"] });

    await write(dir, "pages/index.page.html", "<h1>Home</h1>\n");
    await write(dir, "styles/classes.css", ".a {\n  color: red;\n}\n");
    const before = await repo.status();
    expect(before.branch).toBe("main");
    expect(before.clean).toBe(false);
    expect(before.files.map((f) => f.path).sort()).toEqual([
      ".gitattributes",
      ".gitignore",
      "pages/index.page.html",
      "styles/classes.css",
    ]);
    expect(before.files.every((f) => f.state === "untracked" && !f.staged)).toBe(true);
    // Untracked files are not part of a diff.
    expect((await repo.diffStat()).length).toBe(0);

    const first = await repo.commit({ message: "First version" });
    expect(first.hash).toMatch(/^[0-9a-f]{40,64}$/);
    expect(first.hash.startsWith(first.shortHash)).toBe(true);
    expect(first.message).toBe("First version");
    // No identity is configured anywhere, so the neutral one is used.
    expect(first.authorName).toBe("Site Editor");
    expect(first.authorEmail).toBe("editor@localhost");
    expect(Math.abs(first.time - Date.now())).toBeLessThan(120_000);
    expect(first.coAuthors).toEqual([]);

    expect((await repo.status()).clean).toBe(true);
    expect((await failure(repo.commit({ message: "Again" }))).code).toBe("nothing_to_commit");

    await write(dir, "pages/index.page.html", "<h1>Welcome</h1>\n<p>Hello</p>\n");
    await write(dir, "pages/about.page.html", "<h1>About</h1>\n");
    expect(await repo.diffStat()).toEqual([
      { path: "pages/index.page.html", additions: 2, deletions: 1 },
    ]);
    const modified = await repo.status();
    expect(modified.files).toContainEqual({
      path: "pages/index.page.html",
      state: "modified",
      staged: false,
    });

    const second = await repo.commit({
      message: "Second version\n\nWith a body.",
      author: { name: "Ada Lovelace", email: "ada@example.com" },
    });
    expect(second.authorName).toBe("Ada Lovelace");
    expect(second.authorEmail).toBe("ada@example.com");
    expect(second.message).toBe("Second version\n\nWith a body.");
    // The committer is the same person; nothing was written to any configuration.
    expect(git(dir, "log", "-1", "--format=%cn <%ce>").trim()).toBe(
      "Ada Lovelace <ada@example.com>",
    );
    expect(git(dir, "config", "--list", "--local")).not.toMatch(/user\./);

    const history = await repo.log();
    expect(history.map((c) => c.message.split("\n")[0])).toEqual([
      "Second version",
      "First version",
    ]);
    expect(await repo.log({ limit: 1 })).toEqual([second]);
    expect((await repo.log({ path: "pages/about.page.html" })).map((c) => c.hash)).toEqual([
      second.hash,
    ]);

    const stat = await repo.diffStat(first.hash, second.hash);
    expect(stat).toEqual([
      { path: "pages/about.page.html", additions: 1, deletions: 0 },
      { path: "pages/index.page.html", additions: 2, deletions: 1 },
    ]);
    expect(await repo.diffStat(first.hash)).toEqual(stat);

    expect(await repo.readFileAt(first.hash, "pages/index.page.html")).toBe("<h1>Home</h1>\n");
    expect(await repo.readFileAt("HEAD", "pages\\index.page.html")).toBe(
      "<h1>Welcome</h1>\n<p>Hello</p>\n",
    );
    expect(await repo.readFileAt(first.hash, "pages/about.page.html")).toBeNull();
    expect(await repo.readFileAt("HEAD", "pages")).toBeNull();
    expect((await failure(repo.readFileAt("no-such-ref", "pages/index.page.html"))).code).toBe(
      "failed",
    );
  });

  it("keeps an existing .gitignore and .gitattributes", async () => {
    const dir = fresh();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".gitignore"), "dist/\r\nnode_modules/");
    await writeFile(join(dir, ".gitattributes"), "*.png binary\n");
    const repo = open(dir);
    await repo.init({ defaultBranch: "trunk" });
    await repo.init();
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(
      "dist/\r\nnode_modules/\r\n.cms/\r\n",
    );
    expect(await readFile(join(dir, ".gitattributes"), "utf8")).toBe("*.png binary\n");
    expect((await repo.status()).branch).toBe("trunk");
  });

  it("does not treat a folder inside another repo as a repo", async () => {
    const { dir } = await seeded();
    const inner = open(join(dir, "pages"));
    expect(await inner.isRepo()).toBe(false);
    expect((await failure(inner.status())).code).toBe("not_a_repo");
    expect((await failure(inner.commit({ message: "x" }))).code).toBe("not_a_repo");
  });

  it("stores files with LF endings", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "pages/crlf.page.html", "<p>one</p>\r\n<p>two</p>\r\n");
    await repo.commit({ message: "Windows line endings" });
    expect(await repo.readFileAt("HEAD", "pages/crlf.page.html")).toBe("<p>one</p>\n<p>two</p>\n");
  });
});

describe("status", () => {
  it("reports staged, unstaged, deleted, renamed and untracked files", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "a.txt", "a\n");
    await write(dir, "b.txt", "one\ntwo\nthree\nfour\n");
    await write(dir, "c.txt", "c\n");
    await repo.commit({ message: "More files" });

    await write(dir, "a.txt", "a staged\n");
    git(dir, "add", "a.txt");
    await write(dir, "a.txt", "a staged and edited\n");
    git(dir, "mv", "b.txt", "renamed.txt");
    await rm(join(dir, "c.txt"));
    await write(dir, "new.txt", "new\n");

    const { files, clean } = await repo.status();
    expect(clean).toBe(false);
    const sorted = [...files].sort(
      (x, y) => x.path.localeCompare(y.path) || Number(x.staged) - Number(y.staged),
    );
    expect(sorted).toEqual([
      { path: "a.txt", state: "modified", staged: false },
      { path: "a.txt", state: "modified", staged: true },
      { path: "c.txt", state: "deleted", staged: false },
      { path: "new.txt", state: "untracked", staged: false },
      { path: "renamed.txt", state: "renamed", staged: true, origPath: "b.txt" },
    ]);
  });

  it("round-trips non-ASCII and spaced file names", async () => {
    const { dir, repo } = await seeded();
    const names = [
      "pages/über uns.page.html",
      "資料/日本語 ファイル.txt",
      "assets/my photo (1).txt",
      "emoji 🎉.txt",
      // Windows has no such names, and control characters are refused everywhere.
      process.platform === "win32" ? "quo_te.txt" : 'quo"te.txt',
    ];
    for (const name of names) await write(dir, name, `${name}\n`);

    const untracked = (await repo.status()).files;
    expect(untracked.map((f) => f.path).sort()).toEqual([...names].sort());

    const commit = await repo.commit({ message: "Añadir páginas – 日本語" });
    expect(commit.message).toBe("Añadir páginas – 日本語");
    expect((await repo.status()).clean).toBe(true);
    expect((await repo.diffStat("HEAD~1", "HEAD")).map((s) => s.path).sort()).toEqual(
      [...names].sort(),
    );
    for (const name of names) expect(await repo.readFileAt("HEAD", name)).toBe(`${name}\n`);
    expect((await repo.log({ path: "資料/日本語 ファイル.txt" })).length).toBe(1);

    await write(dir, "pages/über uns.page.html", "changed\n");
    expect((await repo.status()).files).toEqual([
      { path: "pages/über uns.page.html", state: "modified", staged: false },
    ]);
  });

  it("parses rename records, whose original path is a separate token", () => {
    const output = [
      "# branch.oid 1234",
      "# branch.head (detached)",
      "# branch.ab +3 -2",
      "2 R. N... 100644 100644 100644 aaaa bbbb R100 new name.txt",
      "old name.txt",
      "u UU N... 100644 100644 100644 100644 aaaa bbbb cccc both changed.txt",
      "! ignored.txt",
      "",
    ].join("\0");
    expect(parseStatus(output)).toEqual({
      branch: null,
      ahead: 3,
      behind: 2,
      clean: false,
      files: [
        { path: "new name.txt", state: "renamed", staged: true, origPath: "old name.txt" },
        { path: "both changed.txt", state: "conflicted", staged: false },
      ],
    });
  });
});

describe("commit", () => {
  it("stages only the given paths", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "pages/a.page.html", "a\n");
    await write(dir, "pages/sub dir/b.page.html", "b\n");
    await write(dir, "styles/x.css", "x {}\n");
    // With globbing, "[literal].txt" would select l.txt instead of the file of that name.
    await write(dir, "[literal].txt", "not a glob\n");
    await write(dir, "l.txt", "l\n");
    await write(dir, "other.txt", "other\n");

    const commit = await repo.commit({
      message: "Pages only",
      paths: ["pages/a.page.html", "pages/sub dir", "[literal].txt"],
    });
    expect(git(dir, "show", "--name-only", "--format=", commit.hash).trim().split("\n")).toEqual([
      "[literal].txt",
      "pages/a.page.html",
      "pages/sub dir/b.page.html",
    ]);
    expect((await repo.status()).files.map((f) => f.path).sort()).toEqual([
      "l.txt",
      "other.txt",
      "styles/x.css",
    ]);
    expect((await failure(repo.commit({ message: "x", paths: ["pages"] }))).code).toBe(
      "nothing_to_commit",
    );
  });

  it("records co-authors as trailers and reads them back", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "pages/index.page.html", "<h1>By an agent</h1>\n");
    const commit = await repo.commit({
      message: "Home: restyle 2 elements\n\n- Home (/): restyle 2 elements",
      author: { name: "Ada", email: "ada@example.com" },
      coAuthors: [
        { name: "Layout Agent", email: "layout@agents.localhost" },
        { name: "Copy Agent", email: "copy@agents.localhost" },
      ],
    });
    expect(commit.coAuthors).toEqual([
      "Layout Agent <layout@agents.localhost>",
      "Copy Agent <copy@agents.localhost>",
    ]);
    expect(git(dir, "log", "-1", "--format=%B").trimEnd()).toBe(
      [
        "Home: restyle 2 elements",
        "",
        "- Home (/): restyle 2 elements",
        "",
        "Co-authored-by: Layout Agent <layout@agents.localhost>",
        "Co-authored-by: Copy Agent <copy@agents.localhost>",
      ].join("\n"),
    );
    expect((await repo.log({ limit: 1 }))[0]?.coAuthors).toEqual(commit.coAuthors);
    expect((await repo.log())[1]?.coAuthors).toEqual([]);
  });

  it("rejects malformed messages and identities", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "x.txt", "x\n");
    expect((await failure(repo.commit({ message: "  " }))).code).toBe("rejected");
    expect(
      (await failure(repo.commit({ message: "x", author: { name: "A\nB", email: "a@b.c" } }))).code,
    ).toBe("rejected");
    expect(
      (
        await failure(
          repo.commit({ message: "x", coAuthors: [{ name: "Eve", email: "e@x>\nSigned: y" }] }),
        )
      ).code,
    ).toBe("rejected");
    expect((await repo.log()).length).toBe(1);
  });

  it("refuses to commit secrets", async () => {
    const { dir, repo } = await seeded();
    const secrets = [
      ".env",
      ".env.local",
      "config/.env.production",
      "certs/server.pem",
      "certs/private.key",
      "keys/id_rsa",
      "keys/id_rsa.pub",
      ".cms/working.db",
    ];
    for (const path of secrets) await write(dir, path, "secret\n");
    await write(dir, ".env.example", "KEY=\n");
    await write(dir, "pages/index.page.html", "<h1>Changed</h1>\n");
    // The site ignores .cms/ already; remove that to prove the check does not rely on it.
    await writeFile(join(dir, ".gitignore"), "node_modules/\n");

    const refused = await failure(repo.commit({ message: "Oops" }));
    expect(refused.code).toBe("rejected");
    for (const path of secrets) expect(refused.message).toContain(path);
    expect(refused.message).not.toContain(".env.example");
    // Nothing was staged or committed.
    expect((await repo.status()).files.every((f) => !f.staged)).toBe(true);
    expect((await repo.log()).length).toBe(1);

    for (const path of [".env", "certs", ".cms/working.db", "keys/id_rsa"]) {
      const error = await failure(repo.commit({ message: "Oops", paths: [path] }));
      expect(error.code, path).toBe("rejected");
    }

    // The safe files can still be saved by naming them.
    const commit = await repo.commit({
      message: "Safe files",
      paths: ["pages", ".env.example", ".gitignore"],
    });
    expect(git(dir, "show", "--name-only", "--format=", commit.hash).trim().split("\n")).toEqual([
      ".env.example",
      ".gitignore",
      "pages/index.page.html",
    ]);
  });

  it("refuses an ignored secret named explicitly, and one staged by hand", async () => {
    const { dir, repo } = await seeded();
    await write(dir, ".cms/working.db", "db\n");
    expect((await repo.status()).clean).toBe(true);
    expect((await failure(repo.commit({ message: "x", paths: [".cms"] }))).code).toBe("rejected");

    await write(dir, "deploy.key", "key\n");
    await write(dir, "ok.txt", "ok\n");
    git(dir, "add", "deploy.key");
    const error = await failure(repo.commit({ message: "x", paths: ["ok.txt"] }));
    expect(error.code).toBe("rejected");
    expect(error.message).toContain("deploy.key");
  });

  it("lets a committed secret be deleted", async () => {
    const { dir, repo } = await seeded();
    await write(dir, ".env", "TOKEN=1\n");
    git(dir, "add", ".env");
    git(dir, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "-m", "by hand");
    await rm(join(dir, ".env"));
    await repo.commit({ message: "Remove the secret" });
    expect(await repo.readFileAt("HEAD", ".env")).toBeNull();
  });
});

describe("hostile input", () => {
  it("never lets a branch name, ref, remote or path become an option", async () => {
    const { dir, repo } = await seeded();
    await write(dir, "-x", "dash file\n");
    await write(dir, "ok.txt", "ok\n");
    const outside = join(base, "outside.txt");
    await writeFile(outside, "outside\n");

    const attempts: (() => Promise<unknown>)[] = [
      () => repo.createBranch("--upload-pack=touch pwned"),
      () => repo.createBranch("-D"),
      () => repo.createBranch("a..b"),
      () => repo.createBranch("has space"),
      () => repo.createBranch("ctrl\u0007char"),
      () => repo.createBranch("new\nline"),
      () => repo.createBranch(""),
      () => repo.createBranch("x.lock"),
      () => repo.createBranch("HEAD"),
      () => repo.checkout("--orphan=evil"),
      () => repo.checkout("-f"),
      () => repo.init({ defaultBranch: "--bare" }),
      () => repo.commit({ message: "x", paths: ["-x"] }),
      () => repo.commit({ message: "x", paths: ["--all"] }),
      () => repo.commit({ message: "x", paths: ["../outside.txt"] }),
      () => repo.commit({ message: "x", paths: ["pages/../../outside.txt"] }),
      () => repo.commit({ message: "x", paths: [outside] }),
      () => repo.commit({ message: "x", paths: ["/etc/passwd"] }),
      () => repo.commit({ message: "x", paths: [".git/config"] }),
      () => repo.commit({ message: "x", paths: ["a\0b"] }),
      () => repo.commit({ message: "x", paths: [""] }),
      () => repo.log({ path: "--output=pwned" }),
      () => repo.log({ path: "../outside.txt" }),
      () => repo.log({ limit: -1 }),
      () => repo.readFileAt("--help", "ok.txt"),
      () => repo.readFileAt("HEAD", "../outside.txt"),
      () => repo.readFileAt("HEAD:pages", "index.page.html"),
      () => repo.readFileAt("HEAD", "-x"),
      () => repo.diffStat("--output=pwned"),
      () => repo.diffStat("HEAD", "--no-index"),
      () => repo.diffStat("HEAD..HEAD"),
      () => repo.setRemote("--force", "https://example.com/x.git"),
      () => repo.setRemote("origin", "--upload-pack=touch pwned"),
      () => repo.setRemote("origin", "ext::sh -c 'touch pwned'"),
      () => repo.push({ remote: "--receive-pack=touch pwned" }),
      () => repo.push({ branch: "--force" }),
      () => repo.pull({ remote: "--upload-pack=touch pwned" }),
      () => repo.pull({ branch: "-X" }),
    ];
    for (const [index, attempt] of attempts.entries()) {
      const error = await failure(attempt());
      expect(error.code, `attempt ${index}: ${error.message}`).toBe("rejected");
    }

    // Nothing happened: same history, same branches, no remotes, no stray files.
    expect((await repo.log()).length).toBe(1);
    expect(await repo.branches()).toEqual({ current: "main", all: ["main"] });
    expect(await repo.remotes()).toEqual([]);
    expect(existsSync(join(dir, "pwned"))).toBe(false);
    expect((await repo.status()).files.every((f) => !f.staged)).toBe(true);

    // A file that merely looks like an option is still committed safely with everything else.
    await repo.commit({ message: "Everything" });
    expect(await repo.readFileAt("HEAD", "ok.txt")).toBe("ok\n");
    expect(git(dir, "show", "HEAD:./-x")).toBe("dash file\n");
  });
});

describe("branches", () => {
  it("creates and switches branches, refusing when the tree is dirty", async () => {
    const { dir, repo } = await seeded();
    await repo.createBranch("draft");
    expect(await repo.branches()).toEqual({ current: "main", all: ["draft", "main"] });
    expect((await failure(repo.createBranch("draft"))).code).toBe("rejected");

    await repo.createBranch("feature/new-hero", { checkout: true });
    expect((await repo.branches()).current).toBe("feature/new-hero");
    await write(dir, "pages/hero.page.html", "<h1>Hero</h1>\n");

    const dirty = await failure(repo.checkout("main"));
    expect(dirty.code).toBe("rejected");
    expect((await repo.status()).branch).toBe("feature/new-hero");

    await repo.commit({ message: "Add hero" });
    await repo.checkout("main");
    expect((await repo.status()).branch).toBe("main");
    expect(existsSync(join(dir, "pages", "hero.page.html"))).toBe(false);

    await write(dir, "pages/index.page.html", "<h1>Edited</h1>\n");
    expect((await failure(repo.checkout("draft"))).code).toBe("rejected");
    expect((await failure(open(dir).checkout("draft"))).message).toMatch(/1 changed file/);

    await repo.commit({ message: "Edit home" });
    await repo.checkout("feature/new-hero");
    expect(existsSync(join(dir, "pages", "hero.page.html"))).toBe(true);
    expect((await failure(repo.checkout("no-such-branch"))).code).toBe("failed");
  });
});

describe("push and pull through a bare repo", () => {
  it("fast-forwards, merges, reports rejection and conflicts", async () => {
    const origin = fresh("origin repo");
    await mkdir(origin, { recursive: true });
    git(origin, "init", "--bare", "--initial-branch=main");

    // Alice publishes the site.
    const { dir: aliceDir, repo: alice } = await seeded("alice");
    expect((await failure(alice.push())).code).toBe("failed");
    await alice.setRemote("origin", join(base, "wrong place"));
    await alice.setRemote("origin", origin);
    expect(await alice.remotes()).toEqual([{ name: "origin", url: origin }]);
    await alice.push();
    await write(aliceDir, "pages/about.page.html", "<h1>About</h1>\n");
    await alice.commit({ message: "Add about" });
    expect(await alice.status()).toMatchObject({ branch: "main", ahead: 1, behind: 0 });

    // Bob starts from an empty folder and pulls.
    const bobDir = fresh("bob");
    const bob = open(bobDir);
    await bob.init();
    await bob.setRemote("origin", origin);
    // Both sides wrote the same starter files; the pull adopts them without any cleanup.
    expect(await bob.pull()).toEqual({ updated: true, conflicts: [] });
    expect(await readFile(join(bobDir, "pages", "index.page.html"), "utf8")).toBe(
      "<h1>Home</h1>\n",
    );
    expect(await bob.pull()).toEqual({ updated: false, conflicts: [] });

    // Fast-forward.
    await alice.push();
    expect((await alice.status()).ahead).toBe(0);
    expect(await bob.pull()).toEqual({ updated: true, conflicts: [] });
    expect(existsSync(join(bobDir, "pages", "about.page.html"))).toBe(true);
    expect((await bob.log()).map((c) => c.message)).toEqual(["Add about", "First version"]);

    // Both change different files: Bob's push is refused, then a clean merge.
    await write(aliceDir, "pages/about.page.html", "<h1>About us</h1>\n");
    await alice.commit({ message: "Alice edits about" });
    await alice.push();
    await write(bobDir, "pages/index.page.html", "<h1>Home by Bob</h1>\n");
    await bob.commit({ message: "Bob edits home" });

    const refused = await failure(bob.push());
    expect(refused.code).toBe("rejected");
    expect(refused.stderr).not.toBe("");

    await write(bobDir, "pages/index.page.html", "<h1>Unsaved</h1>\n");
    expect((await failure(bob.pull())).code).toBe("rejected");
    await write(bobDir, "pages/index.page.html", "<h1>Home by Bob</h1>\n");

    expect(await bob.pull()).toEqual({ updated: true, conflicts: [] });
    expect(await readFile(join(bobDir, "pages", "about.page.html"), "utf8")).toBe(
      "<h1>About us</h1>\n",
    );
    const merge = (await bob.log({ limit: 1 }))[0];
    expect(merge?.authorName).toBe("Site Editor");
    await bob.push();
    expect(await bob.status()).toMatchObject({ ahead: 0, behind: 0, clean: true });
    expect(await alice.pull()).toEqual({ updated: true, conflicts: [] });

    // Both change the same line: a real conflict.
    await write(aliceDir, "pages/über uns.page.html", "<h1>Alice</h1>\n");
    await alice.commit({ message: "Alice adds a page" });
    await write(aliceDir, "pages/index.page.html", "<h1>Home by Alice</h1>\n");
    await write(aliceDir, "pages/über uns.page.html", "<h1>Alice again</h1>\n");
    await alice.commit({ message: "Alice edits home" });
    await alice.push();
    await write(bobDir, "pages/index.page.html", "<h1>Home by Bob again</h1>\n");
    await write(bobDir, "pages/über uns.page.html", "<h1>Bob</h1>\n");
    const bobCommit = await bob.commit({ message: "Bob edits home again" });
    expect((await failure(bob.push())).code).toBe("rejected");

    const tree = () => git(bobDir, "ls-files", "-s").concat(git(bobDir, "status", "--porcelain"));
    const treeBefore = tree();
    const pulled = await bob.pull();
    expect(pulled.updated).toBe(false);
    expect([...pulled.conflicts].sort()).toEqual([
      "pages/index.page.html",
      "pages/über uns.page.html",
    ]);
    expect(pulled.theirs).toBe(git(aliceDir, "rev-parse", "HEAD").trim());

    // Nothing was started: no merge to finish, no marker in any file, HEAD where it was.
    expect(existsSync(join(bobDir, ".git", "MERGE_HEAD"))).toBe(false);
    expect(tree()).toBe(treeBefore);
    expect((await bob.status()).clean).toBe(true);
    expect((await bob.log({ limit: 1 }))[0]?.hash).toBe(bobCommit.hash);
    expect(await readFile(join(bobDir, "pages", "index.page.html"), "utf8")).toBe(
      "<h1>Home by Bob again</h1>\n",
    );
    await bob.abortMerge();
    // Asking again gives the same answer and still changes nothing.
    expect((await bob.pull()).conflicts.length).toBe(2);
    expect(tree()).toBe(treeBefore);

    // A merge someone started by hand is theirs to finish: no pull on top of it, and no
    // saving of conflict markers.
    expect(() =>
      git(
        bobDir,
        "-c",
        "user.name=Bob",
        "-c",
        "user.email=bob@example.test",
        "merge",
        "FETCH_HEAD",
      ),
    ).toThrow();
    expect(existsSync(join(bobDir, ".git", "MERGE_HEAD"))).toBe(true);
    expect((await failure(bob.pull())).code).toBe("conflict");
    expect((await failure(bob.resolvePull({ keep: "mine" }))).code).toBe("conflict");
    const markers = await failure(bob.commit({ message: "Save anyway" }));
    expect(markers.code).toBe("conflict");
    expect(markers.message).toContain("pages/index.page.html");
    await write(bobDir, "pages/index.page.html", "<h1>Home by both</h1>\n");
    await write(bobDir, "pages/über uns.page.html", "<h1>Both</h1>\n");
    await bob.commit({ message: "Merge Alice's edits" });
    expect(git(bobDir, "rev-list", "--parents", "-1", "HEAD").trim().split(" ").length).toBe(3);
    await bob.push();
    expect(await alice.pull()).toEqual({ updated: true, conflicts: [] });
    expect(await readFile(join(aliceDir, "pages", "index.page.html"), "utf8")).toBe(
      "<h1>Home by both</h1>\n",
    );
  });
});

describe("settling a conflicting pull", () => {
  const PAGE = (middle: string) =>
    `<h1>Home</h1>\n<p>one</p>\n${middle}\n<p>three</p>\n<p>end</p>\n`;

  /** Alice and Bob share a history, then both change the same line of the home page. */
  async function clash() {
    const origin = fresh("origin repo");
    await mkdir(origin, { recursive: true });
    git(origin, "init", "--bare", "--initial-branch=main");
    const aliceDir = fresh("alice");
    const alice = open(aliceDir);
    await alice.init();
    await write(aliceDir, "pages/index.page.html", PAGE("<p>two</p>"));
    await write(aliceDir, "pages/about.page.html", "<h1>About</h1>\n");
    await alice.commit({ message: "First version" });
    await alice.setRemote("origin", origin);
    await alice.push();
    const bobDir = fresh("bob");
    const bob = await clone(origin, bobDir, { env });

    await write(aliceDir, "pages/index.page.html", PAGE("<p>Alice</p>"));
    await write(aliceDir, "pages/team.page.html", "<h1>Team</h1>\n");
    await alice.commit({ message: "Alice" });
    await alice.push();
    await write(bobDir, "pages/index.page.html", PAGE("<p>Bob</p>").replace("end", "Bob's end"));
    await write(bobDir, "pages/contact.page.html", "<h1>Contact</h1>\n");
    await bob.commit({ message: "Bob" });
    return { origin, alice, aliceDir, bob, bobDir };
  }
  const read = (dir: string, path: string) => readFile(join(dir, ...path.split("/")), "utf8");
  const parents = (dir: string) =>
    git(dir, "rev-list", "--parents", "-1", "HEAD").trim().split(" ").slice(1);

  it("keep mine: my side of the clash, their other changes, one merge commit", async () => {
    const { alice, aliceDir, bob, bobDir } = await clash();
    const mine = git(bobDir, "rev-parse", "HEAD").trim();
    const { theirs } = await bob.pull();
    const seen: string[] = [];
    const done = await bob.resolvePull({
      keep: "mine",
      expect: theirs,
      check: async (tree) => {
        seen.push(...(await tree.paths()));
        expect(await tree.read("pages/index.page.html")).toContain("<p>Bob</p>");
        expect(await tree.read("pages/none.page.html")).toBeNull();
        return null;
      },
    });
    expect(done).toEqual({ updated: true, resolution: "merged" });
    expect(seen).toContain("pages/team.page.html");
    expect(await read(bobDir, "pages/index.page.html")).toBe(
      PAGE("<p>Bob</p>").replace("end", "Bob's end"),
    );
    expect(await read(bobDir, "pages/team.page.html")).toBe("<h1>Team</h1>\n");
    expect(parents(bobDir)).toEqual([mine, theirs]);
    expect((await bob.status()).clean).toBe(true);
    expect((await bob.log({ limit: 1 }))[0]?.authorName).toBe("Site Editor");
    await bob.push();
    expect(await alice.pull()).toEqual({ updated: true, conflicts: [] });
    expect(await read(aliceDir, "pages/index.page.html")).toContain("<p>Bob</p>");
  });

  it("take theirs: their side of the clash, my other changes", async () => {
    const { bob, bobDir } = await clash();
    const { theirs } = await bob.pull();
    expect(await bob.resolvePull({ keep: "theirs", expect: theirs })).toEqual({
      updated: true,
      resolution: "merged",
    });
    expect(await read(bobDir, "pages/index.page.html")).toBe(
      PAGE("<p>Alice</p>").replace("end", "Bob's end"),
    );
    expect(await read(bobDir, "pages/contact.page.html")).toBe("<h1>Contact</h1>\n");
    expect(await read(bobDir, "pages/team.page.html")).toBe("<h1>Team</h1>\n");
    expect((await bob.status()).clean).toBe(true);
    expect(await bob.pull()).toEqual({ updated: false, conflicts: [] });
  });

  it("falls back to one side as a whole when the changes cannot be combined", async () => {
    for (const keep of ["mine", "theirs"] as const) {
      const { alice, aliceDir, bob, bobDir } = await clash();
      // Alice deletes the page Bob edits: no favoured side settles that.
      await rm(join(aliceDir, "pages", "about.page.html"));
      await alice.commit({ message: "Alice drops about" });
      await alice.push();
      await write(bobDir, "pages/about.page.html", "<h1>About Bob</h1>\n");
      await bob.commit({ message: "Bob edits about" });
      const mine = git(bobDir, "rev-parse", "HEAD").trim();

      const pulled = await bob.pull();
      expect(pulled.conflicts).toContain("pages/about.page.html");
      const done = await bob.resolvePull({ keep, expect: pulled.theirs });
      expect(done).toEqual({ updated: true, resolution: "whole" });
      expect(parents(bobDir)).toEqual([mine, pulled.theirs]);
      expect((await bob.status()).clean).toBe(true);
      const side = keep === "mine" ? mine : (pulled.theirs ?? "");
      expect(git(bobDir, "rev-parse", "HEAD^{tree}")).toBe(
        git(bobDir, "rev-parse", `${side}^{tree}`),
      );
      expect(existsSync(join(bobDir, "pages", "about.page.html"))).toBe(keep === "mine");
      expect(existsSync(join(bobDir, "pages", "contact.page.html"))).toBe(keep === "mine");
    }
  });

  it("changes nothing when the result is refused, the remote moved, or work is unsaved", async () => {
    const { alice, aliceDir, bob, bobDir } = await clash();
    const { theirs } = await bob.pull();
    const snapshot = () =>
      git(bobDir, "rev-parse", "HEAD") +
      git(bobDir, "ls-files", "-s") +
      git(bobDir, "status", "--porcelain");
    const before = snapshot();

    const refused = await failure(
      bob.resolvePull({ keep: "theirs", check: async () => "pages/index.page.html is not a page" }),
    );
    expect(refused.code).toBe("rejected");
    expect(refused.message).toContain("is not a page");
    expect(snapshot()).toBe(before);

    // "Mine" as a whole is what is here already, so a refused merge still has somewhere to go.
    let asked = 0;
    const kept = await bob.resolvePull({
      keep: "mine",
      check: async () => {
        asked += 1;
        return "no";
      },
    });
    expect(kept).toEqual({ updated: true, resolution: "whole" });
    expect(asked).toBe(1);
    expect(await read(bobDir, "pages/index.page.html")).toContain("<p>Bob</p>");
    expect(existsSync(join(bobDir, "pages", "team.page.html"))).toBe(false);

    await write(aliceDir, "pages/index.page.html", PAGE("<p>Alice again</p>"));
    await alice.commit({ message: "Alice again" });
    await alice.push();
    const moved = snapshot();
    expect((await failure(bob.resolvePull({ keep: "theirs", expect: theirs }))).code).toBe(
      "rejected",
    );
    expect(snapshot()).toBe(moved);

    await write(bobDir, "pages/index.page.html", "<h1>Unsaved</h1>\n");
    expect((await failure(bob.resolvePull({ keep: "theirs" }))).code).toBe("rejected");
    expect(await read(bobDir, "pages/index.page.html")).toBe("<h1>Unsaved</h1>\n");
    expect((await failure(bob.resolvePull({ keep: "both" as "mine" }))).code).toBe("rejected");
  });

  it("with a Git that cannot merge in memory, the merge is tried and taken back", async () => {
    const { bobDir } = await clash();
    await write(bobDir, "notes.txt", "untracked\n");
    const old = openRepo(bobDir, { env, mergeInMemory: false });
    const snapshot = () =>
      git(bobDir, "rev-parse", "HEAD") +
      git(bobDir, "ls-files", "-s") +
      git(bobDir, "status", "--porcelain");
    const before = snapshot();
    const page = await readFile(join(bobDir, "pages", "index.page.html"));

    const pulled = await old.pull();
    expect(pulled).toEqual({
      updated: false,
      conflicts: ["pages/index.page.html"],
      theirs: git(bobDir, "rev-parse", "FETCH_HEAD").trim(),
    });
    expect(existsSync(join(bobDir, ".git", "MERGE_HEAD"))).toBe(false);
    expect(snapshot()).toBe(before);
    expect((await readFile(join(bobDir, "pages", "index.page.html"))).equals(page)).toBe(true);
    expect(existsSync(join(bobDir, "pages", "team.page.html"))).toBe(false);

    expect((await failure(old.resolvePull({ keep: "theirs" }))).code).toBe("conflict");
    expect(snapshot()).toBe(before);
  });

  it("without a conflict it is an ordinary pull", async () => {
    const { alice, aliceDir, bob, bobDir } = await clash();
    await bob.resolvePull({ keep: "mine" });
    await bob.push();
    await alice.pull();
    await write(aliceDir, "pages/team.page.html", "<h1>The team</h1>\n");
    await alice.commit({ message: "Alice edits team" });
    await alice.push();
    expect(await bob.resolvePull({ keep: "theirs" })).toEqual({
      updated: true,
      resolution: "none",
    });
    expect(await read(bobDir, "pages/team.page.html")).toBe("<h1>The team</h1>\n");
    expect(await bob.resolvePull({ keep: "theirs" })).toEqual({
      updated: false,
      resolution: "none",
    });
  });
});

/** A bare repo holding one commit made of `files`, pushed from a throwaway work tree. */
async function published(files: Record<string, string>): Promise<string> {
  const origin = fresh("origin.git");
  await mkdir(origin, { recursive: true });
  git(origin, "init", "--bare", "--initial-branch=main");
  const dir = fresh("author");
  const repo = open(dir);
  await repo.init();
  for (const [path, content] of Object.entries(files)) await write(dir, path, content);
  await repo.commit({ message: "Published site" });
  await repo.setRemote("origin", origin);
  await repo.push();
  return origin;
}

const STARTER_IGNORE = ".cms/\n";
const STARTER_ATTRIBUTES = "* text=auto eol=lf\n";

describe("clone", () => {
  it("clones into a missing or an empty folder and reports progress", async () => {
    const origin = await published({ "pages/index.page.html": "<h1>Home</h1>\n" });

    const dir = join(fresh("nested"), "deeper", "site");
    const lines: string[] = [];
    const repo = await clone(origin, dir, { env, onProgress: (line) => lines.push(line) });
    expect(repo.dir).toBe(dir);
    expect(await repo.isRepo()).toBe(true);
    expect(await readFile(join(dir, "pages", "index.page.html"), "utf8")).toBe("<h1>Home</h1>\n");
    expect((await repo.log())[0]?.message).toBe("Published site");
    expect((await repo.remotes())[0]).toEqual({ name: "origin", url: origin });
    expect((await repo.status()).clean).toBe(true);
    expect(lines.some((line) => line.startsWith("Cloning into"))).toBe(true);

    const empty = fresh("empty");
    await mkdir(empty, { recursive: true });
    const second = await clone(`file://${origin.replaceAll("\\", "/")}`, empty, {
      env,
      branch: "main",
      depth: 1,
    });
    expect((await second.log()).length).toBe(1);
  });

  it("refuses a folder with something in it and leaves it alone", async () => {
    const origin = await published({ "a.txt": "a\n" });
    const dir = fresh("busy");
    await write(dir, "notes.txt", "mine\n");
    const error = await failure(clone(origin, dir, { env }));
    expect(error.code).toBe("rejected");
    expect(error.message).toContain("not empty");
    expect(await readdir(dir)).toEqual(["notes.txt"]);
  });

  it("leaves nothing behind when the clone fails", async () => {
    const missing = join(base, "no such repo.git");
    const dir = fresh("failed");
    expect((await failure(clone(missing, dir, { env }))).code).toBe("failed");
    expect(existsSync(dir)).toBe(false);

    const empty = fresh("failed empty");
    await mkdir(empty, { recursive: true });
    await failure(clone(missing, empty, { env, branch: "main" }));
    expect(await readdir(empty)).toEqual([]);

    const origin = await published({ "a.txt": "a\n" });
    const wrongBranch = fresh("wrong branch");
    await failure(clone(origin, wrongBranch, { env, branch: "nope" }));
    expect(existsSync(wrongBranch)).toBe(false);
  });

  it("refuses hostile urls, branches and depths before running git", async () => {
    const dir = fresh("hostile");
    for (const attempt of [
      () => clone("ext::sh -c 'touch pwned'", dir, { env }),
      () => clone("--upload-pack=touch pwned", dir, { env }),
      () => clone("https://example.com/x.git", dir, { env, branch: "--orphan" }),
      () => clone("https://example.com/x.git", dir, { env, depth: 0 }),
    ])
      expect((await failure(attempt())).code).toBe("rejected");
    expect(existsSync(dir)).toBe(false);
  });
});

describe("the first pull into a starter folder", () => {
  it("pulls over the generated .gitignore and .gitattributes", async () => {
    // The remote has its own versions of both files, with other content.
    const origin = await published({
      "pages/index.page.html": "<h1>Remote</h1>\n",
      ".gitattributes": "* text=auto eol=lf\n*.png binary\n",
    });

    const dir = fresh("starter");
    await write(dir, ".gitignore", STARTER_IGNORE);
    await write(dir, ".gitattributes", STARTER_ATTRIBUTES);
    const repo = open(dir);
    await repo.init();
    await repo.setRemote("origin", origin);

    expect(await repo.pull()).toEqual({ updated: true, conflicts: [] });
    expect(await readFile(join(dir, "pages", "index.page.html"), "utf8")).toBe("<h1>Remote</h1>\n");
    expect(await readFile(join(dir, ".gitattributes"), "utf8")).toContain("*.png binary");
    // Whatever the remote's ignore file says, the working database stays ignored.
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toContain(".cms/");
    expect((await repo.log())[0]?.message).toBe("Published site");
    expect(await repo.pull()).toEqual({ updated: false, conflicts: [] });
  });

  it("keeps the working database ignored when the remote's .gitignore does not", async () => {
    const origin = fresh("origin.git");
    await mkdir(origin, { recursive: true });
    git(origin, "init", "--bare", "--initial-branch=main");
    const author = fresh("plain author");
    await mkdir(author, { recursive: true });
    git(author, "init", "--initial-branch=main");
    await write(author, ".gitignore", "dist/\n");
    await write(author, "pages/index.page.html", "<h1>Remote</h1>\n");
    git(author, "add", "--all");
    git(author, "-c", "user.name=A", "-c", "user.email=a@example.com", "commit", "-qm", "One");
    git(author, "push", "-q", origin, "main");

    const dir = fresh("starter");
    const repo = open(dir);
    await repo.init();
    await repo.setRemote("origin", origin);
    expect((await repo.pull()).updated).toBe(true);
    const ignore = await readFile(join(dir, ".gitignore"), "utf8");
    expect(ignore).toContain("dist/");
    expect(ignore).toContain(".cms/");
  });

  it("adopts untracked files equal to the incoming ones", async () => {
    const site = {
      "pages/index.page.html": "<h1>Same</h1>\n",
      "styles/classes.css": ".a{color:red}\n",
      "cms.config.json": "{}\n",
    };
    const origin = await published(site);
    const dir = fresh("same starter");
    const repo = open(dir);
    await repo.init();
    for (const [path, content] of Object.entries(site)) await write(dir, path, content);
    await write(dir, "notes.txt", "only here\n");
    await repo.setRemote("origin", origin);

    expect((await repo.pull()).updated).toBe(true);
    const status = await repo.status();
    expect(status.files).toEqual([{ path: "notes.txt", state: "untracked", staged: false }]);
  });

  it("stops, changing nothing, when an untracked file differs from the incoming one", async () => {
    const origin = await published({
      "pages/index.page.html": "<h1>Remote</h1>\n",
      "cms.config.json": "{}\n",
    });
    const dir = fresh("full starter");
    const repo = open(dir);
    await repo.init();
    await write(dir, "pages/index.page.html", "<h1>Local starter</h1>\n");
    await write(dir, "cms.config.json", "{}\n");
    await repo.setRemote("origin", origin);

    const error = await failure(repo.pull());
    expect(error.code).toBe("conflict");
    expect(error.message).toContain("pages/index.page.html");
    expect(error.message).not.toContain("cms.config.json");
    expect(await readFile(join(dir, "pages", "index.page.html"), "utf8")).toBe(
      "<h1>Local starter</h1>\n",
    );
    expect(existsSync(join(dir, "cms.config.json"))).toBe(true);
    expect(await repo.log()).toEqual([]);

    // Once the person has moved their page away, the same pull goes through.
    await rm(join(dir, "pages", "index.page.html"));
    expect((await repo.pull()).updated).toBe(true);
  });

  it("applies the same rule to a later pull that adds a file already here", async () => {
    const origin = await published({ "a.txt": "a\n" });
    const dir = fresh("later");
    const repo = await clone(origin, dir, { env });
    const other = await clone(origin, fresh("other"), { env });
    await write(other.dir, "same.txt", "same\n");
    await write(other.dir, "differs.txt", "theirs\n");
    await other.commit({ message: "Add two files" });
    await other.push();

    await write(dir, "same.txt", "same\n");
    await write(dir, "differs.txt", "mine\n");
    const error = await failure(repo.pull());
    expect(error.code).toBe("conflict");
    expect(error.message).toContain("differs.txt");
    expect(error.message).not.toContain("same.txt");
    expect(await readFile(join(dir, "differs.txt"), "utf8")).toBe("mine\n");

    await rm(join(dir, "differs.txt"));
    expect((await repo.pull()).updated).toBe(true);
    expect((await repo.status()).clean).toBe(true);
  });
});

describe("failures", () => {
  it("maps stderr to error codes", () => {
    const cases: [string, string][] = [
      ["fatal: Authentication failed for 'https://example.com/x.git/'", "auth"],
      [
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
        "auth",
      ],
      ["git@github.com: Permission denied (publickey).\nfatal: Could not read from remote", "auth"],
      ["fatal: unable to access 'https://x/': The requested URL returned error: 403", "auth"],
      [
        " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs",
        "rejected",
      ],
      [" ! [rejected]        main -> main (non-fast-forward)", "rejected"],
      ["fatal: not a git repository (or any of the parent directories): .git", "not_a_repo"],
      ["fatal: 'origin' does not appear to be a git repository", "failed"],
      ["fatal: unable to access 'https://x/': Could not resolve host: x", "failed"],
    ];
    for (const [stderr, code] of cases) expect(classifyFailure(stderr), stderr).toBe(code);
  });

  it("reports a missing git executable", async () => {
    const { dir } = await seeded();
    const nowhere = join(base, "no programs here");
    await mkdir(nowhere, { recursive: true });
    const repo = openRepo(dir, { env: { ...env, PATH: nowhere, Path: nowhere } });
    const error = await failure(repo.status());
    expect(error.code).toBe("not_installed");
  });

  it("gives up after the timeout instead of hanging", async () => {
    const { dir } = await seeded();
    const repo = openRepo(dir, { env, timeoutMs: 1 });
    // Now and then Git is done within the millisecond, so it is asked until it is not.
    let error: unknown;
    for (let i = 0; i < 200 && !error; i++)
      error = await repo
        .log()
        .catch((e: unknown) => e)
        .then((r) => (r instanceof GitError ? r : undefined));
    expect(error).toMatchObject({ code: "failed", message: expect.stringMatching(/timed out/) });
  });

  it("keeps stderr on the error", async () => {
    const { repo } = await seeded();
    await repo.setRemote("origin", join(base, "does not exist.git"));
    const error = await failure(repo.push());
    expect(error.code).toBe("failed");
    expect(error.stderr).toMatch(/does not exist\.git/);
    expect((await failure(repo.pull())).code).toBe("failed");
  });
});

describe("a finished site on a branch of its own", () => {
  async function published() {
    const dir = fresh();
    const repo = open(dir);
    await repo.init({ defaultBranch: "main" });
    await write(dir, "pages/a.html", "one\n");
    const first = await repo.commit({ message: "First" });
    const remote = fresh("remote");
    git(base, "init", "--quiet", "--bare", remote);
    await repo.setRemote("origin", remote);
    await repo.push();
    const folder = fresh("out");
    const push = () =>
      repo.pushFolder({ folder, branch: "published", marker: ".made", message: "Built" });
    return { dir, repo, first, remote, folder, push };
  }

  it("holds exactly the folder, keeps its history, and leaves the work tree alone", async () => {
    const { dir, repo, remote, folder, push } = await published();
    await write(folder, ".made", "");
    // Line ends and ignored names go out as they were built.
    await write(folder, "index.html", "a\r\nb\n");
    await write(folder, ".gitignore", "*.log\n");
    await write(folder, "x.log", "kept");
    await write(dir, "pages/a.html", "being edited\n");
    git(dir, "add", "pages/a.html");
    const before = git(dir, "status", "--porcelain");
    const made = await push();
    expect(made).toMatch(/^[0-9a-f]{40}$/);
    expect(git(dir, "status", "--porcelain")).toBe(before);
    const files = () => git(remote, "ls-tree", "-r", "--name-only", "published").trim().split("\n");
    expect(files()).toEqual([".gitignore", ".made", "index.html", "x.log"]);
    expect(git(remote, "show", "published:index.html")).toBe("a\r\nb\n");

    expect(await push()).toBeNull();
    await rm(join(folder, "x.log"));
    expect(await push()).not.toBeNull();
    expect(files()).toEqual([".gitignore", ".made", "index.html"]);
    expect(git(remote, "rev-list", "--count", "published").trim()).toBe("2");
    expect((await repo.status()).branch).toBe("main");
  });

  it("never replaces a branch made for something else, or the site's own", async () => {
    const { dir, repo, remote, folder, push } = await published();
    await write(folder, ".made", "");
    git(dir, "push", "--quiet", "origin", "main:published");
    const theirs = git(remote, "rev-parse", "published");
    await expect(push()).rejects.toMatchObject({ code: "rejected" });
    expect(git(remote, "rev-parse", "published")).toBe(theirs);
    await expect(
      repo.pushFolder({ folder, branch: "main", marker: ".made", message: "x" }),
    ).rejects.toMatchObject({ code: "rejected" });
  });

  it("writes out a version as it was saved", async () => {
    const { dir, repo, first } = await published();
    await write(dir, "pages/a.html", "two\n");
    const out = fresh("export");
    await repo.exportTo(first.hash, out);
    expect(await readFile(join(out, "pages", "a.html"), "utf8")).toBe("one\n");
    expect((await readdir(out)).sort()).toEqual([".gitattributes", ".gitignore", "pages"]);
  });
});
