import type { Collection, Document, Entry } from "@pagestead/schema";
import { emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { fieldNameFrom, markLines, slugForTitle, wrap } from "./text.ts";

const posts: Collection = {
  id: "posts",
  name: "Posts",
  singular: "Post",
  fields: [{ name: "title", type: "text" }],
};
const entry = (id: string, more: Partial<Entry> = {}): Entry => ({
  id,
  collectionId: "posts",
  slug: id,
  status: "draft",
  values: {},
  ...more,
});
const site = (...entries: Entry[]): Document => ({
  ...emptyDocument(),
  collections: { posts },
  entries: Object.fromEntries(entries.map((each) => [each.id, each])),
});

describe("the slug of an entry", () => {
  it("follows the title of a draft, and steps around one that is taken", () => {
    const made = entry("e1", { slug: "post-2" });
    expect(slugForTitle(site(made), made, "Hello, world")).toBe("hello-world");
    const other = entry("e2", { slug: "hello-world" });
    expect(slugForTitle(site(made, other), made, "Hello, world")).toBe("hello-world-2");
    const named = entry("e1", { slug: "hello", values: { title: "Hello" } });
    expect(slugForTitle(site(named), named, "Goodbye")).toBe("goodbye");
  });

  it("stays when it was written by hand, when published, and when a title says nothing", () => {
    const byHand = entry("e1", { slug: "my-own", values: { title: "Hello" } });
    expect(slugForTitle(site(byHand), byHand, "Goodbye")).toBeUndefined();
    const live = entry("e1", { slug: "post", status: "published" });
    expect(slugForTitle(site(live), live, "Goodbye")).toBeUndefined();
    const made = entry("e1", { slug: "post" });
    expect(slugForTitle(site(made), made, "!!")).toBeUndefined();
    expect(slugForTitle(site(made), made, null)).toBeUndefined();
  });
});

describe("field names", () => {
  it("come from the label and never clash or break the rules", () => {
    expect(fieldNameFrom("Cover image", [])).toBe("coverImage");
    expect(fieldNameFrom("Résumé", [])).toBe("resume");
    expect(fieldNameFrom("Cover", ["cover", "cover2"])).toBe("cover3");
    expect(fieldNameFrom("Slug", [])).not.toBe("slug");
    expect(fieldNameFrom("日本", [])).toBe("field");
  });
});

describe("markdown tools", () => {
  it("add their mark, and take it off again", () => {
    expect(wrap("word", "**", "**")).toBe("**word**");
    expect(wrap("**word**", "**", "**")).toBe("word");
    expect(markLines("a\nb", "- ")).toBe("- a\n- b");
    expect(markLines("- a\n- b", "- ")).toBe("a\nb");
    expect(markLines("a\nb", "1. ")).toBe("1. a\n2. b");
    expect(markLines("1. a\n2. b", "1. ")).toBe("a\nb");
  });
});
