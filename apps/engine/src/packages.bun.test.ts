import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Functions } from "./functions/index.ts";
import { INSTALLED_MARK, installPackages } from "./packages.ts";
import { openSite } from "./site.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms packages "));
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};

/** A package from the disk, so that nothing here needs the network. */
async function withPackage() {
  await put(
    "vendor/tiny/package.json",
    '{"name":"tiny","version":"1.0.0","main":"index.js","scripts":{"postinstall":"echo ran > ran.txt"}}',
  );
  await put("vendor/tiny/index.js", 'export const word = "from a package";');
  await put("package.json", '{"private":true,"dependencies":{"tiny":"file:./vendor/tiny"}}');
}

test("installs what is listed and missing, once, and leaves the repo's files alone", async () => {
  expect(await installPackages(dir)).toEqual({ changed: false });
  await withPackage();
  const list = await readFile(join(dir, "package.json"), "utf8");
  expect(await installPackages(dir)).toEqual({ changed: true });
  expect(existsSync(join(dir, "node_modules/tiny/index.js"))).toBe(true);
  expect(existsSync(join(dir, "node_modules/tiny/ran.txt"))).toBe(false);
  expect(existsSync(join(dir, "bun.lock"))).toBe(false);
  expect(await readFile(join(dir, "package.json"), "utf8")).toBe(list);
  expect(await installPackages(dir)).toEqual({ changed: false });
  // A lock file that came with a pull names other versions.
  await writeFile(join(dir, INSTALLED_MARK), "an older lock file");
  expect(await installPackages(dir)).toEqual({ changed: true });
}, 60_000);

test("says what went wrong", async () => {
  await put("package.json", '{"private":true,"dependencies":{"gone":"file:./nowhere"}}');
  const { changed, problem } = await installPackages(dir);
  expect(changed).toBe(false);
  expect(problem).toBeTruthy();
}, 60_000);

test("a clone opened in the Studio gets its packages, also when they come later", async () => {
  await put("code/functions/hi.ts", 'import { word } from "tiny";\nexport const GET = () => word;');
  const site = await openSite(dir);
  const functions = new Functions(site, { trusted: true });
  try {
    await functions.trust("the deployment");
    expect((await functions.view()).problems).not.toEqual([]);
    await withPackage();
    const until = Date.now() + 30_000;
    while ((await functions.view()).problems.length > 0 && Date.now() < until) await Bun.sleep(100);
    expect((await functions.view()).problems).toEqual([]);
  } finally {
    await functions.close();
    await site.close();
  }
}, 60_000);

test("packages somebody installs from a terminal are found too", async () => {
  await put("code/functions/hi.ts", 'import { word } from "tiny";\nexport const GET = () => word;');
  const site = await openSite(dir);
  const functions = new Functions(site, { trusted: true });
  try {
    expect((await functions.view()).problems).not.toEqual([]);
    await put("node_modules/tiny/package.json", '{"name":"tiny","main":"index.js"}');
    await put("node_modules/tiny/index.js", "export const word = 1;");
    await put("package.json", '{"private":true,"dependencies":{"tiny":"1.0.0"}}');
    const until = Date.now() + 15_000;
    // The code itself is as it was, and is bundled again all the same.
    while ((await functions.view()).problems.length > 0 && Date.now() < until) await Bun.sleep(100);
    expect((await functions.view()).problems).toEqual([]);
  } finally {
    await functions.close();
    await site.close();
  }
}, 30_000);
