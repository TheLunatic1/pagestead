import { afterAll, expect, test } from "bun:test";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openSite } from "./site.ts";
import { cleanup, openSync, sleep, startEngine, tempDir, until } from "./testing.ts";

afterAll(cleanup);

const PAGE = "pages/index.page.html";
const read = (dir: string, path: string) => readFile(join(dir, path), "utf8");
const auth = { Authorization: "Bearer owner-token" };

function nodeByTag(site: { doc: import("@pagestead/schema").Document }, tag: string) {
  const node = Object.values(site.doc.nodes).find((candidate) => candidate.tag === tag);
  if (!node) throw new Error(`no <${tag}>`);
  return node;
}

function textOf(
  site: { doc: import("@pagestead/schema").Document },
  tag: string,
): string | undefined {
  const parent = nodeByTag(site, tag);
  return Object.values(site.doc.nodes).find((node) => node.parentId === parent.id)?.text;
}

test("an empty folder gets a starter site, and only what belongs to it", async () => {
  const dir = await tempDir();
  const { site } = await startEngine(dir);
  expect(Object.values(site.doc.pages).map((page) => page.path)).toEqual(["/"]);
  expect(await read(dir, PAGE)).toContain("<h1");
  expect(await read(dir, "cms.config.json")).toContain('"breakpoints"');
  expect(await read(dir, ".gitignore")).toContain(".cms/");
  expect(await read(dir, PAGE)).not.toContain("\r");
  expect(site.problems).toEqual([]);
});

test("a command over REST reaches the files, and a fresh clone rebuilds the same document", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const root = Object.values(engine.site.doc.pages)[0]!.rootNodeId;
  await engine.command("node.insert", {
    parentId: root,
    node: {
      tag: "section",
      styles: { padding: "40px" },
      children: [{ tag: "h2", text: "Pricing" }],
    },
  });
  const created = await engine.command<{ id: string }>("class.create", {
    name: "card",
    declarations: { "border-radius": "8px" },
  });
  await engine.command("node.setClasses", {
    id: nodeByTag(engine.site, "section").id,
    classes: [created.id],
  });
  await engine.command("page.create", { path: "/about/team", title: "Team" });

  await until(async () => (await read(dir, PAGE)).includes("Pricing"));
  await engine.site.flush();
  expect(await read(dir, "pages/index.page.css")).toContain("padding: 40px");
  expect(await read(dir, "styles/classes.css")).toContain(".card");
  expect(await read(dir, "pages/about/team.page.html")).toContain("<title>Team</title>");

  // A clone has the files and nothing else: no working database.
  const clone = await tempDir("clone");
  await cp(dir, clone, { recursive: true, filter: (source) => !source.includes(".cms") });
  const reopened = await openSite(clone, { watch: false });
  try {
    expect(reopened.doc).toEqual(engine.site.doc);
    expect(reopened.problems).toEqual([]);
  } finally {
    await reopened.close();
  }
});

test("an edit made in another program reaches a connected client within 500 ms", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const socket = await openSync(engine.url, auth);
  const before = await read(dir, PAGE);

  const samples: number[] = [];
  for (let round = 0; round < 5; round++) {
    const seen = socket.messages.length;
    const current = await read(dir, PAGE);
    const started = performance.now();
    await writeFile(
      join(dir, PAGE),
      current.replace(/<h1([^>]*)>[^<]*</, `<h1$1>Edited ${round}<`),
    );
    const message = await socket.next(
      (m) => m.type === "tx" && socket.messages.indexOf(m) >= seen && m.tx.command === "files.sync",
    );
    samples.push(performance.now() - started);
    if (message.type !== "tx") throw new Error("expected a transaction");
    expect(message.tx.actor.kind).toBe("system");
    expect(message.tx.changes).toEqual([
      expect.objectContaining({ op: "patch", table: "nodes", set: { text: `Edited ${round}` } }),
    ]);
    await sleep(120);
  }
  const worst = Math.max(...samples);
  console.log(
    `external edit -> tx latency: median ${samples.sort((a, b) => a - b)[2]!.toFixed(0)} ms, worst ${worst.toFixed(0)} ms`,
  );
  expect(worst).toBeLessThan(500);
  expect(before).not.toContain("Edited");

  // A page stylesheet edited by hand arrives the same way.
  const h1 = nodeByTag(engine.site, "h1").id;
  await writeFile(join(dir, "pages/index.page.css"), `[data-n="${h1}"] {\n  color: red;\n}\n`);
  const styled = await socket.next(
    (m) => m.type === "tx" && m.tx.changes.some((change) => change.table === "styles"),
  );
  expect(styled.type === "tx" && styled.tx.changes[0]).toMatchObject({
    op: "put",
    value: { sourceId: h1, property: "color", value: "red" },
  });
  socket.close();
});

