import { getRecord, isLeafKind, orderKeys, redirectPath, subtree } from "@pagestead/doc";
import {
  type Change,
  type Document,
  Id,
  Json,
  type JsonValue,
  leafNodeId,
  PAGE_CUSTOM_CSS,
  type Page,
  styleDeclId,
} from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";
import { movedChange } from "./web.ts";

/**
 * Key of `Page.meta` that holds a page's place in the page list, as an order key. Pages
 * without one come after those that have one, by path, so a site nobody ever reordered
 * needs no key at all.
 */
export const PAGE_ORDER = "cms:order";

export const HOME_PATH = "/";
const PATH_MAX_LENGTH = 200;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function orderKey(page: Page): string | undefined {
  const key = page.meta[PAGE_ORDER];
  return typeof key === "string" && key !== "" ? key : undefined;
}

/** The pages in the order people arranged them: by order key, then the rest by path. */
export function pageOrder(doc: Pick<Document, "pages">): Page[] {
  return Object.values(doc.pages).sort((a, b) => {
    const ka = orderKey(a);
    const kb = orderKey(b);
    if (ka !== undefined && kb !== undefined) return compare(ka, kb) || compare(a.path, b.path);
    if (ka !== undefined) return -1;
    if (kb !== undefined) return 1;
    return compare(a.path, b.path);
  });
}

/**
 * Why `path` cannot be the address of a page, or undefined when it can. Stricter than the
 * schema on purpose: these are the paths the site runtime can serve and a folder can hold.
 */
export function pathProblem(path: string): string | undefined {
  if (!path.startsWith("/")) return "a path starts with /";
  if (path.length > PATH_MAX_LENGTH) return `a path is at most ${PATH_MAX_LENGTH} characters`;
  if (path === HOME_PATH) return undefined;
  if (path.endsWith("/")) return "a path does not end with /";
  if (path.startsWith("/_")) return "paths starting with /_ are reserved";
  const segments = path.slice(1).split("/");
  for (const segment of segments) {
    if (segment === "") return "a path has no empty part (//)";
    if (segment === "." || segment === "..") return `"${segment}" is not a path part`;
  }
  for (const char of path) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return "a path has no spaces or control characters";
    if (char === "?" || char === "#" || char === "\\" || char === "%")
      return `a path cannot contain ${char}`;
  }
  return undefined;
}

/** Reject unless `path` is usable and free. Case is ignored: page files live on disks that do. */
function requireFreePath(doc: Document, path: string, exceptId?: string): void {
  const problem = pathProblem(path);
  if (problem) reject(problem);
  const lower = path.toLowerCase();
  for (const page of Object.values(doc.pages))
    if (page.id !== exceptId && page.path.toLowerCase() === lower)
      reject(`a page already exists at ${page.path}`);
}

function requirePage(doc: Document, id: string): Page {
  return getRecord(doc.pages, id) ?? reject(`page ${id} does not exist`);
}

/**
 * Changes that give every page an order key so they read in the order of `ids`. Pages
 * whose key is already right are left alone; `skip` is one being created by the caller.
 */
function rekey(doc: Document, ids: readonly string[], skip?: string): Change[] {
  const keys = orderKeys(ids.length);
  const changes: Change[] = [];
  ids.forEach((id, index) => {
    const page = getRecord(doc.pages, id);
    if (id === skip || !page || orderKey(page) === keys[index]) return;
    changes.push({
      op: "patch",
      table: "pages",
      id,
      set: { [`meta.${PAGE_ORDER}`]: keys[index]! },
      unset: [],
    });
  });
  return changes;
}

