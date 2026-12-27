import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { NodeInput } from "@pagestead/commands";
import type { JsonValue } from "@pagestead/schema";
import { z } from "zod";
import { writeAtomic } from "./files.ts";

/**
 * The site's own library: building blocks a person saved to reuse (a section, a button,
 * a card), next to the built-in ones the Studio ships with.
 *
 * Where they live. One JSON file per item under `library/<id>.json` in the site repo, so
 * the library is versioned with the site, travels with a clone, and two people who each
 * save an item never touch the same file. An item is not part of the document: it is a
 * template that becomes nodes only when someone inserts it (through `node.insert`, like
 * anything else), so saving one changes no page and needs no command.
 *
 * Which built-in items are hidden is different: that is a setting of the site, so it is
 * kept in the site record (`settings.libraryHidden`, written to `cms.config.json`)
 * through the `site.update` command. It therefore syncs to every open Studio, is in the
 * change log, and can be undone, none of which a second file would give.
 *
 * The file watcher does not look at `library/`: nothing in the document depends on these
 * files, and they are read from disk on every request, so an item added by hand or by
 * `git pull` is simply there the next time the library is listed.
 */
export const LIBRARY_DIR = "library";
/** The settings key that lists the built-in items a site does not want to see. */
export const HIDDEN_SETTING = "libraryHidden";

/**
 * The settings key that holds the person's own categories, in the order they want them.
 * A category with no item in it exists only here; one that items name but this list does
 * not is shown after the listed ones.
 */
export const CATEGORIES_SETTING = "libraryCategories";
export const MAX_CATEGORIES = 100;

const FILE_SUFFIX = ".json";
const FORMAT = 1;
/** One saved block. Far above any real section; stops a file nobody can open or diff. */
export const MAX_ITEM_BYTES = 256 * 1024;
export const MAX_ITEMS = 500;
export const MAX_HIDDEN = 1000;

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// Names Windows resolves to a device whatever the folder or extension.
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** True for an id that is safe as a file name on every platform. It can hold no separator or dot. */
export function isLibraryId(id: string): boolean {
  return ID.test(id) && !DEVICE.test(id);
}

export const LibraryItemInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  node: NodeInput,
});
export type LibraryItemInput = z.infer<typeof LibraryItemInput>;

export interface LibraryItem extends LibraryItemInput {
  id: string;
  /** Milliseconds since the epoch; kept when an item is saved again. */
  createdAt: number;
}

export const HiddenInput = z.strictObject({
  hidden: z.array(z.string().min(1).max(120)).max(MAX_HIDDEN),
});

export const CategoriesInput = z.strictObject({
  categories: z.array(LibraryItemInput.shape.category).max(MAX_CATEGORIES),
});

const StoredItem = z.object({
  version: z.literal(FORMAT),
  name: LibraryItemInput.shape.name,
  category: LibraryItemInput.shape.category,
  createdAt: z.number().int().nonnegative(),
  node: NodeInput,
});

export class LibraryError extends Error {
  constructor(
    readonly code: "invalid_id" | "too_large" | "too_many" | "name_taken",
    message: string,
  ) {
    super(message);
  }
}

export interface UnreadableItem {
  /** Site-relative POSIX path. */
  file: string;
  message: string;
}

function sortKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key] as JsonValue);
  return out;
}

const NODE_KEYS = [
  "kind",
  "tag",
  "text",
  "props",
  "bindings",
  "classes",
  "styles",
  "styleRules",
] as const;

/**
 * A node in the one form it is written in: fields in a fixed order, the keys of every
 * map sorted, children last. The same item therefore always gives the same bytes,
 * whichever client sent it and in whatever key order, and a change to one property shows
 * as one changed line in a diff.
 */
function stableNode(node: NodeInput): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const key of NODE_KEYS) {
    const value = node[key];
    if (value === undefined) continue;
    // Order is meaning in these two: the cascade, and which rule is applied last.
    if (key === "classes") out[key] = [...(value as string[])];
    else if (key === "styleRules")
      out[key] = (value as NonNullable<NodeInput["styleRules"]>).map((rule) => ({
        ...(rule.breakpointId === undefined ? {} : { breakpointId: rule.breakpointId }),
        ...(rule.state === undefined ? {} : { state: rule.state }),
        declarations: sortKeys(rule.declarations),
      }));
    else out[key] = sortKeys(value as JsonValue);
  }
  if (node.children) out.children = node.children.map(stableNode);
  return out;
}

