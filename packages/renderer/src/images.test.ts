import type { Document, Node } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { pageImages } from "./images.ts";

const known = new Map([["/uploads/dog.jpg", { width: 3000, height: 2000 }]]);
const make = (more: { css?: string; pageCss?: string; widths?: Record<string, string> } = {}) =>
  ({
    site: { site: { id: "site", name: "S", settings: {}, customCss: { classes: more.css ?? "" } } },
    pages: { p: { id: "p", meta: more.pageCss ? { "cms:css": more.pageCss } : {} } },
    styles: Object.fromEntries(
      Object.entries(more.widths ?? {}).map(([sourceId, value]) => [
        sourceId,
        { sourceId, property: "width", value },
      ]),
    ),
  }) as unknown as Document;
const img = (classes: string[] = []) => ({ id: "i", classes }) as unknown as Node;

describe("pageImages", () => {
  it("offers copies of the site's own photos and of nothing else", () => {
    const images = pageImages(make(), "p", known);
    expect(images?.sources("/uploads/dog.jpg", img())?.length).toBeGreaterThan(1);
    expect(images?.sources("/uploads/cat.jpg", img())).toBeUndefined();
    expect(images?.sources("https://example.com/uploads/dog.jpg", img())).toBeUndefined();
  });

  it("gives an image of a fixed width one copy per kind of screen", () => {
    const images = pageImages(make({ widths: { i: "400px", c: "50px" } }), "p", known);
    const sources = images?.sources("/uploads/dog.jpg", img(["c"]));
    expect(sources?.map(({ media }) => media)).toEqual(["(max-resolution: 1dppx)", undefined]);
    expect(sources?.[0]?.srcSet).toContain("/_img/480/");
    expect(sources?.[1]?.srcSet).toContain("/_img/960/");
  });

  it("goes by the screen as soon as one width is not in pixels", () => {
    const images = pageImages(make({ widths: { i: "400px", c: "100%" } }), "p", known);
    expect(images?.sources("/uploads/dog.jpg", img(["c"]))?.length).toBeGreaterThan(2);
  });

  it("wraps images in rich text and leaves the others as they are", () => {
    const html = '<p><img src="/uploads/dog.jpg" alt="Dog"><img src="/uploads/cat.jpg" alt=""></p>';
    const out = pageImages(make(), "p", known)?.inHtml(html) ?? "";
    expect(out).toMatch(
      /<picture[^>]*>(<source hidden [^>]*>)+<img src="\/uploads\/dog\.jpg" alt="Dog"><\/picture><img src="\/uploads\/cat/,
    );
    expect(out.match(/<picture/g)).toHaveLength(1);
  });

  it("changes nothing where custom CSS would see the elements around an image", () => {
    expect(pageImages(make({ css: ".card > img { width: 1px }" }), "p", known)).toBeUndefined();
    expect(pageImages(make({ pageCss: "img:first-child {}" }), "p", known)).toBeUndefined();
    expect(pageImages(make({ css: ".card img { width: 1px }" }), "p", known)).toBeDefined();
  });
});