test("the periodic scan catches edits when the file watcher sees nothing", async () => {
  const dir = await tempDir();
  const { site } = await startEngine(dir, { site: { nativeWatch: false, scanIntervalMs: 60 } });
  const html = await read(dir, PAGE);
  await writeFile(join(dir, PAGE), html.replace(/<h1([^>]*)>[^<]*</, "<h1$1>By scan<"));
  await until(() => textOf(site, "h1") === "By scan");
});

test("a command and an outside edit at the same moment both survive, with no write loop", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const { site } = engine;
  const h1 = nodeByTag(site, "h1").id;
  const html = await read(dir, PAGE);
  const seq = site.server.seq;

  await Promise.all([
    engine.command("node.setText", { id: h1, text: "From the command" }),
    // Written from the old text: this copy does not know about the command.
    writeFile(join(dir, PAGE), html.replace(/<p([^>]*)>[^<]*</, "<p$1>From the file<")),
  ]);
  await until(async () => {
    const text = await read(dir, PAGE);
    return text.includes("From the command") && text.includes("From the file");
  });
  expect(textOf(site, "h1")).toBe("From the command");
  expect(textOf(site, "p")).toBe("From the file");

  // Quiet afterwards: the file stops changing and no further transactions appear.
  await site.flush();
  const settled = { seq: site.server.seq, mtime: (await stat(join(dir, PAGE))).mtimeMs };
  expect(settled.seq - seq).toBeLessThanOrEqual(3);
  await sleep(700);
  expect(site.server.seq).toBe(settled.seq);
  expect((await stat(join(dir, PAGE))).mtimeMs).toBe(settled.mtime);
  expect(site.problems).toEqual([]);
});

test("the same race many times over never loses a side", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const { site } = engine;
  const h1 = nodeByTag(site, "h1").id;
  for (let round = 0; round < 12; round++) {
    const html = await read(dir, PAGE);
    const edit = writeFile(
      join(dir, PAGE),
      html.replace(/<p([^>]*)>[^<]*</, `<p$1>file ${round}<`),
    );
    // Vary which side lands first.
    if (round % 3 === 0) await sleep(round * 5);
    await Promise.all([engine.command("node.setText", { id: h1, text: `command ${round}` }), edit]);
    await until(() => textOf(site, "p") === `file ${round}`);
    expect(textOf(site, "h1")).toBe(`command ${round}`);
    await site.flush();
    const text = await read(dir, PAGE);
    expect(text).toContain(`command ${round}`);
    expect(text).toContain(`file ${round}`);
  }
});

