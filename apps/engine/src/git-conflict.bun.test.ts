import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { openRepo } from "@pagestead/git";
import { cleanup, isolateGit, sleep, startEngine, type TestEngine, tempDir } from "./testing.ts";

// Real Git throughout: a bare remote, the Engine's site folder as one clone and a second
// clone that publishes the other side of the clash. Each step starts a git process.
const SLOW = 120_000;

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const post = (body?: unknown, token?: string) => ({
  method: "POST",
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  ...(token === undefined ? {} : { token }),
});

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** Every file of the site folder as bytes, the repository and the working database aside. */
async function bytesOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(dir, join(entry.parentPath, entry.name)).replaceAll(sep, "/");
    if (path.startsWith(".git/") || path.startsWith(".cms/")) continue;
    out[path] = (await readFile(join(entry.parentPath, entry.name))).toString("hex");
  }
  return out;
}

const HEADING = /(<h1[^>]*>)[^<]*/;
const PAGE = "pages/index.page.html";

interface Clash {
  engine: TestEngine;
  dir: string;
  /** The other person's clone. */
  work: string;
  /** Change the heading in the other clone, with whatever else `also` does, and publish. */
  publish(heading: string, also?: () => Promise<void>): Promise<string>;
  /** Change the heading here, the way an edit in the Studio ends up: document, then file. */
  edit(heading: string): Promise<void>;
  state(): Promise<{ files: Record<string, string>; doc: string; seq: number; head: string }>;
}

/**
 * A site with one saved version, published, and cloned by someone else. The watcher is
 * on, native events and a fast scan both, so anything left readable in the folder for a
 * moment would be read.
 */
async function shared(): Promise<Clash> {
  const dir = await tempDir();
  const engine = await startEngine(dir, { site: { scanIntervalMs: 40, debounceMs: 5 } });
  expect((await json(await engine.api("/_api/git/commit", post()))).committed).toBe(true);
  // The scaffold wrote `* text=auto eol=lf`, so no checkout rewrites a line ending,
  // whatever `core.autocrlf` this machine has.
  expect(await readFile(join(dir, ".gitattributes"), "utf8")).toContain("eol=lf");

  const remote = join(await tempDir("remote"), "site.git");
  const work = join(await tempDir("other"), "work");
  execFileSync("git", ["clone", "--quiet", "--bare", dir, remote]);
  execFileSync("git", ["clone", "--quiet", remote, work]);
  await engine.site.repo.setRemote("origin", remote);
  const branch = git(dir, "branch", "--show-current");
  git(dir, "push", "--quiet", "--set-upstream", "origin", branch);

  const replaceHeading = async (folder: string, heading: string) => {
    const file = join(folder, "pages", "index.page.html");
    await writeFile(file, (await readFile(file, "utf8")).replace(HEADING, `$1${heading}`));
  };
  return {
    engine,
    dir,
    work,
    async publish(heading, also) {
      await replaceHeading(work, heading);
      await also?.();
      git(work, "add", "--all");
      git(work, "commit", "--quiet", "-m", `Publish ${heading}`);
      git(work, "push", "--quiet");
      return git(work, "rev-parse", "HEAD");
    },
    async edit(heading) {
      await replaceHeading(dir, heading);
      await engine.site.resync();
      expect(JSON.stringify(engine.site.doc.nodes)).toContain(heading);
    },
    async state() {
      await engine.site.flush();
      return {
        files: await bytesOf(dir),
        doc: JSON.stringify(engine.site.doc),
        seq: engine.site.server.seq,
        head: git(dir, "rev-parse", "HEAD"),
      };
    },
  };
}

const save = async (engine: TestEngine) =>
  expect((await json(await engine.api("/_api/git/commit", post()))).committed).toBe(true);

/** Both sides change the heading and save; ours is not published yet. */
async function clashing(also?: (work: string) => Promise<void>) {
  const site = await shared();
  const theirs = await site.publish("Theirs", also ? () => also(site.work) : undefined);
  await site.edit("Ours");
  await save(site.engine);
  return { ...site, theirs };
}

