import { createStore, useSelector } from "../store.ts";

export type Theme = "dark" | "light";
export type StageView = "single" | "all";

/** What can be open over the Studio from the shell: one at a time. */
export type ShellDialog =
  | { kind: "page-settings"; pageId: string }
  | { kind: "page-delete"; pageId: string }
  | { kind: "shortcuts" }
  | { kind: "preview" };

export interface ShellState {
  theme: Theme;
  /** One frame at the active breakpoint, or every breakpoint's frame side by side. */
  stageView: StageView;
  /** Width the frame was dragged or typed to; null: the active breakpoint's own width. */
  frameWidth: number | null;
  /** The hand tool: a drag on the stage pans instead of selecting. */
  hand: boolean;
  /** Space is held: the hand tool for as long as it is. */
  spaceHeld: boolean;
  dialog: ShellDialog | null;
}

const THEME_KEY = "cms.studio.theme";
const VIEW_KEY = "cms.studio.stageView";

function saved<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A preference that cannot be saved still holds for this session.
  }
}

export const shell = createStore<ShellState>({
  theme: saved(THEME_KEY, ["dark", "light"], "dark"),
  stageView: saved(VIEW_KEY, ["single", "all"], "single"),
  frameWidth: null,
  hand: false,
  spaceHeld: false,
  dialog: null,
});

const subscribe = (listener: () => void) => shell.subscribe(listener);

export function useShell<R>(selector: (state: ShellState) => R): R {
  return useSelector(subscribe, shell.get, selector);
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.studioTheme = theme;
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute("content", theme === "light" ? "light" : "dark");
}

applyTheme(shell.get().theme);

export function setTheme(theme: Theme): void {
  shell.set({ theme });
  applyTheme(theme);
  save(THEME_KEY, theme);
}

export function toggleTheme(): void {
  setTheme(shell.get().theme === "dark" ? "light" : "dark");
}

export function setStageView(stageView: StageView): void {
  shell.set({ stageView, frameWidth: null });
  save(VIEW_KEY, stageView);
}

export function openDialog(dialog: ShellDialog): void {
  shell.set({ dialog });
}

export function closeDialog(): void {
  shell.set({ dialog: null });
}
