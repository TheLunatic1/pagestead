import type { FontInput } from "@pagestead/commands";
import { ApiError, api, engineSite } from "../engine.ts";
import { t } from "../i18n.ts";
import { bridge, ui } from "../session.ts";
import { createStore, useSelector } from "../store.ts";

/**
 * What the Theme panel keeps that is not in the document: which token mode the canvas is
 * previewing. It is a way of looking, like the zoom, so it is neither saved nor undone.
 */
interface ThemeUi {
  /** null: as the page itself says, following this computer's light or dark setting. */
  previewMode: string | null;
}

const theme = createStore<ThemeUi>({ previewMode: null });

export function useThemeUi<R>(selector: (state: ThemeUi) => R): R {
  return useSelector(theme.subscribe, theme.get, selector);
}

export function setPreviewMode(mode: string | null): void {
  theme.set({ previewMode: mode });
  bridge.post({ type: "themeMode", mode });
}

let following = false;

/** Keep the canvas in the previewed mode across reloads of its frame. Safe to call twice. */
export function followCanvas(): void {
  if (following) return;
  following = true;
  let ready = ui.get().canvasReady;
  ui.subscribe(() => {
    const now = ui.get().canvasReady;
    if (now && !ready && theme.get().previewMode !== null)
      bridge.post({ type: "themeMode", mode: theme.get().previewMode });
    ready = now;
  });
}

export interface CatalogEntry {
  id: string;
  family: string;
  category: "sans-serif" | "serif" | "monospace" | "display" | "handwriting";
  variable: boolean;
  weights: number[];
  italics: boolean;
  license: string;
}

export interface FontList {
  catalog: CatalogEntry[];
  installed: { file: string; size: number }[];
}

export function listFonts(): Promise<FontList> {
  return api<FontList>("GET", "fonts");
}

export async function installFont(id: string): Promise<FontInput> {
  return (await api<{ font: FontInput }>("POST", "fonts/install", { id })).font;
}

/** Send a font file to the Engine, which checks it and stores it in `public/fonts`. */
export async function uploadFont(file: File): Promise<FontInput> {
  const site = engineSite();
  if (site === null) throw new ApiError("no_engine", t("error.noEngine"));
  let response: Response;
  try {
    response = await fetch(
      `/_api/fonts/upload?name=${encodeURIComponent(file.name)}&site=${encodeURIComponent(site)}`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      },
    );
  } catch {
    throw new ApiError("offline", t("error.offline"));
  }
  const data = (await response.json().catch(() => undefined)) as
    | { font?: FontInput; error?: { code?: string; message?: string } }
    | undefined;
  if (!response.ok || !data?.font)
    throw new ApiError(
      data?.error?.code ?? `http_${response.status}`,
      data?.error?.message ?? t("error.http", { status: response.status }),
      response.status,
    );
  return data.font;
}
