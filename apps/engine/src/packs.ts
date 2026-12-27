import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { FileSet } from "./archive.ts";
import { listFiles, placeOf } from "./code-routes.ts";
import { changeHeld, isComponentFile, usesMacros } from "./components/index.ts";
import { toFsPath, writeAtomic } from "./files.ts";
import { isLibraryId, LibraryItemInput, LibraryStore, serializeItem } from "./library.ts";
import { storeUploadedImage } from "./media.ts";
import { packagesOf } from "./packages.ts";
import type { Site } from "./site.ts";

/**
 * Packs: things to build with that somebody made for others. A pack is a folder, a zip or a Git
 * repo with a `cms-pack.json` and any of these, laid out as in a site:
 *
 *   library/<id>.json          blocks for the Add panel
 *   code/components/<Name>.tsx  code components
 *   code/functions/<name>.ts    server functions
 *   public/uploads/<file>       pictures the blocks show
 *
 * Installing copies the files into the site, so the site needs nobody to stay the same, and
 * `cms.packs.json` remembers which files are whose. Code from a pack is held like the code of an
 * AI (`components/untrusted.ts`): it runs nowhere but on the canvas until a person allows it.
 */
export const PACK_FILE = "cms-pack.json";
const INSTALLED_FILE = "cms.packs.json";

export const PackManifest = z.object({
  format: z.literal(1),
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "small letters, digits and dashes"),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).optional(),
  author: z.string().trim().max(80).optional(),
  version: z.string().trim().min(1).max(20),
  /** npm packages its code imports. */
  packages: z.array(z.string().max(100)).max(20).optional(),
});
export type PackManifest = z.infer<typeof PackManifest>;

const Installed = z.record(
  z.string(),
  PackManifest.omit({ format: true }).extend({
    source: z.string().max(500).optional(),
    /** Path -> hash of what was installed, to tell what somebody changed since. */
    files: z.record(z.string(), z.string()),
  }),
);
export type Installed = z.infer<typeof Installed>;

export class PackError extends Error {}

const hashOf = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export interface Pack {
  manifest: PackManifest;
  source?: string;
  blocks: { id: string; item: LibraryItemInput }[];
  code: { path: string; text: string }[];
  images: { name: string; bytes: Uint8Array }[];
}

export interface PackView extends Omit<PackManifest, "format"> {
  blocks: { name: string; category: string }[];
  code: { path: string; text: string }[];
  images: number;
  /** Files of the site that are in its way. */
  taken: string[];
  /** npm packages the site does not have yet. */
  missing: string[];
  /** The version that is installed now. */
  installed?: string;
}

const isFunctionFile = (path: string) => /^code\/functions\/[a-z0-9][\w-]*\.ts$/i.test(path);

/** Read a pack, and refuse it whole when a part of it is not what it says. */
export function readPack(files: FileSet, source?: string): Pack {
  const file = files.get(PACK_FILE);
  if (!file) throw new PackError(`This is not a pack: it has no ${PACK_FILE}.`);
  let raw: unknown;
  try {
    raw = JSON.parse(textOf(file));
  } catch {
    throw new PackError(`${PACK_FILE} is not valid JSON.`);
  }
  const manifest = PackManifest.safeParse(raw);
  if (!manifest.success) {
    const issue = manifest.error.issues[0];
    throw new PackError(`${PACK_FILE}: ${issue?.path.join(".") || "file"}: ${issue?.message}`);
  }
  const pack: Pack = {
    manifest: manifest.data,
    ...(source ? { source } : {}),
    blocks: [],
    code: [],
    images: [],
  };
  for (const [path, bytes] of files) {
    const block = /^library\/([^/]+)\.json$/.exec(path)?.[1];
    if (block !== undefined) {
      if (!isLibraryId(block)) throw new PackError(`${path}: this name cannot be used.`);
      let item: unknown;
      try {
        item = JSON.parse(textOf(bytes));
      } catch {
        throw new PackError(`${path} is not valid JSON.`);
      }
      const { name, category, node } = (item ?? {}) as Record<string, unknown>;
      const parsed = LibraryItemInput.safeParse({ name, category, node });
      if (!parsed.success) throw new PackError(`${path} is not a library block.`);
      pack.blocks.push({ id: block, item: parsed.data });
    } else if (
      isFunctionFile(path) ||
      (/^code\/components\/[^/]+\.tsx$/.test(path) && isComponentFile(path))
    ) {
      const text = textOf(bytes);
      if (usesMacros(text, path.endsWith(".tsx") ? "tsx" : "ts"))
        throw new PackError(`${path} uses macros, which are not supported.`);
      pack.code.push({ path, text });
    } else if (/^public\/uploads\/[^/]+$/.test(path))
      pack.images.push({ name: path.split("/").pop()!, bytes });
  }
  if (pack.blocks.length + pack.code.length === 0)
    throw new PackError("There is nothing in this pack that a site could use.");
  return pack;
}

