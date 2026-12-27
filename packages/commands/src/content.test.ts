import {
  apply,
  entryData,
  entryProblems,
  markdown,
  queryEntries,
  type RichHtml,
  slugAt,
  validate,
} from "@pagestead/doc";
import { type Document, emptyDocument, type JsonValue } from "@pagestead/schema";
import { beforeEach, describe, expect, test } from "vitest";
import { createRegistry, slugify } from "./index.ts";

const registry = createRegistry();
let doc: Document;

function run<T = Record<string, string>>(name: string, input: unknown): T {
  const before = doc;
  const out = registry.execute(name, input, {
    doc,
    actor: { kind: "user", id: "u" },
    permissions: new Set(["design.write", "content.write", "admin"]),
  });
  doc = out.doc;
  expect(validate(doc)).toEqual([]);
  const back = apply(doc, out.inverse);
  expect(back).toEqual(before);
  return out.result as T;
}

const add = (collectionId: string, values: Record<string, JsonValue>, more = {}) =>
  run<{ id: string; slug: string }>("entry.create", {
    collectionId,
    values,
    status: "published",
    ...more,
  });

beforeEach(() => {
  doc = emptyDocument();
  run("page.create", { path: "/", title: "Home" });
  run("collection.create", {
    name: "People",
    singular: "Person",
    fields: [{ name: "name", type: "text" }],
  });
  run("collection.create", {
    name: "Posts",
    singular: "Post",
    sort: "-date",
    fields: [
      { name: "title", type: "text", required: true },
      { name: "date", type: "date" },
      { name: "author", type: "reference", collection: "people" },
      { name: "tags", type: "multiselect", options: ["News", "Tips"] },
      { name: "cover", type: "image" },
      { name: "body", type: "richtext" },
    ],
  });
});

describe("entries", () => {
  test("get a slug from their title, and a free one when it is taken", () => {
    expect(add("posts", { title: "Hello, Wörld!" }).slug).toBe("hello-wörld");
    expect(add("posts", { title: "Hello wörld" }).slug).toBe("hello-wörld-2");
    expect(add("posts", { title: "???" }).slug).toBe("post");
    expect(slugify("Don’t  stop")).toBe("dont-stop");
    expect(slugify("con")).toBe("");
  });

  test("are drafts until published, and publishing asks for what is required", () => {
    const { id } = run<{ id: string }>("entry.create", { collectionId: "posts" });
    expect(doc.entries[id]!.status).toBe("draft");
    expect(() => run("entry.update", { id, status: "published" })).toThrow(/title is required/);
    run("entry.update", { id, status: "published", values: { title: "Hi" } });
    expect(() => run("entry.update", { id, values: { title: null } })).toThrow(/required/);
    expect(() => run("entry.update", { id, values: {} })).toThrow(/nothing to change/);
  });

  test("take only values their fields can hold", () => {
    const bad: [string, JsonValue, RegExp][] = [
      ["date", "31/01/2026", /2026-01-31/],
      ["date", "2026-02-31", /2026-01-31/],
      ["author", "nobody", /does not exist/],
      ["tags", ["News", "Other"], /not one of the choices/],
      ["cover", { src: "javascript:alert(1)" }, /address of an image/],
      ["title", 3, /not text/],
      ["nope", "x", /no field nope/],
    ];
    for (const [name, value, message] of bad)
      expect(() => add("posts", { title: "x", [name]: value }), name).toThrow(message);
  });

  test("a removed entry is forgotten by those that referred to it", () => {
    const jane = add("people", { name: "Jane" });
    const post = add("posts", { title: "One", author: jane.id });
    run("entry.remove", { id: jane.id });
    expect(doc.entries[post.id]!.values).toEqual({ title: "One" });
  });

  test("a copy is a draft with its own slug", () => {
    const post = add("posts", { title: "One" });
    const copy = run("entry.duplicate", { id: post.id });
    expect(doc.entries[copy.id!]).toMatchObject({ slug: "one-copy", status: "draft" });
  });
});

