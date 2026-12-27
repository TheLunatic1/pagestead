import type { Page } from "@pagestead/schema";

/**
 * The page list as a tree by path. `/blog/first-post` sits under `/blog`, whether or not a
 * page exists at `/blog`; an entry without a page is a folder that only groups. Siblings
 * keep the order of the page list, a folder standing where its first page does.
 */
export interface PageEntry {
  /** The path this entry stands for: a page's path, or the prefix its children share. */
  path: string;
  /** The last part of the path, for a folder's label. */
  segment: string;
  page?: Page;
  children: PageEntry[];
}

export interface PageRow {
  entry: PageEntry;
  depth: number;
  /** Path of the parent entry; "" at the top. */
  parent: string;
}

export function pagesTree(ordered: readonly Page[]): PageEntry[] {
  const top: PageEntry[] = [];
  const byPath = new Map<string, PageEntry>();
  const entryFor = (segments: string[]): PageEntry => {
    const path = `/${segments.join("/")}`;
    const known = byPath.get(path);
    if (known) return known;
    const entry: PageEntry = { path, segment: segments[segments.length - 1] ?? "", children: [] };
    byPath.set(path, entry);
    if (segments.length <= 1) top.push(entry);
    else entryFor(segments.slice(0, -1)).children.push(entry);
    return entry;
  };
  for (const page of ordered) {
    // The home page is one of the top entries, not the parent of all the others.
    const segments = page.path === "/" ? [] : page.path.slice(1).split("/");
    entryFor(segments).page = page;
  }
  return top;
}

export function pageRows(tree: readonly PageEntry[], collapsed?: ReadonlySet<string>): PageRow[] {
  const rows: PageRow[] = [];
  const walk = (entries: readonly PageEntry[], depth: number, parent: string) => {
    for (const entry of entries) {
      rows.push({ entry, depth, parent });
      if (!collapsed?.has(entry.path)) walk(entry.children, depth + 1, entry.path);
    }
  };
  walk(tree, 0, "");
  return rows;
}

/** Ids of the pages in and under these entries, in the order the tree shows them. */
export function pageIds(entries: readonly PageEntry[]): string[] {
  const ids: string[] = [];
  const walk = (list: readonly PageEntry[]) => {
    for (const entry of list) {
      if (entry.page) ids.push(entry.page.id);
      walk(entry.children);
    }
  };
  walk(entries);
  return ids;
}

function siblingsOf(tree: readonly PageEntry[], path: string): PageEntry[] | undefined {
  if (tree.some((entry) => entry.path === path)) return tree as PageEntry[];
  for (const entry of tree) {
    const found = siblingsOf(entry.children, path);
    if (found) return found;
  }
  return undefined;
}

/**
 * The page order after moving the entry at `path` (with everything under it) to `index`
 * among its siblings, counted without the entry itself. Undefined when nothing would move.
 */
export function moveEntry(
  tree: readonly PageEntry[],
  path: string,
  index: number,
): string[] | undefined {
  const siblings = siblingsOf(tree, path);
  if (!siblings) return undefined;
  const from = siblings.findIndex((entry) => entry.path === path);
  const rest = siblings.filter((entry) => entry.path !== path);
  const to = Math.max(0, Math.min(index, rest.length));
  if (to === from) return undefined;
  const moved = [...rest.slice(0, to), siblings[from]!, ...rest.slice(to)];
  const reorder = (entries: readonly PageEntry[]): PageEntry[] =>
    entries === siblings
      ? moved
      : entries.map((entry) => ({ ...entry, children: reorder(entry.children) }));
  return pageIds(reorder(tree));
}

/** Where the entry at `path` stands among its siblings, and how many there are. */
export function entryPosition(
  tree: readonly PageEntry[],
  path: string,
): { index: number; count: number } | undefined {
  const siblings = siblingsOf(tree, path);
  if (!siblings) return undefined;
  return { index: siblings.findIndex((entry) => entry.path === path), count: siblings.length };
}