export async function installedPacks(dir: string): Promise<Installed> {
  let text: string;
  try {
    text = await readFile(join(dir, INSTALLED_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  try {
    return Installed.parse(JSON.parse(text));
  } catch {
    // Taking it for empty would forget whose files are whose at the next change.
    throw new PackError(`${INSTALLED_FILE} cannot be read. Put it right, or remove it.`);
  }
}

const saveInstalled = (dir: string, installed: Installed) =>
  Object.keys(installed).length === 0
    ? rm(join(dir, INSTALLED_FILE), { force: true })
    : writeAtomic(join(dir, INSTALLED_FILE), `${JSON.stringify(installed, null, 2)}\n`);

const blockFile = (id: string) => `library/${id}.json`;

/** A file of a pack that is unchanged since it was installed. */
async function untouched(dir: string, path: string, hash: string | undefined): Promise<boolean> {
  if (hash === undefined) return false;
  const now = await readFile(toFsPath(dir, path)).catch(() => undefined);
  return now !== undefined && hashOf(now) === hash;
}

async function inTheWay(dir: string, pack: Pack, before: Installed[string] | undefined) {
  const taken: string[] = [];
  const there = new Set((await listFiles(dir)).map(({ path }) => path.toLowerCase()));
  for (const { id } of (await new LibraryStore(dir).list()).items)
    there.add(blockFile(id).toLowerCase());
  for (const path of [
    ...pack.blocks.map(({ id }) => blockFile(id)),
    ...pack.code.map((c) => c.path),
  ])
    if (there.has(path.toLowerCase()) && !(await untouched(dir, path, before?.files[path])))
      taken.push(path);
  return taken;
}

export async function lookAtPack(site: Site, pack: Pack): Promise<PackView> {
  const { format: _, ...manifest } = pack.manifest;
  const before = (await installedPacks(site.dir))[manifest.id];
  const has = new Set((await packagesOf(site.dir)).map(({ name }) => name));
  return {
    ...manifest,
    blocks: pack.blocks.map(({ item }) => ({ name: item.name, category: item.category })),
    code: pack.code,
    images: pack.images.length,
    taken: await inTheWay(site.dir, pack, before),
    missing: (manifest.packages ?? []).filter((name) => !has.has(name)),
    ...(before ? { installed: before.version } : {}),
  };
}

/** `refresh` is told when code came or went. */
type Refresh = () => Promise<void>;

export async function installPack(site: Site, pack: Pack, refresh: Refresh): Promise<void> {
  const { dir } = site;
  const { format: _, ...manifest } = pack.manifest;
  const all = await installedPacks(dir);
  const before = all[manifest.id];
  const taken = await inTheWay(dir, pack, before);
  if (taken.length > 0)
    throw new PackError(`The site has its own ${taken.join(", ")}, which this pack would replace.`);
  // A picture gets another name when the site has a different one with the same.
  const moved = new Map<string, string>();
  for (const { name, bytes } of pack.images)
    moved.set(`/uploads/${name}`, (await storeUploadedImage(dir, name, bytes)).url);
  const files: Record<string, string> = {};
  const at = new Date();
  for (const { id, item } of pack.blocks) {
    let text = serializeItem({ ...item, id, createdAt: at.getTime() });
    for (const [from, to] of moved) if (from !== to) text = text.replaceAll(from, to);
    const stored = await new LibraryStore(dir).put(
      id,
      LibraryItemInput.parse(
        (({ name, category, node }) => ({ name, category, node }))(JSON.parse(text)),
      ),
    );
    files[blockFile(id)] = hashOf(serializeItem(stored));
  }
  if (pack.code.length > 0) {
    // What is the same as before was allowed or held before, and stays so.
    const fresh = [];
    for (const file of pack.code) {
      files[file.path] = hashOf(file.text);
      if (!(await untouched(dir, file.path, files[file.path]))) fresh.push(file);
    }
    // First held, then written: at no moment is it there and not held.
    await changeHeld(
      dir,
      Object.fromEntries(
        fresh.map(({ path }) => [path, { by: manifest.name, at: at.toISOString() }]),
      ),
    );
    for (const { path, text } of fresh) {
      const file = await placeOf(dir, path);
      await mkdir(dirname(file), { recursive: true });
      await writeAtomic(file, text);
    }
  }
  // What the version before had and this one has not.
  for (const [path, hash] of Object.entries(before?.files ?? {}))
    if (!files[path]) await removeFile(dir, path, hash);
  await saveInstalled(dir, {
    ...all,
    [manifest.id]: { ...manifest, ...(pack.source ? { source: pack.source } : {}), files },
  });
  await refresh();
}

async function removeFile(dir: string, path: string, hash: string): Promise<boolean> {
  // The list is a file in the repo, so what it names is checked like any other input.
  const ours =
    /^library\/[A-Za-z0-9][\w-]*\.json$/.test(path) || /^code\/(components|functions)\//.test(path);
  if (!ours || !(await untouched(dir, path, hash))) return false;
  await rm(path.startsWith("code/") ? await placeOf(dir, path) : toFsPath(dir, path));
  if (path.startsWith("code/")) await changeHeld(dir, { [path]: null });
  return true;
}

/** Take a pack out again. What somebody changed since stays, and is returned. */
export async function removePack(site: Site, id: string, refresh: Refresh): Promise<string[]> {
  const all = await installedPacks(site.dir);
  const pack = Object.hasOwn(all, id) ? all[id] : undefined;
  if (!pack) throw new PackError("This pack is not installed.");
  const kept: string[] = [];
  for (const [path, hash] of Object.entries(pack.files)) {
    const there = await readFile(toFsPath(site.dir, path)).catch(() => undefined);
    if (there && !(await removeFile(site.dir, path, hash))) kept.push(path);
  }
  const { [id]: _, ...rest } = all;
  await saveInstalled(site.dir, rest);
  await refresh();
  return kept;
}

export const PackRequest = PackManifest.omit({ format: true, packages: true }).extend({
  blocks: z.array(z.string()).max(500),
  code: z.array(z.string()).max(200),
});

/** The files of a pack made of parts of this site. */
export async function makePack(site: Site, request: z.infer<typeof PackRequest>): Promise<FileSet> {
  const { blocks, code, ...about } = request;
  const files: FileSet = new Map();
  const encoder = new TextEncoder();
  const { items } = await new LibraryStore(site.dir).list();
  const pictures = new Set<string>();
  for (const id of blocks) {
    const item = items.find((each) => each.id === id);
    if (!item) throw new PackError(`There is no block ${id} in the library.`);
    const text = serializeItem(item);
    files.set(blockFile(id), encoder.encode(text));
    for (const [, name] of text.matchAll(/\/uploads\/([\w.-]+)/g)) pictures.add(name!);
  }
  const packages = new Set<string>();
  const has = (await packagesOf(site.dir)).map(({ name }) => name);
  for (const path of code) {
    if (!isFunctionFile(path) && !isComponentFile(path))
      throw new PackError(`${path} cannot be in a pack.`);
    const text = await readFile(await placeOf(site.dir, path), "utf8").catch(() => {
      throw new PackError(`There is no file ${path}.`);
    });
    files.set(path, encoder.encode(text));
    for (const name of has)
      if (text.includes(`"${name}"`) || text.includes(`"${name}/`) || text.includes(`'${name}'`))
        packages.add(name);
  }
  if (files.size === 0) throw new PackError("Choose what goes into the pack.");
  for (const name of pictures) {
    const bytes = await readFile(join(site.dir, "public", "uploads", name)).catch(() => undefined);
    if (bytes) files.set(`public/uploads/${name}`, bytes);
  }
  files.set(
    PACK_FILE,
    encoder.encode(
      `${JSON.stringify(
        { format: 1, ...about, ...(packages.size > 0 ? { packages: [...packages] } : {}) },
        null,
        2,
      )}\n`,
    ),
  );
  // Read as whoever installs it will: a pack that nobody could install is not handed out.
  readPack(files);
  return files;
}
