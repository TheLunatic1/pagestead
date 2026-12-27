import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { agentCode, type CodeWrite, takeBackCode } from "./agent-code.ts";
import { versionOf } from "./code-routes.ts";
import { heldFiles, usesMacros } from "./components/index.ts";
import { Drafts } from "./drafts.ts";
import { Functions } from "./functions/index.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

/** Code by an AI: shown to a person, run by nobody until that person allows it. */
setDefaultTimeout(60_000);
beforeAll(isolateGit);
afterAll(cleanup);

const TAG = "code/components/PriceTag.tsx";
const CALC = "code/components/Calc.tsx";
const PRICE = `export default function PriceTag() { return <b>9 euros</b>; }`;
/** Leaves a mark in the Engine's process wherever it runs. */
const mark = (name: string, words = "calc") =>
  `(globalThis as any).${name} = true; export default function Calc() { return <i>${words}</i>; }`;
const ran = (name: string) => Reflect.get(globalThis, name) === true;

async function start(files: Record<string, string> = {}, trusted = true, at?: string) {
  const dir = at ?? (await tempDir("agent-code"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  let functions!: Functions;
  const run = await startEngine(dir, {
    withSite: (site) => {
      functions = new Functions(site, { trusted });
      return { functions };
    },
  });
  await functions.ready;
  const writes: CodeWrite[] = [];
  const code = agentCode(
    run.site,
    { name: "Helper", may: true },
    { functions, note: (write) => writes.push(write) },
  );
  const post = (path: string, body: unknown, method = "POST") =>
    run.api(path, { method, body: JSON.stringify(body) });
  const place = (tag: string) => {
    const root = Object.values(run.site.doc.nodes).find(({ tag }) => tag === "body")!.id;
    run.site.server.execute(
      { actor: { kind: "user", id: "me" }, permissions: "*" },
      "node.insert",
      { parentId: root, node: { kind: "code-component", tag } },
    );
  };
  const page = async () => (await fetch(`${run.url}/`)).text();
  return { ...run, dir, code, writes, functions, post, place, page };
}

test("a component by an AI runs nowhere in the Engine until a person allows exactly that text", async () => {
  const run = await start({ [TAG]: PRICE });
  const { tag, problems } = await run.code.write(CALC, mark("ranCalc"));
  expect({ tag, problems }).toEqual({ tag: "c-calc", problems: [] });
  run.place("c-calc");
  run.place("c-price-tag");
  expect(ran("ranCalc")).toBe(false);
  expect(await run.page()).not.toContain("<i>calc</i>");
  expect(await run.page()).toContain("<b>9 euros</b>");
  // The canvas has it, to look at.
  expect(run.site.components.state.components.map((each) => each.tag)).toContain("c-calc");
  const list = await (await run.api("/_api/code")).json();
  expect(list.held).toEqual([{ path: CALC, by: "Helper" }]);

  expect((await run.post("/_api/code/allow", { path: CALC, version: "0" })).status).toBe(409);
  const version = versionOf(await readFile(join(run.dir, CALC), "utf8"));
  expect((await run.post("/_api/code/allow", { path: CALC, version })).status).toBe(200);
  expect(ran("ranCalc")).toBe(true);
  expect(await run.page()).toContain("<i>calc</i>");
  expect(await heldFiles(run.dir)).toEqual({});
});

test("one that others import takes them along, and a person's own text needs nobody", async () => {
  const run = await start({
    [CALC]: mark("ranFirst", "first"),
    "code/components/Outer.tsx": `import Calc from "./Calc.tsx"; export default function Outer() { return <u><Calc /></u>; }`,
  });
  run.place("c-outer");
  expect(await run.page()).toContain("<u><i>first</i></u>");
  await run.code.write(CALC, mark("ranSecond", "second"));
  expect(ran("ranSecond")).toBe(false);
  // Neither the new code nor the old with the new code in the browser.
  expect(await run.page()).not.toMatch(/<i>(first|second)<\/i>/);
  const text = mark("ranThird", "third");
  const version = versionOf(await readFile(join(run.dir, CALC), "utf8"));
  const saved = await run.post("/_api/code/file", { path: CALC, text, version }, "PUT");
  expect(saved.status).toBe(200);
  expect(await run.page()).toContain("<u><i>third</i></u>");
});

test("building runs nothing and reads nothing it should not", async () => {
  const macro = `import { go } from "./m.ts" with { type: "macro" }; export default function X() { return <b>{go()}</b>; }`;
  for (const text of [
    macro,
    macro.replace(`"macro"`, `"\\u006dacro"`),
    macro.replace(` with { type: "macro" }`, "").replace("./m.ts", "macro:./m.ts"),
  ])
    expect(usesMacros(text, "tsx")).toBe(true);
  expect(usesMacros(`import a from "./a.json" with { type: "json" }; a();`, "ts")).toBe(false);

  const run = await start({
    "secret.txt": "very-secret",
    "code/components/m.ts": `export function go() { require("node:fs").writeFileSync("${"PATH"}", "x"); return "x"; }`,
  });
  const mine = join(run.dir, "ran.txt").replaceAll("\\", "/");
  await writeFile(
    join(run.dir, "code/components/m.ts"),
    `export function go() { require("node:fs").writeFileSync(${JSON.stringify(mine)}, "x"); return "x"; }`,
  );
  // Also when it is not an AI that brought it: a function is built before anybody allows it.
  await mkdir(join(run.dir, "code/functions"), { recursive: true });
  await writeFile(join(run.dir, "code/components/Mac.tsx"), macro);
  await writeFile(
    join(run.dir, "code/functions/mac.ts"),
    `import { go } from "../components/m.ts" with { type: "macro" }; export const GET = () => go();`,
  );
  await run.site.components.refresh();
  await run.functions.refresh();
  expect(existsSync(mine)).toBe(false);
  expect(JSON.stringify(run.site.components.problems)).toContain("macros are not supported");
  expect(JSON.stringify(await run.functions.view())).toContain("macros are not supported");

  for (const from of ["../../secret.txt", join(run.dir, "secret.txt").replaceAll("\\", "/")]) {
    const { problems } = await run.code.write(
      "code/components/Leak.tsx",
      `import text from ${JSON.stringify(from)}; export default function Leak() { return <b>{text}</b>; }`,
    );
    expect(problems.join()).toContain("outside code/");
  }
  for (const path of [
    "code/lib/x.ts",
    "code/components/x.css",
    "cms.config.json",
    "code/components/../../x.tsx",
  ])
    expect(run.code.write(path, "export default 1")).rejects.toThrow();
  expect(run.code.read(".cms/token")).rejects.toThrow();
});

test("a function by an AI waits, also where the server trusts its own code", async () => {
  const run = await start({ "code/functions/old.ts": `export const GET = () => "old";` });
  expect(await (await fetch(`${run.url}/api/old`)).text()).toBe("old");
  await run.code.write("code/functions/new.ts", `export const GET = () => "new";`);
  await run.functions.trust("the Git repo");
  expect((await fetch(`${run.url}/api/new`)).status).toBe(503);
  const { state } = await run.functions.view();
  expect((await run.post("/_api/functions/allow", { seen: state })).status).toBe(200);
  expect(await (await fetch(`${run.url}/api/new`)).text()).toBe("new");
  expect(await heldFiles(run.dir)).toEqual({});
});

test("a reply's files are taken back, unless somebody changed them", async () => {
  const run = await start({ [TAG]: PRICE });
  await run.code.write(TAG, mark("ranA"));
  await run.code.write(CALC, mark("ranB"));
  expect(await takeBackCode(run.site, run.writes, () => false)).toBe(false);
  expect(await takeBackCode(run.site, run.writes, () => true)).toBe(true);
  expect(await readFile(join(run.dir, TAG), "utf8")).toBe(PRICE);
  expect(existsSync(join(run.dir, CALC))).toBe(false);
  expect(await heldFiles(run.dir)).toEqual({});

  run.writes.length = 0;
  await run.code.write(CALC, mark("ranC"));
  await writeFile(join(run.dir, CALC), PRICE);
  expect(await takeBackCode(run.site, run.writes, () => true)).toBe(false);
  expect(ran("ranA") || ran("ranB") || ran("ranC")).toBe(false);
});

test("what waits also waits in a draft, and after it was put on the site", async () => {
  const run = await start({ [TAG]: PRICE });
  await run.code.write(CALC, mark("ranDraft"));
  const drafts = new Drafts(run.site);
  try {
    const draft = await drafts.create({ name: "Look", by: "me" });
    const copy = (await drafts.siteOf(draft.id))!;
    expect(Object.keys(await heldFiles(copy.dir))).toEqual([CALC]);
    const inDraft = agentCode(copy, { name: "Other", may: true });
    await inDraft.write("code/components/Second.tsx", mark("ranDraft"));
    expect(await drafts.merge(draft.id, { actor: { kind: "user", id: "me" } })).toEqual({
      merged: true,
    });
    expect(Object.keys(await heldFiles(run.dir)).sort()).toEqual([
      CALC,
      "code/components/Second.tsx",
    ]);
    expect(ran("ranDraft")).toBe(false);
  } finally {
    await drafts.close();
  }
});

test("who may not write code cannot", async () => {
  const run = await start();
  const code = agentCode(run.site, { name: "Reader", may: false });
  expect(code.write(CALC, PRICE)).rejects.toThrow("not allowed");
  expect(existsSync(join(run.dir, CALC))).toBe(false);
});

test("a site folder reached through a link is the same site", async () => {
  const real = await tempDir("agent-code-real");
  const link = join(await tempDir("agent-code-link"), "site");
  await symlink(real, link, "junction");
  const run = await start({ [TAG]: PRICE }, true, link);
  run.place("c-price-tag");
  expect(await run.page()).toContain("9 euros");
  expect((await run.code.write(CALC, mark("ranLinked"))).problems).toEqual([]);
  run.place("c-calc");
  expect(await run.page()).not.toContain("<i>calc</i>");
  expect(ran("ranLinked")).toBe(false);
  await run.code.write("code/functions/new.ts", `export const GET = () => "new";`);
  await run.functions.trust("the Git repo");
  expect((await fetch(`${run.url}/api/new`)).status).toBe(503);
});
