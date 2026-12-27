import { pageLang } from "@pagestead/renderer";
import type { Document } from "@pagestead/schema";

/**
 * Give the canvas document the language of the page it shows, exactly the published
 * `<html lang>`: quotation marks, hyphenation and `:lang()` all follow it.
 */
export function syncLang(
  doc: Document | undefined,
  pageId: string,
  html: HTMLElement = document.documentElement,
): void {
  const lang = pageLang(doc?.pages[pageId], doc);
  if (html.lang !== lang) html.lang = lang;
}
