import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { type BundleProblem, heldFiles, untrustedCode } from "../components/index.ts";
import { realDir } from "../files.ts";
import { createFunctions } from "./core.ts";

export const FUNCTION_DIR = "code/functions";
export const API_PATH = "/api/";

/** What decides which packages the code gets, besides the code itself. */
const PACKAGE_FILES = ["package.json", "bun.lock"];

export interface FunctionFile {
  /** Site-relative POSIX path. */
  file: string;
  route: string;
}

/** "code/functions/orders/[id].ts" -> "/api/orders/[id]"; undefined for a helper or a test. */
export function routeOf(file: string): string | undefined {
  const path = /^code\/functions\/(.+)\.(?:ts|js|mjs|tsx|jsx)$/.exec(file)?.[1];
  if (path === undefined || /\.(?:test|spec|d)$/.test(path)) return undefined;
  const parts = path.split("/");
  if (parts.some((part) => !/^(?:[A-Za-z0-9][\w.-]*|\[[A-Za-z]\w*\])$/.test(part)))
    return undefined;
  if (parts.at(-1) === "index") parts.pop();
  return `/api/${parts.join("/")}`.replace(/\/$/, "");
}

/** Whether an address belongs to one of these routes. */
export function answers(routes: readonly string[], pathname: string): boolean {
  let given: string[];
  try {
    given = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return false;
  }
  return routes.some((route) => {
    const wanted = route.split("/").filter(Boolean);
    return (
      wanted.length === given.length &&
      wanted.every((part, i) => part.startsWith("[") || part === given[i])
    );
  });
}

export async function functionFiles(dir: string): Promise<FunctionFile[]> {
  const entries = await readdir(join(dir, ...FUNCTION_DIR.split("/")), {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  const byRoute = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = relative(dir, join(entry.parentPath, entry.name)).replaceAll(sep, "/");
    const route = routeOf(file);
    const other = route === undefined ? undefined : byRoute.get(route);
    if (route !== undefined && (other === undefined || file < other)) byRoute.set(route, file);
  }
  return [...byRoute]
    .map(([route, file]) => ({ route, file }))
    .sort((a, b) => (a.route < b.route ? -1 : 1));
}

export type FunctionBundle =
  | {
      ok: true;
      code: string;
      /** Every file of the site that is in it -> the hash of its content. */
      sources: Record<string, string>;
    }
  | { ok: false; problems: BundleProblem[] };

export async function hashOf(dir: string, file: string): Promise<string | undefined> {
  const bytes = await readFile(join(dir, ...file.split("/"))).catch(() => undefined);
  return bytes && createHash("sha256").update(bytes).digest("hex");
}

const ENTRY = "cms-functions-entry";

/**
 * One script with every function and `createFunctions`. `glue` connects it to its host: it
 * runs after `functions(services)` is defined, which makes the set.
 */
export async function bundleFunctions(
  siteDir: string,
  files: readonly FunctionFile[],
  glue: string,
  target: "bun" | "node" | "browser" = "bun",
): Promise<FunctionBundle> {
  const dir = await realDir(siteDir);
  const entry = `const createFunctions = ${createFunctions.toString()};
const modules = {${files
    .map(
      ({ route, file }) =>
        `${JSON.stringify(route)}: () => import(${JSON.stringify(resolve(dir, ...file.split("/")))})`,
    )
    .join(",\n")}};
const functions = (services) => createFunctions(modules, services);
${glue}`;
  const plugin: Bun.BunPlugin = {
    name: ENTRY,
    setup(build) {
      build.onResolve({ filter: new RegExp(`^${ENTRY}$`) }, ({ path }) => ({
        path,
        namespace: ENTRY,
      }));
      build.onLoad({ filter: /.*/, namespace: ENTRY }, () => ({ contents: entry, loader: "js" }));
    },
  };
  let result: Bun.BuildOutput;
  try {
    const held = new Set(Object.keys(await heldFiles(dir)));
    result = await Bun.build({
      entrypoints: [ENTRY],
      root: dir,
      target,
      format: "esm",
      splitting: false,
      minify: false,
      sourcemap: "none",
      metafile: true,
      throw: false,
      plugins: [plugin, untrustedCode(dir, held)],
      // What the functions may know of the environment, they are given when they run.
      env: "disable",
    });
  } catch (error) {
    return {
      ok: false,
      problems: [{ message: error instanceof Error ? error.message : String(error) }],
    };
  }
  const inside = (path: string): string | undefined => {
    const at = relative(dir, isAbsolute(path) ? path : resolve(path));
    return at.startsWith("..") || isAbsolute(at) ? undefined : at.replaceAll(sep, "/");
  };
  const output = result.outputs.find(({ kind }) => kind === "entry-point");
  if (!result.success || !output) {
    const problems = result.logs
      .filter(({ level }) => level === "error")
      .map((log): BundleProblem => {
        const file = log.position?.file ? inside(log.position.file) : undefined;
        return {
          message: log.message,
          ...(file === undefined ? {} : { file, line: log.position!.line }),
        };
      });
    return {
      ok: false,
      problems: problems.length > 0 ? problems : [{ message: "the bundler failed" }],
    };
  }

  const sources: Record<string, string> = {};
  const used = Object.keys(result.metafile?.inputs ?? {})
    .filter((path) => !path.startsWith(`${ENTRY}:`))
    .flatMap((path) => inside(path) ?? [])
    .filter((path) => !path.startsWith("node_modules/"));
  for (const file of [...new Set([...used, ...PACKAGE_FILES])].sort()) {
    const hash = await hashOf(dir, file);
    if (hash) sources[file] = hash;
  }
  return { ok: true, code: await output.text(), sources };
}
