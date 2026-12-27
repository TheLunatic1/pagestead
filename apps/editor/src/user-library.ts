import { NodeInput } from "@pagestead/commands";
import { captureNode, isBand, type LibraryItem } from "@pagestead/library";
import { z } from "zod";
import { api, errorText, hasEngine } from "./engine.ts";
import { t } from "./i18n.ts";
import { getDoc, notify, ui } from "./session.ts";
import { createStore, useSelector } from "./store.ts";

/** Something the user saved to their own library. */
const OwnItem = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  category: z.string().min(1).max(60),
  node: NodeInput,
  createdAt: z.union([z.number(), z.string()]).optional(),
});
export type OwnItem = z.infer<typeof OwnItem>;

const Stored = z.object({
  items: z.array(z.unknown()),
  hidden: z.array(z.string()).default([]),
  categories: z.array(z.string()).default([]),
});

export interface LibraryState {
  loaded: boolean;
  items: readonly OwnItem[];
  /** Ids of built-in items this site does not want in its Add panel. */
  hidden: readonly string[];
  /**
   * The person's categories in the order they chose. One that has no item yet exists only
   * here; `orderedCategories` adds the ones items name that this list does not.
   */
  categories: readonly string[];
}

export const library = createStore<LibraryState>({
  loaded: false,
  items: [],
  hidden: [],
  categories: [],
});

const subscribe = (listener: () => void) => library.subscribe(listener);

export function useLibrary<R>(selector: (state: LibraryState) => R): R {
  return useSelector(subscribe, library.get, selector);
}

/** One unreadable item must not take the rest of the library with it. */
function readItems(raw: readonly unknown[]): OwnItem[] {
  const items: OwnItem[] = [];
  for (const entry of raw) {
    const parsed = OwnItem.safeParse(entry);
    if (parsed.success) items.push(parsed.data);
  }
  return items;
}

/**
 * Where the library is kept. With an Engine it is files in the site's `library/` folder,
 * so it travels with the repo. In the in-page demo it is this browser's storage: the
 * same data, the same feature, no backend.
 */
interface Backend {
  load(): Promise<{ items: OwnItem[]; hidden: string[]; categories: string[] }>;
  put(item: OwnItem): Promise<void>;
  remove(id: string): Promise<void>;
  setHidden(hidden: string[]): Promise<void>;
  setCategories(categories: string[]): Promise<void>;
}

const DEMO_KEY = "cms.demo.library.v1";

const demoBackend: Backend = {
  async load() {
    const raw = localStorage.getItem(DEMO_KEY);
    const none = { items: [], hidden: [], categories: [] };
    if (!raw) return none;
    const parsed = Stored.safeParse(JSON.parse(raw));
    if (!parsed.success) return none;
    return {
      items: readItems(parsed.data.items),
      hidden: parsed.data.hidden,
      categories: parsed.data.categories,
    };
  },
  // The store already holds the new state when these run: write all of it.
  async put() {
    writeDemo();
  },
  async remove() {
    writeDemo();
  },
  async setHidden() {
    writeDemo();
  },
  async setCategories() {
    writeDemo();
  },
};

function writeDemo(): void {
  const { items, hidden, categories } = library.get();
  localStorage.setItem(DEMO_KEY, JSON.stringify({ items, hidden, categories }));
}

const engineBackend: Backend = {
  async load() {
    const [body, own] = await Promise.all([
      api<unknown>("GET", "library"),
      api<unknown>("GET", "library/categories"),
    ]);
    const stored = Stored.parse({ ...(body as object), ...(own as object) });
    return {
      items: readItems(stored.items),
      hidden: stored.hidden,
      categories: stored.categories,
    };
  },
  async put(item) {
    await api("PUT", `library/items/${encodeURIComponent(item.id)}`, {
      name: item.name,
      category: item.category,
      node: item.node,
    });
  },
  async remove(id) {
    await api("DELETE", `library/items/${encodeURIComponent(id)}`);
  },
  async setHidden(hidden) {
    await api("PUT", "library/hidden", { hidden });
  },
  async setCategories(categories) {
    await api("PUT", "library/categories", { categories });
  },
};

const backend = (): Backend => (hasEngine() ? engineBackend : demoBackend);

export async function loadLibrary(): Promise<void> {
  try {
    const loaded = await backend().load();
    library.set({ loaded: true, ...loaded });
  } catch (error) {
    library.set({ loaded: true });
    notify(t("library.error.load", { message: errorText(error) }), "error");
  }
}

