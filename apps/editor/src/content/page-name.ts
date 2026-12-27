import { collectionOf } from "@pagestead/doc";
import type { Document, Page } from "@pagestead/schema";
import { t } from "../i18n.ts";

/**
 * What the Studio calls a page. The title of a page made for entries is a pattern
 * ("{entry.title}"), which names nothing: it is called after what it shows.
 */
export function pageName(doc: Document, page: Page): string {
  const collection = collectionOf(doc, page.collectionId);
  if (collection)
    return t("content.page.name", { name: collection.singular ?? t("content.entry") });
  return page.title || t("pages.untitled");
}