test(
  "a conflicting pull changes nothing: same bytes, same document, no merge left open",
  async () => {
    const { engine, dir, theirs, state } = await clashing();
    const before = await state();

    const response = await engine.api("/_api/git/pull", post({}));
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      updated: false,
      conflicts: [PAGE],
      theirs,
      problems: [],
    });

    // Long enough for the watcher and several scans to have read anything left behind.
    await sleep(400);
    expect(await state()).toEqual(before);
    expect(existsSync(join(dir, ".git", "MERGE_HEAD"))).toBe(false);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(await readFile(join(dir, PAGE), "utf8")).not.toContain("<<<<<<<");
    expect(engine.site.problems).toEqual([]);

    // Asking again is the same answer, and still no change.
    expect((await json(await engine.api("/_api/git/pull", post({})))).conflicts).toEqual([PAGE]);
    expect(await state()).toEqual(before);
  },
  SLOW,
);

test(
  "a merge that has to be tried in the folder is taken back unseen by the watcher",
  async () => {
    const { engine, dir, theirs, state } = await clashing();
    const before = await state();
    // What a Git without in-memory merges does: markers are in the page file for a moment.
    const old = openRepo(dir, { mergeInMemory: false });
    const seen: string[] = [];
    const watching = setInterval(() => {
      for (const problem of engine.site.problems) seen.push(problem.message);
    }, 5);
    let marked = false;
    const pulled = await engine.site.whileFilesMove(async () => {
      const result = await old.pull();
      // Still inside: hold the taken-back state a little, with the watcher running.
      await sleep(150);
      return result;
    });
    const peek = await engine.site.whileFilesMove(async () => {
      git(dir, "fetch", "--quiet", "origin");
      try {
        git(dir, "merge", "FETCH_HEAD");
      } catch {
        marked = (await readFile(join(dir, PAGE), "utf8")).includes("<<<<<<<");
      }
      await sleep(250);
      git(dir, "merge", "--abort");
      return "done";
    });
    await sleep(300);
    clearInterval(watching);

    expect(pulled).toEqual({ updated: false, conflicts: [PAGE], theirs });
    expect(peek).toBe("done");
    // The markers really were on disk while file sync was held, and nothing read them.
    expect(marked).toBe(true);
    expect(seen).toEqual([]);
    expect(await state()).toEqual(before);
    expect(git(dir, "status", "--porcelain")).toBe("");
  },
  SLOW,
);

test(
  "conflict markers that reach a page file are reported, never read into the document",
  async () => {
    const { engine, dir, state } = await clashing();
    const before = await state();
    await engine.api("/_api/git/pull", post({}));

    // Someone merges by hand in a terminal: Git writes both versions into the page file.
    expect(() => git(dir, "merge", "FETCH_HEAD")).toThrow();
    const marked = await readFile(join(dir, PAGE));
    expect(marked.toString("utf8")).toContain("<<<<<<< HEAD");
    await engine.site.resync();
    await sleep(300);

    expect(engine.site.problems).toHaveLength(1);
    expect(engine.site.problems[0]).toMatchObject({ kind: "source", file: PAGE });
    expect(engine.site.problems[0]?.message).toContain("conflict markers");
    expect(engine.site.problems[0]?.line).toBeGreaterThan(1);
    expect(JSON.stringify(engine.site.doc)).toBe(before.doc);
    expect(engine.site.server.seq).toBe(before.seq);
    // Not written over either: the half-merged file is the person's to settle.
    expect((await readFile(join(dir, PAGE))).equals(marked)).toBe(true);
    const overview = await json(await engine.api("/_api/site"));
    expect(overview.problems[0].file).toBe(PAGE);

    // An edit made meanwhile is kept in the document and waits for the files.
    const root = Object.values(engine.site.doc.pages)[0]?.rootNodeId;
    await engine.command("node.insert", { parentId: root, node: { tag: "footer", text: "Kept" } });
    await engine.site.flush();
    expect((await readFile(join(dir, PAGE))).equals(marked)).toBe(true);
    // While that merge is open the Engine starts no other.
    const blocked = await engine.api("/_api/git/pull", post({}));
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.code).toBe("git_conflict");

    git(dir, "merge", "--abort");
    await engine.site.resync();
    expect(engine.site.problems).toEqual([]);
    const after = await readFile(join(dir, PAGE), "utf8");
    expect(after).not.toContain("<<<<<<<");
    expect(after).toContain("Ours");
    expect(after).toContain("Kept");
  },
  SLOW,
);

