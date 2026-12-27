import { compileCss } from "@pagestead/css";
import { mediaUses, siteMedia } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { beforeEach, expect, test } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
let doc: Document;
const run = <T = Record<string, string>>(name: string, input: unknown): T => {
  const permissions = new Set(["design.write", "content.write", "admin"] as const);
  const out = registry.execute(name, input, {
    doc,
    actor: { kind: "user", id: "u" },
    permissions,
  });
  doc = out.doc;
  return out.result as T;
};

beforeEach(() => {
  doc = emptyDocument();
});

test("an image is described once, for every place that shows it", () => {
  run("media.describe", { name: "dog.jpg", alt: " A dog ", focus: [20.4, 80] });
  expect([...siteMedia(doc)]).toEqual([["dog.jpg", { alt: "A dog", focus: [20, 80] }]]);
  for (const mode of ["canvas", "publish"] as const)
    expect(compileCss(doc, { mode, minify: true })).toContain(
      ':where(img[src="/uploads/dog.jpg"]){object-position:20% 80%}',
    );
  run("media.describe", { name: "dog.jpg", alt: "" });
  expect(siteMedia(doc).get("dog.jpg")).toEqual({ focus: [20, 80] });
  run("media.describe", { name: "dog.jpg", focus: null });
  expect(Object.hasOwn(doc.site.site!.settings, "media")).toBe(false);
  expect(() => run("media.describe", { name: "../x", alt: "a" })).toThrow();
});

test("where an image is used is found in every kind of place", () => {
  const { pageId, rootNodeId } = run("page.create", { path: "/", title: "Home" });
  const src = "/uploads/a.jpg";
  run("node.insert", { parentId: rootNodeId, node: { tag: "img", props: { src } } });
  run("node.insert", { parentId: rootNodeId, node: { tag: "img", props: { src } } });
  run("collection.create", { name: "Posts", fields: [{ name: "body", type: "richtext" }] });
  const entry = run("entry.create", {
    collectionId: "posts",
    slug: "one",
    values: { body: `![](${src}) and ![](/uploads/b.png)` },
  });
  run("site.update", { set: { favicon: "/uploads/b.png" } });
  const uses = mediaUses(doc);
  expect(uses.get("a.jpg")).toEqual([
    { kind: "page", id: pageId, label: "Home" },
    { kind: "entry", id: entry.id, label: "one" },
  ]);
  expect(uses.get("b.png")?.map(({ kind }) => kind)).toEqual(["entry", "site"]);
});
