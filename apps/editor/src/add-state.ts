import type { Document, JsonValue } from "@pagestead/schema";
import { createStore, useSelector } from "./store.ts";

/**
 * What the Add panel remembers about one person in one browser: what they used last,
 * what they pinned, and which variant each tile was left on. It is theirs, not the
 * site's, so it lives in this browser's storage and never in the document.
 */
export interface AddState {
  /** Item ids, most recently used first. */
  recent: readonly string[];
  /** Item ids the person pinned, oldest first. */
  pinned: readonly string[];
  /** Tile key -> the id of the variant it shows. */
  variants: Readonly<Record<string, string>>;
  /** Add-panel tab -> the category it is filtered to ("" is all). */
  groups: Readonly<Record<string, string>>;
  /** The dialog of the Add panel that is open. */
  dialog: "categories" | "new-site" | null;
}

const KEY = "cms.add.v1";
export const MAX_RECENT = 12;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

const stringMap = (value: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value))
    for (const [key, entry] of Object.entries(value))
      if (typeof entry === "string") out[key] = entry;
  return out;
};

function load(): AddState {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (parsed && typeof parsed === "object") saved = parsed as Record<string, unknown>;
  } catch {
    // Unreadable preferences are no preferences.
  }
  return {
    recent: strings(saved.recent).slice(0, MAX_RECENT),
    pinned: strings(saved.pinned),
    variants: stringMap(saved.variants),
    groups: {},
    dialog: null,
  };
}

export const addState = createStore<AddState>(load());

addState.subscribe(() => {
  const { recent, pinned, variants } = addState.get();
  try {
    localStorage.setItem(KEY, JSON.stringify({ recent, pinned, variants }));
  } catch {
    // Storage may be full or blocked; the panel still works for this visit.
  }
});

const subscribe = (listener: () => void) => addState.subscribe(listener);

export function useAddState<R>(selector: (state: AddState) => R): R {
  return useSelector(subscribe, addState.get, selector);
}

/** `id` at the front of the recents, once. */
export function recentWith(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((other) => other !== id)].slice(0, MAX_RECENT);
}

export function noteUsed(id: string): void {
  addState.set({ recent: recentWith(addState.get().recent, id) });
}

export function togglePinned(id: string): void {
  const { pinned } = addState.get();
  addState.set({
    pinned: pinned.includes(id) ? pinned.filter((other) => other !== id) : [...pinned, id],
  });
}

export function chooseVariant(tile: string, itemId: string): void {
  addState.set({ variants: { ...addState.get().variants, [tile]: itemId } });
}

export function chooseGroup(tab: string, group: string): void {
  addState.set({ groups: { ...addState.get().groups, [tab]: group } });
}

/**
 * The site's theme as custom properties, for drawing a thumbnail in the site's own
 * colors and fonts: its tokens, then whatever its custom token CSS sets on `:root`.
 * Only `--name: value` pairs are taken, so nothing here can style the Studio.
 */
export function themeVariables(doc: Document): Record<string, string> {
  const out: Record<string, string> = {};
  for (const token of Object.values(doc.tokens)) out[`--${token.name}`] = token.value;
  const custom: JsonValue | undefined = doc.site.site?.customCss.tokens;
  if (typeof custom === "string") {
    // The first `:root` block is the light theme; mode overrides come after it.
    const root = /:root\s*\{([^}]*)\}/.exec(custom)?.[1] ?? "";
    for (const match of root.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);/g))
      out[match[1]!] = match[2]!.trim();
  }
  return out;
}
