import { siteLanguages } from "@pagestead/doc";
import type { Document, Page } from "@pagestead/schema";

const LANG = /^[A-Za-z0-9-]+$/;

/**
 * The language of a page's document: `meta.lang` when it is a language tag, else the
 * language the site is written in.
 * The published <html lang> and the canvas document both take it from here, since
 * quotation marks, hyphenation and `:lang()` all follow it, and dates are written in it.
 */
export function pageLang(page: Page | undefined, doc?: Pick<Document, "site">): string {
  const lang = page?.meta.lang;
  if (typeof lang === "string" && LANG.test(lang)) return lang;
  return doc ? siteLanguages(doc).main.code : "en";
}