test("a malformed file is reported, changes nothing, and is picked up once fixed", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const { site } = engine;
  const good = await read(dir, PAGE);
  const doc = site.doc;

  await writeFile(join(dir, "cms.config.json"), '{\n  "version": 1,\n  "breakpoints": [\n');
  await until(() => site.problems.length > 0);
  expect(site.problems[0]).toMatchObject({ kind: "source", file: "cms.config.json" });
  expect(site.problems[0]?.line).toBeGreaterThan(0);
  expect(site.doc).toBe(doc);

  // The API says so too.
  const overview = (await (await engine.api("/_api/site")).json()) as { problems: unknown[] };
  expect(overview.problems).toHaveLength(1);

  // Edits keep working, but the Engine does not write over files it could not read.
  await engine.command("node.setText", { id: nodeByTag(site, "h1").id, text: "While broken" });
  await sleep(250);
  expect(await read(dir, PAGE)).toBe(good);
  expect(await read(dir, "cms.config.json")).toContain('"breakpoints": [\n');

  await writeFile(
    join(dir, "cms.config.json"),
    JSON.stringify({ version: 1, breakpoints: [{ id: "base", label: "Wide" }] }),
  );
  await until(() => site.problems.length === 0);
  expect(site.doc.breakpoints.base?.label).toBe("Wide");
  expect(Object.keys(site.doc.breakpoints)).toEqual(["base"]);
  // The edit made meanwhile was kept and now reaches its file.
  expect(textOf(site, "h1")).toBe("While broken");
  await until(async () => (await read(dir, PAGE)).includes("While broken"));
});

test("files the Engine does not own are never touched", async () => {
  const dir = await tempDir();
  await mkdir(join(dir, "code/components"), { recursive: true });
  await mkdir(join(dir, "public"), { recursive: true });
  await mkdir(join(dir, "pages"), { recursive: true });
  const mine: Record<string, string> = {
    "README.md": "# Mine\r\n",
    "code/components/Hero.tsx": "export const Hero = () => null;\n",
    "public/robots.txt": "User-agent: *\n",
    "pages/notes.txt": "not a page\n",
    ".gitignore": "dist/\n",
  };
  for (const [path, text] of Object.entries(mine)) await writeFile(join(dir, path), text);

  const engine = await startEngine(dir);
  const created = await engine.command<{ pageId: string }>("page.create", { path: "/gone" });
  await until(() => stat(join(dir, "pages/gone.page.html")).catch(() => false));
  // Removing a page removes its files, and nothing else.
  engine.site.server.applyChanges(
    { kind: "system", id: "test" },
    [
      ...Object.values(engine.site.doc.nodes)
        .filter((node) => node.pageId === created.pageId)
        .map((node) => ({ op: "del" as const, table: "nodes" as const, id: node.id })),
      { op: "del", table: "pages", id: created.pageId },
    ],
    "test.removePage",
  );
  await engine.site.flush();
  expect(await stat(join(dir, "pages/gone.page.html")).catch(() => undefined)).toBeUndefined();

  for (const [path, text] of Object.entries(mine))
    if (path !== ".gitignore") expect(await read(dir, path)).toBe(text);
  expect(await read(dir, ".gitignore")).toBe("dist/\n.cms/\n");
});

test("edits made while the Engine was off join the history as one files.sync", async () => {
  const dir = await tempDir();
  const first = await openSite(dir, { watch: false });
  const seq = first.server.seq;
  await first.close();

  const html = await read(dir, PAGE);
  await writeFile(join(dir, PAGE), html.replace(/<h1([^>]*)>[^<]*</, "<h1$1>Offline<"));

  const second = await openSite(dir, { watch: false });
  try {
    expect(textOf(second, "h1")).toBe("Offline");
    expect(second.server.seq).toBe(seq + 1);
    const [latest] = await second.store.history({ limit: 1 });
    expect(latest?.tx.command).toBe("files.sync");
    // History from before is still there.
    expect((await second.store.history()).length).toBe(seq + 1);
  } finally {
    await second.close();
  }
});

test("a second Engine on the same folder is refused", async () => {
  const dir = await tempDir();
  const site = await openSite(dir, { watch: false });
  await expect(openSite(dir, { watch: false })).rejects.toThrow(/already has/);
  await site.close();
  await (await openSite(dir, { watch: false })).close();
});
