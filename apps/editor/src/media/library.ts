import { createStore } from "../store.ts";

export interface PickedImage {
  url: string;
  /** What the library says it shows, when it says anything. */
  alt?: string | undefined;
}

interface State {
  open: boolean;
  /** Set while an image is being chosen for something; else the library is just open. */
  pick: ((image: PickedImage) => void) | null;
}

export const imageLibrary = createStore<State>({ open: false, pick: null });

/** The images of the site: to look after, or with `pick`, to choose one from. */
export function openImages(pick: State["pick"] = null): void {
  imageLibrary.set({ open: true, pick });
}

export function closeImages(): void {
  imageLibrary.set({ open: false, pick: null });
}
