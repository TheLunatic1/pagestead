import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SiteStore } from "@pagestead/db";
import { openSite } from "./site.ts";
import { cleanup, tempDir, until } from "./testing.ts";

afterAll(cleanup);

const OWNER = {
  actor: { kind: "user" as const, id: "owner", name: "Owner" },
  permissions: "*" as const,
};
const quiet = { watch: false, debounceMs: 20 };

async function siteWithHistory(): Promise<{ dir: string; pageHtml: string }> {
  const dir = await tempDir();
  const site = await openSite(dir, quiet);
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  site.server.execute(OWNER, "node.insert", { parentId: root, node: { tag: "h2", text: "Kept" } });
  await site.close();
  return { dir, pageHtml: await readFile(join(dir, "pages/index.page.html"), "utf8") };
}

/** Without SQLite's side files, which the one of macOS leaves behind when it closes. */
const backups = async (dir: string) =>
  (await readdir(join(dir, ".cms")))
    .filter((name) => name.startsWith("site.db.bak-") && !/-(?:wal|shm)$/.test(name))
    .sort();

test("a working copy from an older build is set aside and rebuilt from the files, without asking", async () => {
  const { dir, pageHtml } = await siteWithHistory();
  // What a database written before the `site` record existed looks like.
  const db = new Database(join(dir, ".cms", "site.db"));
  const rows = db.query("select seq, doc from snapshots").all() as { seq: number; doc: string }[];
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    const doc = JSON.parse(row.doc);
    delete doc.site;
    db.run("update snapshots set doc = ? where seq = ?", [JSON.stringify(doc), row.seq]);
  }
  db.close();

  const site = await openSite(dir, { ...quiet, scaffold: false });
  // The content is what the files say; nothing was scaffolded over it or lost.
  expect(Object.values(site.doc.nodes).some((node) => node.text === "Kept")).toBe(true);
  expect(site.doc.site.site).toBeDefined();
  expect(await readFile(join(dir, "pages/index.page.html"), "utf8")).toBe(pageHtml);
  const kept = await backups(dir);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatch(/^site\.db\.bak-\d{8}-\d{6}-\d{3}$/);
  expect(site.problems).toHaveLength(1);
  expect(site.problems[0]).toMatchObject({ kind: "info" });
  expect(site.problems[0]?.message).toContain("rebuilt from the site files");
  expect(site.problems[0]?.message).toContain(`.cms/${kept[0]}`);
  // The new database works: an edit lands in it and survives a restart.
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  site.server.execute(OWNER, "node.insert", { parentId: root, node: { tag: "p", text: "After" } });
  await site.close();

  const again = await openSite(dir, { ...quiet, scaffold: false });
  expect(Object.values(again.doc.nodes).some((node) => node.text === "After")).toBe(true);
  expect(again.problems).toEqual([]);
  expect((await again.store.history()).length).toBeGreaterThan(0);
  expect(await backups(dir)).toEqual(kept);
  await again.close();
});

test("a database that is not a database at all is handled the same way; three backups are kept", async () => {
  const { dir } = await siteWithHistory();
  const seen = new Set<string>();
  for (let round = 0; round < 5; round++) {
    await writeFile(join(dir, ".cms", "site.db"), `garbage ${round}`);
    const site = await openSite(dir, { ...quiet, scaffold: false });
    expect(Object.values(site.doc.nodes).some((node) => node.text === "Kept")).toBe(true);
    expect(site.problems.map((problem) => problem.kind)).toEqual(["info"]);
    await site.close();
    const now = await backups(dir);
    for (const name of now) seen.add(name);
    expect(now.length).toBe(Math.min(round + 1, 3));
  }
  // Five were made in all, each under a name of its own; the newest three stay.
  expect(seen.size).toBe(5);
  expect(await backups(dir)).toEqual([...seen].sort().slice(-3));
});

test("a document that parses but breaks an invariant is not trusted either", async () => {
  const { dir } = await siteWithHistory();
  const db = new Database(join(dir, ".cms", "site.db"));
  const row = db.query("select seq, doc from snapshots order by seq desc limit 1").get() as {
    seq: number;
    doc: string;
  };
  const doc = JSON.parse(row.doc);
  doc.site = {};
  db.run("delete from log where seq > ?", [row.seq]);
  db.run("update snapshots set doc = ? where seq = ?", [JSON.stringify(doc), row.seq]);
  db.close();
  const site = await openSite(dir, { ...quiet, scaffold: false });
  expect(site.doc.site.site).toBeDefined();
  expect(site.problems.map((problem) => problem.kind)).toEqual(["info"]);
  expect(await backups(dir)).toHaveLength(1);
  await site.close();
});

/** A store whose appends fail while `broken()` says so. */
function flaky(store: SiteStore, broken: () => boolean, attempts: { count: number }): SiteStore {
  return {
    load: () => store.load(),
    head: () => store.head(),
    append(entry) {
      attempts.count++;
      return broken() ? Promise.reject(new Error("disk full")) : store.append(entry);
    },
    snapshot: (doc, seq) => store.snapshot(doc, seq),
    history: (opts) => store.history(opts),
    compact: (opts) => store.compact(opts),
    getMeta: (key) => store.getMeta(key),
    setMeta: (key, value) => store.setMeta(key, value),
    close: () => store.close(),
  };
}

