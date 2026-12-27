// @vitest-environment happy-dom
import { apply } from "@pagestead/doc";
import { renderPageToHtml } from "@pagestead/renderer";
import { type Document, emptyDocument, type Page } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { syncLang } from "./lang.ts";

function site(): Document {
  const page = (id: string, meta: Page["meta"]): Page => ({
    id,
    path: `/${id}`,
    title: id,
    rootNodeId: `${id}-root`,
    meta,
  });
  return apply(emptyDocument(), [
    { op: "put", table: "pages", id: "de", value: page("de", { lang: "de" }) },
    { op: "put", table: "pages", id: "plain", value: page("plain", {}) },
  ]);
}

/** The language the published page declares. */
function published(doc: Document, pageId: string): string | undefined {
  return /<html lang="([^"]*)"/.exec(renderPageToHtml(doc, pageId, { mode: "publish" }))?.[1];
}

describe("the canvas document's language", () => {
  it("is the published page's, and follows the page shown and edits to its meta", () => {
    const html = document.documentElement;
    html.lang = "en";
    let doc = site();

    syncLang(doc, "de", html);
    expect(html.lang).toBe("de");
    expect(html.lang).toBe(published(doc, "de"));

    // Another page opens.
    syncLang(doc, "plain", html);
    expect(html.lang).toBe("en");
    expect(html.lang).toBe(published(doc, "plain"));

    // The language of the page shown is edited.
    doc = apply(doc, [
      { op: "patch", table: "pages", id: "plain", set: { meta: { lang: "pt-BR" } }, unset: [] },
    ]);
    syncLang(doc, "plain", html);
    expect(html.lang).toBe("pt-BR");
    expect(html.lang).toBe(published(doc, "plain"));

    // Not a language tag: both fall back the same way.
    doc = apply(doc, [
      { op: "patch", table: "pages", id: "plain", set: { meta: { lang: 'x" y="' } }, unset: [] },
    ]);
    syncLang(doc, "plain", html);
    expect(html.lang).toBe("en");
    expect(html.lang).toBe(published(doc, "plain"));

    syncLang(undefined, "", html);
    expect(html.lang).toBe("en");
  });
});
