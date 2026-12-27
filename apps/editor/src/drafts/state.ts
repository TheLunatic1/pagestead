import { api, engineSite, errorText, hasEngine } from "../engine.ts";
import { notify } from "../session.ts";
import { createStore, useSelector } from "../store.ts";

export interface Draft {
  id: string;
  name: string;
  by: string;
  createdAt: string;
  review: { at: string; note: string } | null;
  /** Address of the draft as visitors would see it, without a slash at the end. */
  preview: string;
}

export interface DraftChanges {
  pages: { path: string; title: string; state: "added" | "changed" | "removed" }[];
  uncompared: number;
  shared: string[];
  files: string[];
  conflicts: string[];
}

interface DraftsState {
  /** The Engine has answered; without one, or without drafts, there is nothing to show. */
  available: boolean;
  drafts: readonly Draft[];
  open: boolean;
  /** The draft that is looked at. */
  shown: string | null;
}

const store = createStore<DraftsState>({ available: false, drafts: [], open: false, shown: null });

export const useDrafts = <R>(selector: (state: DraftsState) => R): R =>
  useSelector(store.subscribe, store.get, selector);

/** The draft this Studio is working in, or undefined on the site itself. */
export const useCurrentDraft = () =>
  useDrafts((state) => state.drafts.find((draft) => draft.id === engineSite()));

export async function refreshDrafts(): Promise<void> {
  if (!hasEngine()) return;
  try {
    const { drafts } = await api<{ drafts: Draft[] }>("GET", "drafts");
    store.set({ available: true, drafts });
  } catch {
    // An Engine without drafts, or one that is away for a moment: the button waits.
  }
}

export function openDrafts(shown?: string): void {
  store.set({ open: true, shown: shown ?? store.get().shown });
  void refreshDrafts();
}
export const closeDrafts = () => store.set({ open: false });
export const showDraft = (id: string | null) => store.set({ shown: id });

/** Open the Studio on a draft, or on the site again. */
export function workOn(id: string | null): void {
  const url = new URL(window.location.href);
  if (id === null) url.searchParams.delete("site");
  else url.searchParams.set("site", id);
  window.location.assign(url);
}

/** Do something and say when it does not work. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    notify(errorText(error), "error");
    return undefined;
  }
}
