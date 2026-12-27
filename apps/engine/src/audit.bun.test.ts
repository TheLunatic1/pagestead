import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

test("reports what is wrong with the pages as they go out, and nothing that is fine", async () => {
  const dir = await tempDir("audit");
  await mkdir(join(dir, "pages"), { recursive: true });
  await mkdir(join(dir, "public"), { recursive: true });
  await writeFile(join(dir, "public", "menu.pdf"), "x");
  await writeFile(
    join(dir, "pages", "index.page.html"),
    `<head><title>Home</title><meta name="description" content="A place."></head>
<body data-n="r"><h1 data-n="a">One</h1><h3 data-n="b">Three</h3>
<img data-n="c" src="/x.png"><img data-n="d" src="/y.png" alt="">
<a data-n="e" href="/about">About</a><a data-n="f" href="/gone">Gone</a><a data-n="g" href="/menu.pdf">Menu</a>
<a data-n="h" href="https://elsewhere.example/nope">Out</a><a data-n="i" href="#top"></a><a data-n="j" href="mailto:a@b.example">Mail</a></body>`,
  );
  await writeFile(
    join(dir, "pages", "about.page.html"),
    `<head><title>Home</title></head><body data-n="r2"><h2 data-n="q">No first heading</h2></body>`,
  );
  const run = await startEngine(dir);
  const { issues } = await (await run.api("/_api/audit")).json();
  const said = issues.map((each: any) =>
    [each.code, each.path, each.detail].filter(Boolean).join(" "),
  );
  for (const line of [
    "no-address",
    "no-404",
    "heading-skipped / Three",
    "alt-missing / /x.png",
    "link-broken / /gone",
    "link-empty / #top",
    "h1-missing /about",
    "description-missing /about",
  ])
    expect(said).toContain(line);
  expect(said.filter((line: string) => line.startsWith("title-twice"))).toHaveLength(1);
  expect(said.join("\n")).not.toMatch(/menu\.pdf|elsewhere|y\.png|mailto|h1-missing \/$/m);
  expect(issues[0].level).toBe("problem");
});