export const pageUpdate = defineCommand({
  name: "page.update",
  description:
    'Change a page: its path, its title, or its settings (meta). Meta keys: "description", "lang", "og:image" (social image), "canonical", "robots" ("noindex" hides it from search engines), "cms:head" (markup added to <head>), "cms:css" (the page\'s own CSS). A null value removes a key. With `redirect`, visitors of the old path are sent to the new one.',
  input: z.object({
    id: Id,
    path: z.string().optional(),
    title: z.string().optional(),
    /** Meta entries to set; null removes one. */
    meta: z.record(z.string().min(1), Json).default({}),
    /** When the path changes: keep links to the old one working. */
    redirect: z.boolean().default(false),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const page = requirePage(ctx.doc, input.id);
    const set: Record<string, JsonValue> = {};
    const changes: Change[] = [];
    if (input.path !== undefined && input.path !== page.path) {
      requireFreePath(ctx.doc, input.path, page.id);
      set.path = input.path;
      const from = redirectPath(page.path);
      const to = redirectPath(input.path);
      // Between a page and a page per entry there is no one address to send anybody to.
      if (input.redirect && from && to && from.endsWith("*") === to.endsWith("*"))
        changes.push(movedChange(ctx.doc, from, to));
    }
    if (input.title !== undefined && input.title !== page.title) set.title = input.title;
    // The whole map is written: a meta key may contain a dot, which a patch path cannot.
    const meta: Record<string, JsonValue> = { ...page.meta };
    let metaChanged = false;
    for (const [key, value] of Object.entries(input.meta)) {
      if (value === null) {
        if (!Object.hasOwn(meta, key)) continue;
        delete meta[key];
      } else {
        if (JSON.stringify(getRecord(meta, key)) === JSON.stringify(value)) continue;
        Object.defineProperty(meta, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      metaChanged = true;
    }
    if (metaChanged) set.meta = meta;
    if (Object.keys(set).length === 0) reject("nothing to change");
    changes.push({ op: "patch", table: "pages", id: page.id, set, unset: [] });
    return { changes };
  },
});

export const pageRemove = defineCommand({
  name: "page.remove",
  description: "Delete a page with everything on it. A site keeps at least one page.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const page = requirePage(ctx.doc, input.id);
    if (Object.keys(ctx.doc.pages).length <= 1) reject("the last page of a site cannot be removed");
    const removed = new Set<string>();
    for (const node of Object.values(ctx.doc.nodes))
      if (node.pageId === page.id) removed.add(node.id);
    const changes: Change[] = [];
    for (const decl of Object.values(ctx.doc.styles))
      if (removed.has(decl.sourceId)) changes.push({ op: "del", table: "styles", id: decl.id });
    // Children before parents, and the page last, so every step leaves a valid tree.
    const ordered = subtree(ctx.doc, page.rootNodeId).map((node) => node.id);
    for (const id of ordered.reverse()) {
      changes.push({ op: "del", table: "nodes", id });
      removed.delete(id);
    }
    for (const id of removed) changes.push({ op: "del", table: "nodes", id });
    changes.push({ op: "del", table: "pages", id: page.id });
    return { changes };
  },
});

function freeCopyPath(doc: Document, path: string): string {
  const taken = new Set(Object.values(doc.pages).map((page) => page.path.toLowerCase()));
  const stem = `${path === HOME_PATH ? "/home" : path}-copy`;
  if (!taken.has(stem.toLowerCase())) return stem;
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}`.toLowerCase())) return `${stem}-${n}`;
}

export const pageDuplicate = defineCommand({
  name: "page.duplicate",
  description:
    "Copy a page with everything on it, its styles and its settings, to a new path. Without a path the copy goes to <path>-copy. Returns the new page.",
  input: z.object({
    id: Id,
    path: z.string().optional(),
    title: z.string().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const source = requirePage(ctx.doc, input.id);
    const path = input.path ?? freeCopyPath(ctx.doc, source.path);
    requireFreePath(ctx.doc, path);
    const pageId = ctx.newId();

    const stylesBySource = new Map<string, string[]>();
    for (const decl of Object.values(ctx.doc.styles)) {
      const list = stylesBySource.get(decl.sourceId);
      if (list) list.push(decl.id);
      else stylesBySource.set(decl.sourceId, [decl.id]);
    }

    const changes: Change[] = [];
    // Parents come before children in `subtree`, so a copy's parent already has its id.
    const copies = new Map<string, string>();
    for (const original of subtree(ctx.doc, source.rootNodeId)) {
      const parentId = original.parentId === null ? null : (copies.get(original.parentId) ?? null);
      const id =
        isLeafKind(original.kind) && parentId !== null
          ? ctx.derivedId(leafNodeId(parentId, original.order))
          : ctx.newId();
      copies.set(original.id, id);
      changes.push({
        op: "put",
        table: "nodes",
        id,
        value: { ...original, id, pageId, parentId } as unknown as Record<string, JsonValue>,
      });
      for (const declId of stylesBySource.get(original.id) ?? []) {
        const decl = ctx.doc.styles[declId]!;
        const copyId = styleDeclId(id, decl.breakpointId, decl.state, decl.property);
        changes.push({
          op: "put",
          table: "styles",
          id: copyId,
          value: { ...decl, id: copyId, sourceId: id },
        });
      }
    }

    const meta: Record<string, JsonValue> = { ...source.meta };
    // The page's own CSS names its nodes by id; the copy's CSS must name the copies.
    const css = meta[PAGE_CUSTOM_CSS];
    if (typeof css === "string")
      meta[PAGE_CUSTOM_CSS] = css.replace(
        /\[data-n=(["']?)([A-Za-z0-9_.-]+)\1\]/g,
        (whole, quote: string, id: string) => {
          const copy = copies.get(id);
          return copy === undefined ? whole : `[data-n=${quote}${copy}${quote}]`;
        },
      );

    // Next to the original when the pages have an order of their own; by path otherwise.
    const ordered = pageOrder(ctx.doc);
    const arranged = ordered.some((page) => orderKey(page) !== undefined);
    delete meta[PAGE_ORDER];
    if (arranged) {
      const ids = ordered.map((page) => page.id);
      ids.splice(ids.indexOf(source.id) + 1, 0, pageId);
      meta[PAGE_ORDER] = orderKeys(ids.length)[ids.indexOf(pageId)]!;
      changes.push(...rekey(ctx.doc, ids, pageId));
    }

    const rootNodeId = copies.get(source.rootNodeId)!;
    const page: Page = {
      id: pageId,
      path,
      title: input.title ?? `${source.title} copy`,
      meta,
      rootNodeId,
    };
    if (source.collectionId !== undefined) page.collectionId = source.collectionId;
    changes.push({
      op: "put",
      table: "pages",
      id: pageId,
      value: page as unknown as Record<string, JsonValue>,
    });
    return { changes, result: { pageId, rootNodeId, path } };
  },
});

export const pageReorder = defineCommand({
  name: "page.reorder",
  description:
    "Move a page to a position in the page list (0 is first). The order is the one the Pages panel and menus show.",
  input: z.object({ id: Id, index: z.number().int().min(0) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requirePage(ctx.doc, input.id);
    const ids = pageOrder(ctx.doc)
      .map((page) => page.id)
      .filter((id) => id !== input.id);
    ids.splice(Math.min(input.index, ids.length), 0, input.id);
    const changes = rekey(ctx.doc, ids);
    if (changes.length === 0) reject("the page is already there");
    return { changes };
  },
});

export const pageArrange = defineCommand({
  name: "page.arrange",
  description:
    "Set the order of the page list: the pages named come first, in the order given; pages left out follow in the order they had.",
  input: z.object({ ids: z.array(Id).min(1) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const named = new Set<string>();
    for (const id of input.ids) {
      requirePage(ctx.doc, id);
      if (named.has(id)) reject(`page ${id} is listed twice`);
      named.add(id);
    }
    const rest = pageOrder(ctx.doc)
      .map((page) => page.id)
      .filter((id) => !named.has(id));
    const changes = rekey(ctx.doc, [...input.ids, ...rest]);
    if (changes.length === 0) reject("the pages are already in this order");
    return { changes };
  },
});

export const pageSetHome = defineCommand({
  name: "page.setHome",
  description:
    "Make a page the home page (path /). The page that was home takes this page's old path, so no address is lost.",
  input: z.object({ id: Id }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const page = requirePage(ctx.doc, input.id);
    if (page.path === HOME_PATH) reject("this page is already the home page");
    if (/[[\]*]/.test(page.path)) reject("a page with [parameters] in its path cannot be home");
    const changes: Change[] = [];
    const home = Object.values(ctx.doc.pages).find((other) => other.path === HOME_PATH);
    if (home)
      changes.push({
        op: "patch",
        table: "pages",
        id: home.id,
        set: { path: page.path },
        unset: [],
      });
    changes.push({ op: "patch", table: "pages", id: page.id, set: { path: HOME_PATH }, unset: [] });
    return { changes };
  },
});

export const pageCommands = [
  pageUpdate,
  pageRemove,
  pageDuplicate,
  pageReorder,
  pageArrange,
  pageSetHome,
];