describe("collections", () => {
  test("a renamed field takes values, lists, bindings and pages along", () => {
    const post = add("posts", { title: "One", cover: { src: "/a.png", alt: "A" } });
    const { pageId } = run<{ pageId: string }>("page.create", { path: "/blog/[slug]", title: "x" });
    run("page.setCollection", { id: pageId, collectionId: "posts" });
    run("page.update", {
      id: pageId,
      title: "{entry.title} | Blog",
      meta: { "og:image": "{entry.cover}" },
    });
    const root = doc.pages[pageId]!.rootNodeId;
    const { id: image } = run<{ id: string }>("node.insert", {
      parentId: root,
      node: { tag: "img", bindings: { src: "entry.cover", alt: "entry.cover_alt" } },
    });
    const { id: heading } = run<{ id: string }>("node.insert", {
      parentId: root,
      node: { tag: "h1", children: [{ kind: "text", text: "{entry.title} by {entry.titles}" }] },
    });
    const { id: list } = run<{ id: string }>("node.insert", {
      parentId: root,
      node: {
        kind: "collection-list",
        tag: "ul",
        props: { collection: "posts", sort: "-title", where: [{ field: "title", op: "set" }] },
      },
    });
    run("collection.updateField", { id: "posts", name: "title", set: { name: "headline" } });
    run("collection.updateField", { id: "posts", name: "cover", set: { name: "picture" } });
    expect(doc.entries[post.id]!.values).toEqual({
      headline: "One",
      picture: { src: "/a.png", alt: "A" },
    });
    expect(doc.nodes[image]!.bindings).toEqual({
      src: "entry.picture",
      alt: "entry.picture_alt",
    });
    expect(Object.values(doc.nodes).find((n) => n.parentId === heading)!.text).toBe(
      "{entry.headline} by {entry.titles}",
    );
    expect(doc.nodes[list]!.props).toMatchObject({
      sort: "-headline",
      where: [{ field: "headline", op: "set" }],
    });
    expect(doc.pages[pageId]).toMatchObject({
      title: "{entry.headline} | Blog",
      meta: { "og:image": "{entry.picture}" },
    });
  });

  test("a field that goes takes its values and settings with it", () => {
    const post = add("posts", { title: "One", date: "2026-01-31" });
    run("collection.removeField", { id: "posts", name: "date" });
    expect(doc.entries[post.id]!.values).toEqual({ title: "One" });
    expect(doc.collections.posts).not.toHaveProperty("sort");
  });

  test("one that goes takes its entries, and nothing points to it", () => {
    const { pageId: id } = run<{ pageId: string }>("page.create", {
      path: "/team/[slug]",
      title: "x",
    });
    run("page.setCollection", { id, collectionId: "people" });
    add("people", { name: "Jane" });
    run("collection.remove", { id: "people" });
    expect(doc.entries).toEqual({});
    expect(doc.pages[id]).not.toHaveProperty("collectionId");
    expect(doc.collections.posts!.fields.map((f) => f.name)).not.toContain("author");
  });

  test("refuse what would not work", () => {
    expect(() => run("collection.create", { id: "posts", name: "Posts" })).toThrow(/exists/);
    expect(run("collection.create", { name: "Posts" }).id).toBe("posts-2");
    expect(run("collection.create", { name: "ニュース" }).id).toBe("collection");
    const field = (more: object) => () => run("collection.addField", { id: "posts", field: more });
    expect(field({ name: "title", type: "text" })).toThrow(/already has/);
    expect(field({ name: "slug", type: "text" })).toThrow();
    expect(field({ name: "kind", type: "select" })).toThrow(/choices/);
    expect(field({ name: "x", type: "reference", collection: "nope" })).toThrow(/not exist/);
    const home = Object.keys(doc.pages)[0]!;
    expect(() => run("page.setCollection", { id: home, collectionId: "posts" })).toThrow(/\[param/);
  });
});

describe("what a page reads", () => {
  test("lists are sorted, filtered and cut, without drafts, and always in one order", () => {
    add("posts", { title: "Old", date: "2025-01-01", tags: ["News"] });
    add("posts", { title: "None" });
    add("posts", { title: "New", date: "2026-01-01", tags: ["Tips", "News"] });
    add("posts", { title: "Later", date: "2027-01-01" }, { status: "draft" });
    const slugs = (query = {}) => queryEntries(doc, "posts", query).map((entry) => entry.slug);
    expect(slugs()).toEqual(["new", "old", "none"]);
    expect(slugs({ sort: "date" })).toEqual(["old", "new", "none"]);
    expect(slugs({ sort: "title" })).toEqual(["new", "none", "old"]);
    expect(slugs({ limit: 1, offset: 1 })).toEqual(["old"]);
    expect(slugs({ drafts: true })).toEqual(["later", "new", "old", "none"]);
    expect(slugs({ where: [{ field: "tags", op: "has", value: "tips" }] })).toEqual(["new"]);
    expect(slugs({ where: [{ field: "date", op: "gt", value: "2025-06-01" }] })).toEqual(["new"]);
    expect(slugs({ where: [{ field: "date", op: "unset" }] })).toEqual(["none"]);
    expect(queryEntries(doc, "nope")).toEqual([]);
  });

  test("fields come in the form a page shows them", () => {
    const jane = add("people", { name: "Jane" });
    const { pageId } = run<{ pageId: string }>("page.create", { path: "/blog/[slug]", title: "x" });
    run("page.setCollection", { id: pageId, collectionId: "posts" });
    const { id } = add("posts", {
      title: "One",
      date: "2026-01-31",
      author: jane.id,
      tags: ["News", "Tips"],
      cover: { src: "/a.png", alt: "A" },
      body: "Hi **you**",
    });
    const data = entryData(doc, doc.entries[id]!);
    expect(data).toMatchObject({
      title: "One",
      date: "January 31, 2026",
      date_iso: "2026-01-31",
      author: { name: "Jane", slug: "jane" },
      tags: "News, Tips",
      cover: "/a.png",
      cover_alt: "A",
      url: "/blog/one",
    });
    expect((data.body as RichHtml).html).toBe("<p>Hi <strong>you</strong></p>");
    expect(entryData(doc, doc.entries[id]!, "de").date).toBe("31. Januar 2026");
    // A draft behind a reference is not shown by the back door.
    run("entry.update", { id: jane.id, status: "draft" });
    expect(entryData(doc, doc.entries[id]!).author).toBeUndefined();
    expect(entryProblems(doc, doc.entries[id]!)).toEqual([]);
  });

  test("the address of an entry's page", () => {
    const page = { path: "/blog/[slug]" } as Document["pages"][string];
    expect(slugAt(page, "/blog/one")).toBe("one");
    for (const path of ["/blog/", "/blog/a/b", "/other", "/blog"])
      expect(slugAt(page, path)).toBeUndefined();
  });

  test("Markdown cannot carry code onto a page", () => {
    for (const source of [
      "<script>alert(1)</script>",
      "<img src=x onerror=alert(1)>",
      "[x](javascript:alert(1))",
      "[x](java\tscript:alert(1))",
      "[x](&#106;avascript:alert(1))",
      "![x](data:text/html,hi)",
      "[x](vbscript:x)",
      '[x](https://a.b "\\"onmouseover=alert(1)")',
      '<https://a.b/"onclick=x>',
      "text <b onclick=x>hi</b>",
    ]) {
      const { html } = markdown(source);
      const box = html.replace(
        /<\/?(p|a|img|em|strong)( (href|src|alt|title|loading)="[^"<>]*")*>/g,
        "",
      );
      expect(box, source).not.toMatch(/[<>]/);
      expect(html, source).not.toMatch(/(href|src)="\s*(java|vb|data)/i);
    }
    expect(markdown("# A\n\nb & c").text).toBe("A b & c");
  });
});

describe("lists that look at the entry around them, and open collections", () => {
  test("follow a field that gets another name, on both sides", () => {
    const { pageId, rootNodeId } = run("page.create", { path: "/posts/[slug]", title: "Post" });
    run("page.setCollection", { id: pageId, collectionId: "posts" });
    const { id } = run<{ id: string }>("node.insert", {
      parentId: rootNodeId,
      node: {
        kind: "collection-list",
        tag: "ul",
        props: { collection: "posts", where: [{ field: "author", op: "is", entry: "author" }] },
      },
    });
    run("collection.updateField", { id: "posts", name: "author", set: { name: "writer" } });
    expect(doc.nodes[id]?.props.where).toEqual([{ field: "writer", op: "is", entry: "writer" }]);
  });

  test("a collection is opened, closed, and closed when it is deleted", () => {
    run("collection.update", { id: "posts", open: true });
    expect(doc.site.site?.settings.openCollections).toEqual(["posts"]);
    expect(() => run("collection.update", { id: "posts", open: true })).toThrow("nothing");
    run("collection.update", { id: "people", open: true });
    run("collection.remove", { id: "people" });
    expect(doc.site.site?.settings.openCollections).toEqual(["posts"]);
    run("collection.update", { id: "posts", open: false });
    expect(doc.site.site?.settings).not.toHaveProperty("openCollections");
  });
});