/** Apply a change at once and store it; if storing fails, take it back and say so. */
async function change(next: Partial<LibraryState>, store: () => Promise<void>): Promise<boolean> {
  const before = library.get();
  library.set(next);
  try {
    await store();
    return true;
  } catch (error) {
    library.set({ items: before.items, hidden: before.hidden, categories: before.categories });
    notify(t("library.error.save", { message: errorText(error) }), "error");
    return false;
  }
}

function newId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const random = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
  return slug ? `${slug}-${random}` : random;
}

/** Save node `nodeId` and everything in it, styles included, as a new library item. */
export async function addToLibrary(
  nodeId: string,
  name: string,
  category: string,
): Promise<boolean> {
  const node = captureNode(getDoc(), nodeId);
  if (!node) return false;
  const item: OwnItem = {
    id: newId(name),
    name: name.trim(),
    category: category.trim(),
    node,
    createdAt: Date.now(),
  };
  const done = await change({ items: [...library.get().items, item] }, () => backend().put(item));
  if (done) notify(t("library.added", { name: item.name }), "success");
  return done;
}

export function updateItem(id: string, name: string, category: string): Promise<boolean> {
  const old = library.get().items.find((item) => item.id === id);
  if (!old) return Promise.resolve(false);
  const item = { ...old, name: name.trim(), category: category.trim() };
  return change(
    { items: library.get().items.map((other) => (other.id === id ? item : other)) },
    () => backend().put(item),
  );
}

export function deleteItem(id: string): Promise<boolean> {
  return change({ items: library.get().items.filter((item) => item.id !== id) }, () =>
    backend().remove(id),
  );
}

export function setHidden(hidden: readonly string[]): Promise<boolean> {
  const unique = [...new Set(hidden)];
  return change({ hidden: unique }, () => backend().setHidden(unique));
}

/** Every category the person has: theirs in their order, then any that only items name. */
export function orderedCategories(state: Pick<LibraryState, "items" | "categories">): string[] {
  return [...new Set([...state.categories, ...state.items.map((item) => item.category)])];
}

export function setCategories(categories: readonly string[]): Promise<boolean> {
  const unique = [...new Set(categories.map((name) => name.trim()).filter(Boolean))];
  return change({ categories: unique }, () => backend().setCategories(unique));
}

export function createCategory(name: string): Promise<boolean> {
  return setCategories([...orderedCategories(library.get()), name]);
}

/** Move a category one place up (-1) or down (1) in the person's order. */
export function moveCategory(name: string, delta: -1 | 1): Promise<boolean> {
  const order = orderedCategories(library.get());
  const from = order.indexOf(name);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= order.length) return Promise.resolve(false);
  order.splice(to, 0, ...order.splice(from, 1));
  return setCategories(order);
}

/**
 * Rename a category: its place in the order and every item in it. Renaming to a name
 * that exists merges the two. Items are saved one by one; if one fails, the ones before
 * it have moved and the rest have not, and the person is told.
 */
export async function renameCategory(from: string, to: string): Promise<boolean> {
  const name = to.trim();
  if (name === "" || name === from) return false;
  const state = library.get();
  const order = orderedCategories(state).map((other) => (other === from ? name : other));
  if (!(await setCategories(order))) return false;
  for (const item of state.items.filter((entry) => entry.category === from))
    if (!(await updateItem(item.id, item.name, name))) return false;
  return true;
}

/** Remove a category that has no items. One with items is renamed or emptied first. */
export function removeCategory(name: string): Promise<boolean> {
  const state = library.get();
  if (state.items.some((item) => item.category === name)) return Promise.resolve(false);
  return setCategories(orderedCategories(state).filter((other) => other !== name));
}

const OWN_PREFIX = "mine-";

export const isOwnItemId = (id: string): boolean => id.startsWith(OWN_PREFIX);
export const ownIdOf = (id: string): string => id.slice(OWN_PREFIX.length);

/** An own item in the shape the Add panel lists, previews, drags and inserts. */
export function asLibraryItem(item: OwnItem): LibraryItem {
  return {
    id: OWN_PREFIX + item.id,
    name: item.name,
    category: "mine",
    group: item.category,
    keywords: [item.category, "mine", "library", item.node.tag ?? ""],
    node: item.node,
    previewWidth: isBand(item.node) ? 1200 : 400,
  };
}

let started = false;

/** Load the library once it is known where it lives: with the Engine, or in the demo. */
export function startLibrary(): void {
  if (started) return;
  started = true;
  let connection = ui.get().connection;
  const check = () => {
    if (connection === "online" || connection === "demo") void loadLibrary();
  };
  check();
  ui.subscribe(() => {
    const next = ui.get().connection;
    if (next === connection) return;
    connection = next;
    check();
  });
}
