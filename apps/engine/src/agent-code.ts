import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { CommandError } from "@pagestead/commands";
import { type McpHost, ToolError } from "@pagestead/mcp";
import type { EnginePrincipal } from "./auth.ts";
import { hasPermission } from "./auth.ts";
import { CodeError, listFiles, placeOf } from "./code-routes.ts";
import {
  changeHeld,
  type Held,
  heldFiles,
  isComponentFile,
  usesMacros,
} from "./components/index.ts";
import { writeAtomic } from "./files.ts";
import { type Functions, routeOf } from "./functions/index.ts";
import { packagesOf } from "./packages.ts";
import type { Site } from "./site.ts";

/** One file an agent wrote: what was there before, to put it back. */
export interface CodeWrite {
  path: string;
  was: string | null;
  is: string;
  held: Held | null;
}

const refused = (error: unknown) =>
  error instanceof CodeError ? new ToolError(error.message) : error;

/**
 * The code of the site for an agent. It may write components and functions, no other files:
 * what it writes is held (`heldFiles`) until a person allows it, and those are the files that
 * a person is shown for that.
 */
export function agentCode(
  site: Site,
  by: { name: string; may: boolean },
  { functions, note }: { functions?: Functions | undefined; note?(write: CodeWrite): void } = {},
): NonNullable<McpHost["code"]> {
  return {
    async list() {
      const held = await heldFiles(site.dir);
      const said = [...site.components.problems, ...((await functions?.view())?.problems ?? [])];
      return {
        files: (await listFiles(site.dir)).map(({ path }) => ({
          path,
          waiting: Object.hasOwn(held, path),
        })),
        packages: (await packagesOf(site.dir)).map(({ name }) => name),
        problems: said.map(({ file, line, message }) =>
          [file, line, message].filter((part) => part !== undefined).join(": "),
        ),
      };
    },
    async read(path) {
      try {
        return await readFile(await placeOf(site.dir, path), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
          throw new ToolError(`There is no file ${path}. read_code without a path lists them.`);
        throw refused(error);
      }
    },
    async write(path, text) {
      if (!by.may) throw new CommandError("forbidden", "writing code is not allowed here");
      const component = /^code\/components\/[^/]+\.tsx$/.test(path) && isComponentFile(path);
      const route = component ? undefined : /\.ts$/.test(path) ? routeOf(path) : undefined;
      if (!component && route === undefined)
        throw new ToolError(
          "A file is code/components/Name.tsx or code/functions/name.ts. Put helpers into the file that uses them.",
        );
      if (usesMacros(text, component ? "tsx" : "ts"))
        throw new ToolError("Macros are not supported.");
      const file = await placeOf(site.dir, path).catch((error) => {
        throw refused(error);
      });
      const was = await readFile(file, "utf8").catch(() => null);
      const held = (await heldFiles(site.dir))[path] ?? null;
      // First held, then written: at no moment is it there and not held.
      await changeHeld(site.dir, { [path]: { by: by.name, at: new Date().toISOString() } });
      await mkdir(dirname(file), { recursive: true });
      await writeAtomic(file, text);
      note?.({ path, was, is: text, held });
      await site.components.refresh();
      await functions?.refresh();
      const info = site.components.state.components.find((each) => each.file === path);
      const problems = component
        ? info
          ? info.error
            ? [info.error]
            : []
          : [{ message: "it needs a default export: the component", line: undefined }]
        : ((await functions?.view())?.problems ?? []).filter((each) => each.file === path);
      return {
        problems: problems.map(({ line, message }) =>
          line === undefined ? message : `line ${line}: ${message}`,
        ),
        ...(info ? { tag: info.tag } : {}),
      };
    },
  };
}

/** An agent's right to write code: a person's for the assistant, a key that may design. */
export const mayWriteCode = (principal: EnginePrincipal) =>
  hasPermission(principal, principal.actor.kind === "agent" ? "design.write" : "code.write");

/** Put back what a reply wrote, last first. False when a file was changed since. */
export async function takeBackCode(
  site: Site,
  writes: readonly CodeWrite[],
  apply: () => boolean,
): Promise<boolean> {
  const last = new Map(writes.map((write) => [write.path, write.is]));
  for (const [path, text] of last) {
    const now = await readFile(await placeOf(site.dir, path), "utf8").catch(() => null);
    if (now !== text) return false;
  }
  if (!apply()) return false;
  for (const { path, was, held } of [...writes].reverse()) {
    const file = await placeOf(site.dir, path);
    if (was === null) await rm(file, { force: true });
    else await writeAtomic(file, was);
    await changeHeld(site.dir, { [path]: held });
  }
  if (writes.length > 0) await site.components.refresh();
  return true;
}