test(
  "Keep mine: one merge commit, my heading, their other changes, one sync of the document",
  async () => {
    // A second page both sides have; they retitle it, which clashes with nothing.
    const site = await shared();
    await site.engine.command("page.create", { path: "/team", title: "Team" });
    await save(site.engine);
    git(site.dir, "push", "--quiet");
    git(site.work, "pull", "--quiet");
    const theirs = await site.publish("Theirs", async () => {
      const file = join(site.work, "pages", "team.page.html");
      await writeFile(
        file,
        (await readFile(file, "utf8")).replace("<title>Team<", "<title>The team<"),
      );
    });
    await site.edit("Ours");
    await save(site.engine);
    const { engine, dir, state } = site;
    const before = await state();
    const conflict = await json(await engine.api("/_api/git/pull", post({})));
    expect(conflict.conflicts).toEqual([PAGE]);

    const response = await engine.api(
      "/_api/git/pull/resolve",
      post({ keep: "mine", expect: conflict.theirs }),
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body).toMatchObject({ updated: true, resolution: "merged", problems: [] });
    expect(body.commit.hash).toBe(git(dir, "rev-parse", "HEAD"));
    expect(git(dir, "rev-list", "--parents", "-1", "HEAD").split(" ").slice(1)).toEqual([
      before.head,
      theirs,
    ]);

    const after = await state();
    const nodes = JSON.stringify(engine.site.doc.nodes);
    expect(nodes).toContain("Ours");
    expect(nodes).not.toContain("Theirs");
    expect(Object.values(engine.site.doc.pages).find((page) => page.path === "/team")?.title).toBe(
      "The team",
    );
    // The files were read once, after the merge: one transaction, made by the files.
    const added = await engine.site.store.history({ limit: 10 });
    const fresh = added.filter((entry) => entry.seq > before.seq);
    expect(fresh.map((entry) => entry.tx.command)).toEqual(["files.sync"]);
    expect(after.files[PAGE]).toBe(before.files[PAGE]);
    expect(await readFile(join(dir, PAGE), "utf8")).not.toContain("<<<<<<<");
    expect(git(dir, "status", "--porcelain")).toBe("");

    // Settled: it publishes, and the next pull has nothing to do.
    expect((await engine.api("/_api/git/push", post({}))).status).toBe(200);
    expect(await json(await engine.api("/_api/git/pull", post({})))).toMatchObject({
      updated: false,
      conflicts: [],
    });
  },
  SLOW,
);

test(
  "Take theirs: their heading replaces mine in file and document; my version stays in history",
  async () => {
    const { engine, dir, theirs, state } = await clashing();
    const before = await state();
    const conflict = await json(await engine.api("/_api/git/pull", post({})));

    const body = await json(
      await engine.api("/_api/git/pull/resolve", post({ keep: "theirs", expect: conflict.theirs })),
    );
    expect(body).toMatchObject({ updated: true, resolution: "merged", problems: [] });
    const nodes = JSON.stringify(engine.site.doc.nodes);
    expect(nodes).toContain("Theirs");
    expect(nodes).not.toContain("Ours");
    await engine.site.flush();
    // The page is byte for byte the one they published.
    expect(await readFile(join(dir, PAGE), "utf8")).toBe(
      `${git(dir, "show", `${theirs}:${PAGE}`)}\n`,
    );
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "rev-list", "--parents", "-1", "HEAD").split(" ").slice(1)).toEqual([
      before.head,
      theirs,
    ]);
    expect(git(dir, "show", `${before.head}:${PAGE}`)).toContain("Ours");
  },
  SLOW,
);

test(
  "what cannot be combined falls back to one whole side, and says so",
  async () => {
    // They delete a page that we edit: favouring one side line by line does not settle that.
    const site = await shared();
    await site.engine.command("page.create", { path: "/about", title: "About" });
    await save(site.engine);
    git(site.dir, "push", "--quiet");
    git(site.work, "pull", "--quiet");
    const theirs = await site.publish("Theirs", async () => {
      git(
        site.work,
        "rm",
        "--quiet",
        "--ignore-unmatch",
        "pages/about.page.html",
        "pages/about.page.css",
      );
    });
    const about = join(site.dir, "pages", "about.page.html");
    await writeFile(
      about,
      (await readFile(about, "utf8")).replace("</body>", "<p>Mine</p>\n</body>"),
    );
    await site.edit("Ours");
    await save(site.engine);
    const before = await site.state();

    const conflict = await json(await site.engine.api("/_api/git/pull", post({})));
    expect(conflict.conflicts).toContain("pages/about.page.html");
    expect(await site.state()).toEqual(before);

    const body = await json(
      await site.engine.api("/_api/git/pull/resolve", post({ keep: "mine", expect: theirs })),
    );
    expect(body).toMatchObject({ updated: true, resolution: "whole", problems: [] });
    const after = await site.state();
    // Mine as a whole: nothing in the folder or the document moved, only the history.
    expect(after.files).toEqual(before.files);
    expect(after.doc).toBe(before.doc);
    expect(git(site.dir, "rev-parse", "HEAD^{tree}")).toBe(
      git(site.dir, "rev-parse", `${before.head}^{tree}`),
    );
    expect(git(site.dir, "status", "--porcelain")).toBe("");
  },
  SLOW,
);

