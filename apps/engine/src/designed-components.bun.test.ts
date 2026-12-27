import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openSite } from "./site.ts";
import { cleanup, startEngine, tempDir, until } from "./testing.ts";

afterAll(cleanup);

const HTML = "components/card.html";
const auth = { Authorization: "Bearer owner-token" };

test("a component lives in the site's files: written, edited outside, cloned, served, deleted", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const read = (path: string) => readFile(join(dir, path), "utf8");
  const page = Object.values(engine.site.doc.pages)[0]!;
  const made = await engine.command<{ id: string }>("node.insert", {
    parentId: page.rootNodeId,
    node: { tag: "article", styles: { padding: "24px" }, children: [{ tag: "h3", text: "Title" }] },
  });
  await engine.command("component.create", { name: "Card", nodeId: made.id });
  await engine.command("instance.insert", { componentId: "card", parentId: page.rootNodeId });
  await engine.site.flush();
  expect(await read(HTML)).toContain("<title>Card</title>");
  expect(await read("components/card.css")).toContain("padding: 24px");
  expect((await read("pages/index.page.html")).match(/<x-card /g)).toHaveLength(2);

  // An edit of the component in another program shows wherever it is used.
  await writeFile(join(dir, HTML), (await read(HTML)).replace("Title", "Edited outside"));
  await until(async () =>
    Object.values(engine.site.doc.nodes).some((node) => node.text === "Edited outside"),
  );
  const served = await (await fetch(`${engine.url}/`, { headers: auth })).text();
  expect(served.match(/<h3[^>]*>Edited outside<\/h3>/g)).toHaveLength(2);
  expect(served).not.toContain("<x-card");

  await engine.site.flush();
  const clone = await tempDir("clone");
  await cp(dir, clone, { recursive: true, filter: (source) => !source.includes(".cms") });
  const reopened = await openSite(clone, { watch: false });
  try {
    expect(reopened.doc).toEqual(engine.site.doc);
    expect(reopened.problems).toEqual([]);
  } finally {
    await reopened.close();
  }

  await engine.command("component.remove", { id: "card", inUse: "detach" });
  await engine.site.flush();
  expect(existsSync(join(dir, HTML))).toBe(false);
  expect(existsSync(join(dir, "components/card.css"))).toBe(false);
  expect(await read("pages/index.page.html")).not.toContain("x-card");
});
