import { readFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { writeAtomic } from "../files.ts";

/**
 * Code of the site that nobody has vouched for. Building it must run none of it, and what an
 * AI agent wrote is held: the canvas shows it in its sandbox, but it neither runs in the
 * Engine nor goes on published pages until a person allows it.
 */
const FILE = ".cms/held.json";

export interface Held {
  by: string;
  at: string;
}

/** Path -> who wrote it. A file that says something else holds nothing that is known. */
export async function heldFiles(dir: string): Promise<Record<string, Held>> {
  try {
    const found = JSON.parse(await readFile(join(dir, FILE), "utf8")) as unknown;
    return typeof found === "object" && found !== null ? (found as Record<string, Held>) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    // Not the same as "nothing is held": code would run that nobody has allowed.
    throw new Error(`${FILE} cannot be read, so it is not known which code may run`);
  }
}

const turns = new Map<string, Promise<unknown>>();

/** Hold files, or let go of them (`null`). One change at a time for each site. */
export function changeHeld(dir: string, changes: Record<string, Held | null>): Promise<void> {
  const work = (turns.get(dir) ?? Promise.resolve()).then(async () => {
    const now = await heldFiles(dir);
    const next = { ...now };
    for (const [path, held] of Object.entries(changes)) {
      if (held) next[path] = held;
      else delete next[path];
    }
    if (JSON.stringify(next) !== JSON.stringify(now))
      await writeAtomic(join(dir, FILE), `${JSON.stringify(next, null, 2)}\n`);
  });
  turns.set(
    dir,
    work.catch(() => {}),
  );
  return work;
}

const LOADERS = { ".tsx": "tsx", ".jsx": "jsx", ".ts": "ts", ".js": "jsx", ".mjs": "js" } as const;

/** Bun runs a "macro" while it bundles, which would be before anybody could allow anything. */
export function usesMacros(text: string, loader: "tsx" | "jsx" | "ts" | "js"): boolean {
  try {
    new Bun.Transpiler({ loader, macro: false } as unknown as Bun.TranspilerOptions).transformSync(
      text,
    );
    return false;
  } catch (error) {
    // Anything else that is wrong with it, the bundler says better.
    const all = error instanceof AggregateError ? error.errors : [error];
    return all.some((each) => /macros are disabled/i.test(String(each?.message ?? each)));
  }
}

/**
 * For every build of a site's code. Macros are refused, and a held file may import only what
 * lies in `code/`, not the Engine's own files or anything else on the disk. With `leaveOut`
 * the held files are left out: the build is one that will be run.
 */
export function untrustedCode(
  dir: string,
  held: ReadonlySet<string>,
  leaveOut = false,
): Bun.BunPlugin {
  const inSite = (file: string) => {
    const path = relative(dir, file);
    return path.startsWith("..") || isAbsolute(path) ? undefined : path.replaceAll(sep, "/");
  };
  return {
    name: "cms-untrusted-code",
    setup(build) {
      if (held.size > 0)
        build.onResolve({ filter: /^(?:\.|\/|\\|[A-Za-z]:|file:)/ }, ({ path, importer }) => {
          if (!importer || !held.has(inSite(importer) ?? "")) return undefined;
          const target = inSite(resolve(dirname(importer), path));
          if (!path.startsWith(".") || !target?.startsWith("code/") || /(?:^|\/)\./.test(target))
            throw new Error(`${path} is outside code/, which code by an AI cannot import`);
          return undefined;
        });
      build.onLoad({ filter: /\.(?:tsx|jsx|ts|js|mjs)$/ }, async ({ path }) => {
        const file = inSite(path);
        if (file === undefined || /(?:^|\/)node_modules\//.test(file)) return undefined;
        if (leaveOut && held.has(file))
          return { contents: `throw module.exports = new Error("held");`, loader: "js" };
        const loader = LOADERS[extname(path) as keyof typeof LOADERS];
        const contents = await readFile(path, "utf8");
        if (usesMacros(contents, loader)) throw new Error("macros are not supported in site code");
        return { contents, loader };
      });
    },
  };
}
