import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { realDir } from "./files.ts";

/**
 * The npm packages a site's code uses. They are listed in its `package.json` and installed
 * beside it, never kept in the repo, so a fresh clone has to get them before its components
 * and functions build.
 */

const INSTALL_MS = 120_000;
/** Inside `node_modules`: the lock file those packages were installed from. */
export const INSTALLED_MARK = "node_modules/.cms-installed";

export async function packagesOf(dir: string): Promise<{ name: string; version: string }[]> {
  const text = await readFile(join(dir, "package.json"), "utf8").catch(() => "{}");
  try {
    const { dependencies = {} } = JSON.parse(text) as { dependencies?: Record<string, string> };
    return Object.entries(dependencies).map(([name, version]) => ({ name, version }));
  } catch {
    return [];
  }
}

/** Without install scripts: a package is code to bundle, not a program to run here. */
async function run(dir: string, args: string[]): Promise<string | undefined> {
  const child = Bun.spawn([process.execPath, ...args, "--ignore-scripts"], {
    cwd: dir,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("CMS_"))),
      BUN_BE_BUN: "1",
    },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    windowsHide: true,
    timeout: INSTALL_MS,
  });
  const said = await new Response(child.stderr).text();
  if ((await child.exited) === 0) return undefined;
  const errors = said.split("\n").filter((line) => /error/i.test(line));
  return errors.join("\n").slice(0, 500) || "the package manager stopped";
}

async function lockOf(dir: string): Promise<string | undefined> {
  const bytes = await readFile(join(dir, "bun.lock")).catch(() => undefined);
  return bytes && createHash("sha256").update(bytes).digest("hex");
}

async function mark(dir: string): Promise<void> {
  const file = join(dir, INSTALLED_MARK);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, (await lockOf(dir)) ?? "");
}

/** Found the way code finds it: a draft of the site lies inside it and shares its packages. */
async function isThere(dir: string, name: string): Promise<boolean> {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (await stat(join(at, "node_modules", name, "package.json")).catch(() => undefined))
      return true;
    if (dirname(at) === at) return false;
  }
}

async function isMissing(dir: string): Promise<boolean> {
  const wanted = await packagesOf(dir);
  if (wanted.length === 0) return false;
  for (const { name } of wanted) if (!(await isThere(dir, name))) return true;
  // Installed by somebody's own package manager there is no mark, and it is left to them.
  const from = await readFile(join(dir, INSTALLED_MARK), "utf8").catch(() => undefined);
  return from !== undefined && from !== ((await lockOf(dir)) ?? "");
}

/**
 * Bun's bundler remembers for as long as the process runs what it found in a folder, and
 * above all what it did not find: a package that arrives later would stay "not found" until
 * the Engine is started again. Looking for something with `Bun.resolveSync` and not finding
 * it is what makes it read that folder anew, and there is no other way to ask.
 */
export async function lookAgain(dir: string): Promise<void> {
  const root = await realDir(dir);
  const modules = join(root, "node_modules");
  const names: string[] = [];
  // Only those that are there: Bun may fetch a name that it cannot find.
  for (const { name } of await packagesOf(root))
    if (await stat(join(modules, name)).catch(() => undefined)) names.push(name);
  const code = join(root, "code");
  const inside = await readdir(code, { recursive: true, withFileTypes: true }).catch(() => []);
  const folders = [
    code,
    ...inside.filter((entry) => entry.isDirectory()).map((e) => join(e.parentPath, e.name)),
  ];
  const look = (what: string, from: string) => {
    try {
      Bun.resolveSync(what, from);
    } catch {
      // Not finding it is the point.
    }
  };
  const packages = names.flatMap((name) => [dirname(join(modules, name)), join(modules, name)]);
  for (const folder of [root, modules, ...packages, ...folders]) look("./.cms-nothing", folder);
  for (const folder of folders) for (const name of names) look(name, folder);
}

/** One at a time in a folder: two package managers would write over each other. */
const working = new Map<string, Promise<unknown>>();
function inTurn<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const key = resolve(dir);
  const done = (working.get(key) ?? Promise.resolve()).then(work);
  const settled = done
    .catch(() => {})
    .then(() => {
      if (working.get(key) === settled) working.delete(key);
    });
  working.set(key, settled);
  return done;
}

/** What went wrong, in the package manager's words, or undefined. */
export const changePackage = (dir: string, action: "add" | "remove", name: string) =>
  inTurn(dir, async () => {
    const problem = await run(dir, [action, name]);
    if (problem === undefined) await mark(dir);
    await lookAgain(dir);
    return problem;
  });

export interface Installed {
  /** False when everything was there already. */
  changed: boolean;
  problem?: string;
}

/** Install what `package.json` lists and is not there. Changes no file of the repo. */
export const installPackages = (dir: string): Promise<Installed> =>
  inTurn(dir, async () => {
    if (!(await isMissing(dir))) return { changed: false };
    const problem = await run(dir, ["install", "--no-save", "--omit=dev"]);
    if (problem !== undefined) return { changed: false, problem };
    await mark(dir);
    await lookAgain(dir);
    return { changed: true };
  });
