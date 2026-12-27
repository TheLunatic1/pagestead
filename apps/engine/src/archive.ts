import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clone, GitError, isSecretPath } from "@pagestead/git";
import { unzipSync, zipSync } from "fflate";
import { safeJoin, toFsPath } from "./files.ts";
import { assertOutside } from "./webhooks.ts";

/** Files that arrive or leave together: a pack, a template, a whole site. By POSIX path. */
export type FileSet = Map<string, Uint8Array>;

export class ArchiveError extends Error {}

export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_UNPACKED = 300 * 1024 * 1024;
const MAX_FILES = 10_000;

/** What a site is made of. Nothing else of a stranger's folder is taken, nor of ours given away. */
const SITE_PARTS = new Set(
  "pages components collections content styles library languages public code".split(" "),
);
const SITE_FILES = new Set(["cms.config.json", "cms.packs.json", "README.md", "LICENSE"]);

/** A path that can be a file on every system, inside the folder, and is no secret. */
function isPlain(path: string): boolean {
  if (path === "" || path.startsWith("/") || isSecretPath(path)) return false;
  return safeJoin(tmpdir(), path.split("/").map(encodeURIComponent).join("/")) !== undefined;
}

export const isSitePart = (path: string) =>
  isPlain(path) &&
  (path.includes("/") ? SITE_PARTS.has(path.split("/")[0]!) : SITE_FILES.has(path)) &&
  !path.split("/").includes("node_modules");

/** The files lie in a folder of their own when a repo or a folder was zipped as one. */
function withoutTop(files: FileSet, marks: readonly string[]): FileSet {
  const top = [...files.keys()]
    .filter((path) => marks.includes(path.split("/").pop()!))
    .sort((a, b) => a.split("/").length - b.split("/").length)[0];
  const at = top?.lastIndexOf("/") ?? -1;
  if (!top || at < 0) return files;
  const folder = top.slice(0, at + 1);
  return new Map(
    [...files]
      .filter(([path]) => path.startsWith(folder))
      .map(([path, bytes]) => [path.slice(folder.length), bytes]),
  );
}

/** Unpack a zip into memory. `marks` are file names that say where its real top is. */
export function readZip(bytes: Uint8Array, marks: readonly string[]): FileSet {
  let size = 0;
  let count = 0;
  let found: Record<string, Uint8Array>;
  try {
    found = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith("/")) return false;
        size += file.originalSize;
        if (++count > MAX_FILES || size > MAX_UNPACKED)
          throw new ArchiveError("There is too much in this file.");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("This is not a zip file.");
  }
  return withoutTop(
    new Map(Object.entries(found).map(([path, data]) => [path.replaceAll("\\", "/"), data])),
    marks,
  );
}

export function writeZip(files: FileSet): Uint8Array {
  // The same files give the same zip, whenever it is made.
  return zipSync(Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1))), {
    mtime: new Date("2020-01-01T00:00:00"),
  });
}

/** Every file of a folder that `take` wants. Links are not followed. */
export async function readFolder(dir: string, take: (path: string) => boolean): Promise<FileSet> {
  const files: FileSet = new Map();
  let size = 0;
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(folder ? toFsPath(dir, folder) : dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") await walk(path);
      } else if (entry.isFile() && take(path)) {
        const file = toFsPath(dir, path);
        size += (await stat(file)).size;
        if (files.size >= MAX_FILES || size > MAX_UNPACKED)
          throw new ArchiveError("There are too many files, or they are too large.");
        files.set(path, await readFile(file));
      }
    }
  };
  await walk("");
  return files;
}

/** The files of a public Git repository as they are now, without its history. */
export async function readRepo(
  address: string,
  marks: readonly string[],
  allowPrivate = process.env.CMS_ALLOW_PRIVATE_HOOKS === "1",
): Promise<FileSet> {
  const [, url = "", branch] = /^([^#]*)(?:#(.+))?$/.exec(address.trim()) ?? [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ArchiveError("Give the web address of the repository: https://…");
  }
  if (parsed.protocol !== "https:" && !allowPrivate)
    throw new ArchiveError("Give the web address of the repository: https://…");
  if (parsed.username || parsed.password)
    throw new ArchiveError("An address with a password in it is not taken.");
  if (!allowPrivate) await assertOutside(parsed);
  const temp = await mkdtemp(join(tmpdir(), "cms-get-"));
  try {
    await clone(url, join(temp, "repo"), { depth: 1, ...(branch ? { branch } : {}) });
    return withoutTop(await readFolder(join(temp, "repo"), isPlain), marks);
  } catch (error) {
    if (error instanceof GitError)
      throw new ArchiveError(`The repository could not be read: ${error.message}`);
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