test("a database write that fails is reported, retried with growing waits, and nothing is missing afterwards", async () => {
  const dir = await tempDir();
  let broken = false;
  const attempts = { count: 0 };
  const site = await openSite(dir, {
    ...quiet,
    wrapStore: (store) => flaky(store, () => broken, attempts),
    persistRetryDelaysMs: [20, 40, 80, 160, 320, 640],
  });
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  const insert = (text: string) =>
    site.server.execute(OWNER, "node.insert", { parentId: root, node: { tag: "p", text } });
  await site.flush();
  const before = site.server.seq;

  broken = true;
  attempts.count = 0;
  const started = performance.now();
  insert("one");
  insert("two");
  insert("three");
  await until(() => attempts.count >= 3);
  const problem = site.problems.find((candidate) => candidate.kind === "persist");
  expect(problem?.message).toContain("disk full");
  expect(problem?.message).toContain("Trying again");
  // Backoff: three attempts take at least the first two waits.
  expect(performance.now() - started).toBeGreaterThanOrEqual(55);
  // The site files do not wait for the database.
  await until(async () =>
    (await readFile(join(dir, "pages/index.page.html"), "utf8")).includes("three"),
  );

  broken = false;
  await site.flush();
  expect(site.problems).toEqual([]);
  // Every transaction is in the history, in order: the queue waited behind the retry.
  const history = await site.store.history();
  expect(history.map((entry) => entry.seq).slice(0, 3)).toEqual([
    before + 3,
    before + 2,
    before + 1,
  ]);
  expect(await site.store.load()).toEqual({ doc: site.doc, seq: before + 3 });
  await site.close();
});

test("a failure that outlasts every retry is still a problem, the document is safe, and closing does not hang", async () => {
  const dir = await tempDir();
  let broken = false;
  const attempts = { count: 0 };
  const site = await openSite(dir, {
    ...quiet,
    wrapStore: (store) => flaky(store, () => broken, attempts),
    persistRetryDelaysMs: [10, 10],
  });
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  await site.flush();
  const before = site.server.seq;
  broken = true;
  site.server.execute(OWNER, "node.insert", {
    parentId: root,
    node: { tag: "p", text: "lost step" },
  });
  await site.flush();
  expect(attempts.count).toBeGreaterThanOrEqual(3);
  const problem = site.problems.find((candidate) => candidate.kind === "persist");
  expect(problem?.message).toContain("history is missing");

  // The next write that goes through re-bases the store on the whole document.
  broken = false;
  site.server.execute(OWNER, "node.insert", { parentId: root, node: { tag: "p", text: "next" } });
  await site.flush();
  expect(await site.store.load()).toEqual({ doc: site.doc, seq: before + 2 });

  // Closing while a write is failing gives up the waiting, not the folder.
  broken = true;
  site.server.execute(OWNER, "node.insert", {
    parentId: root,
    node: { tag: "p", text: "closing" },
  });
  const started = performance.now();
  await site.close();
  expect(performance.now() - started).toBeLessThan(2000);
  const reopened = await openSite(dir, { ...quiet, scaffold: false });
  // The files had it all along.
  expect(Object.values(reopened.doc.nodes).some((node) => node.text === "closing")).toBe(true);
  await reopened.close();
});

test("the log is compacted on a schedule and on close", async () => {
  const dir = await tempDir();
  const count = (file: string) => {
    const db = new Database(file, { readonly: true });
    try {
      return (db.query("select count(*) as n from log").get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  const site = await openSite(dir, { ...quiet, compactEveryMs: 40, compactKeep: 5 });
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  // Past one snapshot (every 500 transactions), so there is something to cut behind.
  for (let n = 0; n < 520; n++)
    site.server.execute(OWNER, "style.set", { sourceId: root, declarations: { "--n": String(n) } });
  await site.flush();
  const file = join(dir, ".cms", "site.db");
  await until(() => count(file) < 100, 5000);
  const scheduled = count(file);
  expect(scheduled).toBeGreaterThan(0);
  // History still reads, and the document still loads whole.
  expect((await site.store.history({ limit: 3 })).length).toBe(3);
  expect(await site.store.load()).toEqual({ doc: site.doc, seq: site.server.seq });
  await site.close();

  // On close too, with the timer out of the picture.
  const second = await openSite(dir, {
    ...quiet,
    scaffold: false,
    compactEveryMs: 3_600_000,
    compactKeep: 5,
  });
  for (let n = 0; n < 520; n++)
    second.server.execute(OWNER, "style.set", {
      sourceId: root,
      declarations: { "--m": String(n) },
    });
  await second.flush();
  expect(count(file)).toBeGreaterThan(500);
  await second.close();
  expect(count(file)).toBeLessThan(100);
});