test(
  "a published version that is not a readable site is not taken",
  async () => {
    const { engine, state } = await clashing(async (work) => {
      // Their clashing line is not a page any more.
      const file = join(work, "pages", "index.page.html");
      await writeFile(
        file,
        (await readFile(file, "utf8")).replace(
          HEADING,
          "<div data-props='{oops}'></div>\n$1Theirs",
        ),
      );
    });
    const before = await state();
    const conflict = await json(await engine.api("/_api/git/pull", post({})));
    expect(conflict.conflicts).toEqual([PAGE]);

    const refused = await engine.api("/_api/git/pull/resolve", post({ keep: "theirs" }));
    expect(refused.status).toBe(409);
    const error = (await json(refused)).error;
    expect(error.code).toBe("git_rejected");
    expect(error.message).toContain("data-props is not valid JSON");
    expect(error.message).toContain("nothing was changed");
    expect(await state()).toEqual(before);
    expect(engine.site.problems).toEqual([]);
  },
  SLOW,
);

test(
  "unsaved changes: the pull is refused with what to do, and nothing moves",
  async () => {
    const dirScoped = await shared();
    const { engine, dir, state } = dirScoped;
    await dirScoped.publish("Theirs");
    // Edited here, in a file the pull does not even touch, and not saved as a version.
    await engine.command("page.create", { path: "/draft", title: "Draft" });
    await engine.site.flush();
    await dirScoped.edit("Ours, unsaved");
    const before = await state();
    expect(git(dir, "status", "--porcelain")).not.toBe("");

    for (const [path, body] of [
      ["/_api/git/pull", {}],
      ["/_api/git/pull/resolve", { keep: "theirs" }],
      ["/_api/git/pull/resolve", { keep: "mine" }],
    ] as const) {
      const refused = await engine.api(path, post(body));
      expect(refused.status).toBe(409);
      expect((await json(refused)).error).toEqual({
        code: "git_rejected",
        message: "save your changes as a version before pulling",
      });
      expect(await state()).toEqual(before);
    }

    // Saved, the same pull is the ordinary conflict, and it can be settled.
    await save(engine);
    const conflict = await json(await engine.api("/_api/git/pull", post({})));
    expect(conflict.conflicts).toEqual([PAGE]);
    const done = await json(
      await engine.api("/_api/git/pull/resolve", post({ keep: "mine", expect: conflict.theirs })),
    );
    expect(done.resolution).toBe("merged");
    expect(JSON.stringify(engine.site.doc.nodes)).toContain("Ours, unsaved");
    expect(Object.values(engine.site.doc.pages).some((page) => page.path === "/draft")).toBe(true);
  },
  SLOW,
);

test(
  "the resolve route checks its input, its caller, and that the conflict is the one shown",
  async () => {
    const dir = await tempDir();
    const scoped = await startEngine(dir, {
      auth: { readonlyToken: "reader-token", agentToken: "agent-token" },
    });
    for (const body of [{}, { keep: "both" }, { keep: "mine", expect: 7 }])
      expect((await scoped.api("/_api/git/pull/resolve", post(body))).status).toBe(400);
    for (const token of ["reader-token", "agent-token"])
      expect(
        (await scoped.api("/_api/git/pull/resolve", post({ keep: "mine" }, token))).status,
      ).toBe(403);

    const { engine, publish, state } = await clashing();
    const conflict = await json(await engine.api("/_api/git/pull", post({})));
    await publish("Theirs, again");
    const before = await state();
    const stale = await engine.api(
      "/_api/git/pull/resolve",
      post({ keep: "theirs", expect: conflict.theirs }),
    );
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.message).toContain("pull again");
    expect(await state()).toEqual(before);
  },
  SLOW,
);
