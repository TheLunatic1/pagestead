import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isSiteFile, OWNED_DIRS, SITE_DIRS, SITE_FILES } from "@pagestead/source";

/**
 * The site folder with every link in its path followed. The bundler reports files that way,
 * so whatever compares its paths with the folder must start from this one.
 */
export async function realDir(dir: string): Promise<string> {
  const path = resolve(dir);
  return realpath(path).catch(() => path);
}

/** Part of the name of every temporary file `writeAtomic` creates. */
export const TMP_MARK = ".cms-tmp-";

export function toFsPath(dir: string, path: string): string {
  return join(dir, ...path.split("/"));
}

export interface FileStamp {
  mtimeMs: number;
  size: number;
}

export async function stampOf(file: string): Promise<FileStamp | undefined> {
  try {
    const info = await stat(file);
    return info.isFile() ? { mtimeMs: info.mtimeMs, size: info.size } : undefined;
  } catch {
    return undefined;
  }
}

export function sameStamp(a: FileStamp | undefined, b: FileStamp | undefined): boolean {
  if (!a || !b) return a === b;
  return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

/** Site-relative POSIX paths of every owned file on disk, sorted. */
export async function listOwned(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of SITE_FILES) if (await stampOf(toFsPath(dir, path))) found.push(path);
  for (const area of OWNED_DIRS) {
    try {
      const entries = await readdir(toFsPath(dir, area), {
        recursive: true,
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const path = relative(dir, join(entry.parentPath, entry.name)).replaceAll(sep, "/");
        if (isSiteFile(path)) found.push(path);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return found.sort();
}

/** Text of every owned file. A file that vanishes while being read is left out. */
export async function readOwned(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const path of await listOwned(dir)) {
    try {
      files[path] = await readFile(toFsPath(dir, path), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return files;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let counter = 0;

/**
 * Replace a file in one step: readers see the old text or the new text, never half of
 * each. On Windows the rename fails while an editor or a virus scanner holds the target
 * open, so it is retried briefly before giving up. `mode` is who may read the file, where the
 * system knows such a thing.
 */
export async function writeAtomic(
  file: string,
  content: string | Uint8Array,
  mode?: number,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}${TMP_MARK}${process.pid}-${counter++}`;
  await writeFile(tmp, content, { encoding: "utf8", ...(mode === undefined ? {} : { mode }) });
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
        await unlink(tmp).catch(() => {});
        throw error;
      }
      await sleep(15 * (attempt + 1));
    }
  }
}

/** Delete an owned file, then any folder under `pages/` that it leaves empty. */
export async function removeOwned(dir: string, path: string): Promise<void> {
  await rm(toFsPath(dir, path), { force: true });
  const parts = path.split("/");
  for (let depth = parts.length - 1; depth > 1; depth--) {
    const folder = toFsPath(dir, parts.slice(0, depth).join("/"));
    try {
      if ((await readdir(folder)).length > 0) return;
      await rmdir(folder);
    } catch {
      return;
    }
  }
}

/** Temporary files left behind by a run that was killed mid-write. */
export async function removeStaleTemps(dir: string): Promise<void> {
  for (const area of SITE_DIRS) {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(join(dir, area), { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries)
      if (entry.isFile() && entry.name.includes(TMP_MARK))
        await unlink(join(entry.parentPath, entry.name)).catch(() => {});
  }
}

// Device names Windows resolves anywhere, with or without an extension.
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * The file a URL path names inside `root`, or undefined when the path could leave it or
 * means something special to the file system. `urlPath` is still percent-encoded.
 */
export function safeJoin(root: string, urlPath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return undefined;
  const segments = decoded.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) return undefined;
  for (const segment of segments) {
    // Dot files are never served; "." and ".." fall under the same rule.
    if (segment.startsWith(".")) return undefined;
    // A colon names a drive or an alternate data stream; Windows trims trailing dots and spaces.
    if (segment.includes(":") || /[. ]$/.test(segment) || DEVICE.test(segment)) return undefined;
  }
  const base = resolve(root);
  const file = resolve(base, ...segments);
  return file.startsWith(base + sep) ? file : undefined;
}