export function serializeItem(item: LibraryItem): string {
  return `${JSON.stringify(
    {
      version: FORMAT,
      name: item.name,
      category: item.category,
      createdAt: item.createdAt,
      node: stableNode(item.node),
    },
    null,
    2,
  )}\n`;
}

/** The hidden list as it is stored: strings only, no duplicates, sorted. */
export function hiddenOf(settings: Readonly<Record<string, JsonValue>>): string[] {
  const value = settings[HIDDEN_SETTING];
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === "string"))].sort();
}

/** The category list as it is stored: trimmed names, no blanks, no duplicates, order kept. */
export function categoriesOf(settings: Readonly<Record<string, JsonValue>>): string[] {
  const value = settings[CATEGORIES_SETTING];
  if (!Array.isArray(value)) return [];
  const names = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  return [...new Set(names)];
}

/** The saved items of one site folder. Holds no state: the files are the library. */
export class LibraryStore {
  private readonly root: string;

  constructor(dir: string) {
    this.root = join(dir, LIBRARY_DIR);
  }

  /**
   * The file of an item. The id has already been reduced to letters, digits, `_` and `-`,
   * so the result cannot name anything outside `library/`.
   */
  private fileOf(id: string): string {
    if (!isLibraryId(id))
      throw new LibraryError(
        "invalid_id",
        "a library item id is 1 to 64 letters, digits, - or _, starting with a letter or digit",
      );
    return join(this.root, `${id}${FILE_SUFFIX}`);
  }

  private async ids(): Promise<string[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return names
      .filter((name) => name.endsWith(FILE_SUFFIX))
      .map((name) => name.slice(0, -FILE_SUFFIX.length))
      .filter(isLibraryId)
      .sort();
  }

  private async read(id: string): Promise<LibraryItem | { problem: string } | undefined> {
    let text: string;
    try {
      text = await readFile(this.fileOf(id), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      return { problem: error instanceof Error ? error.message : String(error) };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { problem: "this file is not valid JSON" };
    }
    const parsed = StoredItem.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return {
        problem: `this is not a library item (${issue?.path.join(".") || "file"}: ${issue?.message ?? "invalid"})`,
      };
    }
    const { name, category, createdAt, node } = parsed.data;
    return { id, name, category, node, createdAt };
  }

  /** Every item that can be read, oldest first, and the files that cannot. */
  async list(): Promise<{ items: LibraryItem[]; unreadable: UnreadableItem[] }> {
    const items: LibraryItem[] = [];
    const unreadable: UnreadableItem[] = [];
    for (const id of await this.ids()) {
      const item = await this.read(id);
      if (item === undefined) continue;
      if ("problem" in item)
        unreadable.push({ file: `${LIBRARY_DIR}/${id}${FILE_SUFFIX}`, message: item.problem });
      else items.push(item);
    }
    items.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    return { items, unreadable };
  }

  /** Create or replace an item. `now` is used only when the item is new. */
  async put(id: string, input: LibraryItemInput, now = Date.now()): Promise<LibraryItem> {
    const file = this.fileOf(id);
    const existing = await this.ids();
    // On Windows and macOS `Hero.json` and `hero.json` are one file; refusing the second
    // spelling keeps a site that was made there working on Linux, and the other way round.
    const twin = existing.find((other) => other !== id && other.toLowerCase() === id.toLowerCase());
    if (twin !== undefined)
      throw new LibraryError(
        "name_taken",
        `the id "${id}" differs from the existing item "${twin}" only by upper and lower case`,
      );
    if (!existing.includes(id) && existing.length >= MAX_ITEMS)
      throw new LibraryError("too_many", `a site library holds at most ${MAX_ITEMS} items`);
    const before = await this.read(id);
    const item: LibraryItem = {
      id,
      name: input.name,
      category: input.category,
      node: input.node,
      createdAt: before !== undefined && !("problem" in before) ? before.createdAt : now,
    };
    const text = serializeItem(item);
    if (Buffer.byteLength(text, "utf8") > MAX_ITEM_BYTES)
      throw new LibraryError(
        "too_large",
        `a library item may be at most ${MAX_ITEM_BYTES / 1024} KB when saved`,
      );
    await writeAtomic(file, text);
    return item;
  }

  /** Returns whether there was such an item. */
  async remove(id: string): Promise<boolean> {
    const file = this.fileOf(id);
    if (!(await this.ids()).includes(id)) return false;
    await rm(file, { force: true });
    return true;
  }
}
