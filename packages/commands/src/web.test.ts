import { apply, siteRedirects, siteUrl, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { beforeEach, expect, test } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
let doc: Document;

function run<T = Record<string, string>>(name: string, input: unknown): T {
  const before = doc;
  const out = registry.execute(name, input, {
    doc,
    actor: { kind: "user", id: "u" },
    permissions: new Set(["design.write", "content.write", "admin"]),
  });
  expect(validate(out.doc)).toEqual([]);
  expect(apply(out.doc, out.inverse)).toEqual(before);
  doc = out.doc;
  return out.result as T;
}

beforeEach(() => {
  doc = emptyDocument();
  run("page.create", { path: "/", title: "Home" });
});

test("redirects are added, changed and removed", () => {
  run("redirect.set", { from: "/old/", to: "/new/" });
  expect(siteRedirects(doc)).toEqual([{ from: "/old", to: "/new" }]);
  run("redirect.set", {
    from: "/older",
    to: "https://a.example/",
    temporary: true,
    replace: "/old",
  });
  expect(siteRedirects(doc)).toEqual([
    { from: "/older", to: "https://a.example/", temporary: true },
  ]);
  expect(() => run("redirect.set", { from: "/x", to: "nowhere" })).toThrow(/new address/);
  expect(() => run("redirect.set", { from: "/x", to: "/y", replace: "/z" })).toThrow(/no redirect/);
  run("redirect.remove", { from: "/older" });
  expect(Object.hasOwn(doc.site.site!.settings, "redirects")).toBe(false);
});

test("a redirect that would go round is refused", () => {
  run("redirect.set", { from: "/a", to: "/b" });
  run("redirect.set", { from: "/b", to: "/c" });
  expect(() => run("redirect.set", { from: "/c", to: "/a" })).toThrow(/back to itself/);
  run("redirect.set", { from: "/x/*", to: "/y/*" });
  expect(() => run("redirect.set", { from: "/y/*", to: "/x/*" })).toThrow(/back to itself/);
});

test("a page and an entry that move take their visitors along, in the same step", () => {
  const { pageId } = run("page.create", { path: "/about", title: "About" });
  run("page.update", { id: pageId, path: "/us", redirect: true });
  expect(siteRedirects(doc)).toEqual([{ from: "/about", to: "/us" }]);
  run("page.update", { id: pageId, path: "/about", redirect: true });
  expect(siteRedirects(doc)).toEqual([{ from: "/us", to: "/about" }]);

  run("collection.create", { name: "Posts", fields: [{ name: "title", type: "text" }] });
  const { pageId: post } = run("page.create", { path: "/blog/[slug]", title: "Post" });
  run("page.setCollection", { id: post, collectionId: "posts" });
  const values = { title: "One" };
  const draft = run("entry.create", { collectionId: "posts", values });
  run("entry.update", { id: draft.id, slug: "two", redirect: true });
  expect(siteRedirects(doc)).toHaveLength(1);
  run("entry.update", { id: draft.id, status: "published" });
  run("entry.update", { id: draft.id, slug: "three", redirect: true });
  expect(siteRedirects(doc)[1]).toEqual({ from: "/blog/two", to: "/blog/three" });
  run("page.update", { id: post, path: "/news/[slug]", redirect: true });
  expect(siteRedirects(doc)[2]).toEqual({ from: "/blog/*", to: "/news/*" });
});

test("the site's address", () => {
  run("site.setUrl", { url: "https://example.com/" });
  expect(siteUrl(doc)).toBe("https://example.com");
  expect(() => run("site.setUrl", { url: "example.com/shop" })).toThrow(/address/);
  run("site.setUrl", { url: null });
  expect(siteUrl(doc)).toBeUndefined();
});
