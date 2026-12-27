import { ui } from "../session.ts";
import { createStore, useSelector } from "../store.ts";

export interface ContentState {
  /** The Content screen covers the workspace; the canvas stays alive under it. */
  open: boolean;
  collectionId: string | null;
  entryId: string | null;
}

export const contentUi = createStore<ContentState>({
  open: false,
  collectionId: null,
  entryId: null,
});

const subscribe = (listener: () => void) => contentUi.subscribe(listener);

export function useContentUi<R>(selector: (state: ContentState) => R): R {
  return useSelector(subscribe, contentUi.get, selector);
}

/** Show the content of the site, at a collection or one of its entries when given. */
export function openContent(collectionId?: string, entryId?: string): void {
  const state = contentUi.get();
  contentUi.set({
    open: true,
    collectionId: collectionId ?? state.collectionId,
    entryId: entryId ?? (collectionId === undefined ? state.entryId : null),
  });
  ui.set({ contextMenu: null });
}

export function closeContent(): void {
  contentUi.set({ open: false });
}
