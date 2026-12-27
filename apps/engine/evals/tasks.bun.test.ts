import { afterAll, beforeAll, expect, test } from "bun:test";
import { cleanup, isolateGit, startEngine, tempDir } from "../src/testing.ts";
import { type Outcome, score, TASKS } from "./tasks.ts";

beforeAll(isolateGit);
afterAll(cleanup);
const words = TASKS.find(({ id }) => id === "words")!;
const pricing = TASKS.find(({ id }) => id === "pricing")!;

async function start() {
  const run = await startEngine(await tempDir("evals"));
  const before = run.site.server.doc;
  const outcome = async (): Promise<Outcome> => ({
    before,
    doc: run.site.server.doc,
    pages: { "/": await (await fetch(run.url)).text() },
  });
  return { ...run, before, outcome };
}

test("doing what was asked gets full marks, doing more does not", async () => {
  const run = await start();
  const heading = Object.values(run.before.nodes).find(({ tag }) => tag === "h1")!;
  const nothing = score(words, await run.outcome());
  expect(nothing.failed).toContain("the heading says it");
  const words2 = Object.values(run.before.nodes).find(({ parentId }) => parentId === heading.id)!;
  await run.command("node.setText", { id: words2.id, text: "Bread worth waking up for" });
  const done = score(words, await run.outcome());
  expect(done.failed).toEqual([]);
  expect(done.points).toBe(done.of);
  await run
    .command("style.set", { targetId: heading.id, property: "color", value: "#ff0000" })
    .catch(async () =>
      run.command("node.setProps", { id: heading.id, set: { title: "more than was asked" } }),
    );
  expect(score(words, await run.outcome()).failed).toContain("nothing else changed");
});

test("bad work loses points for what is bad about it", async () => {
  const run = await start();
  const before = run.before;
  const pages = {
    "/": `<h1>A</h1><h1>B</h1><img src="/a.png"><a href="/nowhere">x</a> Lorem ipsum Solo $9 Team $29 Studio $79`,
  };
  const bad = score(pricing, { before, doc: before, pages }, { "/": ["390px: too wide"] });
  expect(bad.failed).toEqual([
    "each plan lists something",
    "each plan has a button",
    "every page has exactly one main heading",
    "every image has an alt text",
    "links within the site lead somewhere",
    "no filler text",
    "/ looks right on every screen: 390px: too wide",
  ]);
});
