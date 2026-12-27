import type { Document, Entry } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { contentList, contentTypes, openCollections } from "./content-api.ts";

const entry = (id: string, collectionId: string, more: Partial<Entry> = {}): Entry => ({
  id,
  collectionId,
  slug: id,
  status: "published",
  values: {},
  ...more,
});

const doc = {
  site: { site: { id: "site", name: "S", settings: { openCollections: ["posts", "gone", 3] } } },
  pages: {
    p: {
      id: "p",
      path: "/blog/[slug]",
      title: "Post",
      rootNodeId: "r",
      meta: {},
      collectionId: "posts",
    },
  },
  collections: {
    posts: {
      id: "posts",
      name: "Posts",
      sort: "-date",
      fields: [
        { name: "title", type: "text" },
        { name: "date", type: "date" },
        { name: "body", type: "richtext" },
        { name: "cover", type: "image" },
        { name: "tone", type: "select", options: ["calm", "loud"] },
        { name: "authors", type: "references", collection: "people" },
      ],
    },
    people: { id: "people", name: "People", fields: [{ name: "name", type: "text" }] },
  },
  entries: {
    a: entry("a", "posts", {
      values: {
        title: "First",
        date: "2026-01-01",
        body: "**Hi**<script>x</script>",
        cover: "/uploads/a.jpg",
        authors: ["ann", "bob"],
      },
    }),
    b: entry("b", "posts", { values: { title: "Second", date: "2026-02-01" } }),
    c: entry("c", "posts", { status: "draft", values: { title: "Secret" } }),
    ann: entry("ann", "people", { values: { name: "Ann" } }),
    bob: entry("bob", "people", { status: "draft", values: { name: "Bob" } }),
  },
} as unknown as Document;
const posts = doc.collections.posts!;

describe("content as data", () => {
  it("opens only collections that exist and are named", () => {
    expect(openCollections(doc)).toEqual(["posts"]);
  });

  it("gives what is published, in order, and nothing about drafts", () => {
    const list = contentList(doc, posts);
    expect(list.total).toBe(2);
    expect(list.entries.map(({ slug }) => slug)).toEqual(["b", "a"]);
    const { url, values, status } = list.entries[1]!;
    expect(url).toBe("/blog/a");
    expect(status).toBeUndefined();
    expect(values.cover).toEqual({ src: "/uploads/a.jpg" });
    expect(values.tone).toBeNull();
    expect(values.body_html).toContain("<strong>Hi</strong>");
    expect(values.body_html).not.toContain("<script>");
    expect(values.authors).toEqual([{ id: "ann", slug: "ann", title: "Ann", url: null }]);
    expect(JSON.stringify(list)).not.toMatch(/Secret|Bob|bob/);
  });

  it("counts all of them when it gives a part", () => {
    const list = contentList(doc, posts, { drafts: true, offset: 1, limit: 1 });
    expect(list.total).toBe(3);
    expect(list.entries).toHaveLength(1);
  });

  it("writes types for them", () => {
    const text = contentTypes(doc);
    expect(text).toContain('    tone: "calm" | "loud" | null;');
    expect(text).toContain("    body_html: string | null;");
    expect(text).toContain("    authors: ContentPointer[];");
  });
});
