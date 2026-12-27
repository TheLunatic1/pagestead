import { apply, children, subtree, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CommandError,
  createRegistry,
  type ExecuteResult,
  PAGE_ORDER,
  pageOrder,
  pathProblem,
} from "./index.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function run(doc: Document, name: string, input: unknown): ExecuteResult {
  return registry.execute(name, input, { doc, actor, permissions: "*" });
}

/** A home page with a styled section and text, plus `/about`. */
function site(): { doc: Document; home: string; about: string } {
  const created = run(emptyDocument(), "page.create", { path: "/", title: "Home" });
  const { pageId: home, rootNodeId } = created.result as { pageId: string; rootNodeId: string };
  let doc = run(created.doc, "node.insert", {
    parentId: rootNodeId,
    node: {
      tag: "section",
      styles: { padding: "8px" },
      styleRules: [{ breakpointId: "mobile", declarations: { padding: "2px" } }],
      children: [
        { tag: "h1", text: "Hello" },
        { kind: "comment", text: " note " },
      ],
    },
  }).doc;
  const other = run(doc, "page.create", { path: "/about", title: "About" });
  doc = other.doc;
  return { doc, home, about: (other.result as { pageId: string }).pageId };
}

const paths = (doc: Document) => pageOrder(doc).map((page) => page.path);

describe("page.update", () => {
  it("changes path, title and meta in one step, and undo restores the page", () => {
    const { doc, about } = site();
    const done = run(doc, "page.update", {
      id: about,
      path: "/about-us",
      title: "About us",
      meta: { description: "Who we are", "og:image": "/card.png", robots: "noindex" },
    });
    expect(done.doc.pages[about]).toMatchObject({
      path: "/about-us",
      title: "About us",
      meta: { description: "Who we are", "og:image": "/card.png", robots: "noindex" },
    });
    expect(done.transaction.changes).toHaveLength(1);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("removes a meta key with null and keeps the others", () => {
    const { doc, about } = site();
    const set = run(doc, "page.update", { id: about, meta: { description: "x", lang: "fr" } }).doc;
    const cleared = run(set, "page.update", { id: about, meta: { description: null } }).doc;
    expect(cleared.pages[about]!.meta).toEqual({ lang: "fr" });
  });

  it("holds a meta key with a dot in its name", () => {
    const { doc, about } = site();
    const done = run(doc, "page.update", { id: about, meta: { "a.b": "c" } });
    expect(done.doc.pages[about]!.meta).toEqual({ "a.b": "c" });
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("refuses a taken path (whatever the letter case), a bad path and an empty change", () => {
    const { doc, about } = site();
    expect(() => run(doc, "page.update", { id: about, path: "/" })).toThrow(/already exists/);
    const cased = run(doc, "page.create", { path: "/Team" }).doc;
    expect(() => run(cased, "page.update", { id: about, path: "/team" })).toThrow(/already exists/);
    for (const path of ["about", "/a/", "/a//b", "/a b", "/_api", "/a?b", "/a/../b", "/a#b"])
      expect(() => run(doc, "page.update", { id: about, path }), path).toThrow(CommandError);
    expect(() => run(doc, "page.update", { id: about })).toThrow(/nothing to change/);
    expect(() => run(doc, "page.update", { id: about, title: "About" })).toThrow(/nothing/);
    expect(() => run(doc, "page.update", { id: "nope", title: "x" })).toThrow(/does not exist/);
  });

  it("names what is wrong with a path", () => {
    expect(pathProblem("/")).toBeUndefined();
    expect(pathProblem("/blog/[slug]")).toBeUndefined();
    expect(pathProblem("/über-uns")).toBeUndefined();
    expect(pathProblem("x")).toMatch(/starts with/);
    expect(pathProblem(`/${"a".repeat(300)}`)).toMatch(/at most/);
  });
});

describe("page.remove", () => {
  it("deletes the page, its nodes and their styles as one step that undo restores", () => {
    const { doc, home, about } = site();
    const done = run(doc, "page.remove", { id: home });
    expect(Object.keys(done.doc.pages)).toEqual([about]);
    expect(Object.values(done.doc.nodes).every((node) => node.pageId === about)).toBe(true);
    expect(done.doc.styles).toEqual({});
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("keeps the last page", () => {
    const { doc, home, about } = site();
    const one = run(doc, "page.remove", { id: about }).doc;
    expect(() => run(one, "page.remove", { id: home })).toThrow(/last page/);
  });
});

describe("page.duplicate", () => {
  it("copies nodes, styles and settings under new ids and leaves the original alone", () => {
    let { doc, home } = site();
    const section = children(doc, doc.pages[home]!.rootNodeId)[0]!;
    doc = run(doc, "page.update", {
      id: home,
      meta: { description: "Welcome", "cms:css": `[data-n="${section.id}"] > h1 { color: red }` },
    }).doc;
    const done = run(doc, "page.duplicate", { id: home });
    const result = done.result as { pageId: string; rootNodeId: string; path: string };
    expect(result.path).toBe("/home-copy");
    const copy = done.doc.pages[result.pageId]!;
    expect(copy.title).toBe("Home copy");
    expect(copy.meta.description).toBe("Welcome");

    const shape = (d: Document, rootId: string) =>
      subtree(d, rootId).map((node) => [node.kind, node.tag, node.text, node.order]);
    expect(shape(done.doc, copy.rootNodeId)).toEqual(shape(doc, doc.pages[home]!.rootNodeId));
    const copiedSection = children(done.doc, copy.rootNodeId)[0]!;
    expect(copiedSection.id).not.toBe(section.id);
    // Text keeps the id its place gives it, so the copy's page file can hold it bare.
    const heading = children(done.doc, copiedSection.id)[0]!;
    expect(children(done.doc, heading.id)[0]!.id).toBe(`${heading.id}.a0`);
    const styles = Object.values(done.doc.styles)
      .filter((decl) => decl.sourceId === copiedSection.id)
      .map((decl) => `${decl.breakpointId} ${decl.property}: ${decl.value}`)
      .sort();
    expect(styles).toEqual(["base padding: 8px", "mobile padding: 2px"]);
    expect(copy.meta["cms:css"]).toBe(`[data-n="${copiedSection.id}"] > h1 { color: red }`);

    expect(done.doc.pages[home]).toEqual(doc.pages[home]);
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("finds a free path, and takes a given one", () => {
    const { doc, about } = site();
    const first = run(doc, "page.duplicate", { id: about });
    expect((first.result as { path: string }).path).toBe("/about-copy");
    const second = run(first.doc, "page.duplicate", { id: about });
    expect((second.result as { path: string }).path).toBe("/about-copy-2");
    const named = run(doc, "page.duplicate", { id: about, path: "/team", title: "Team" });
    expect(named.doc.pages[(named.result as { pageId: string }).pageId]).toMatchObject({
      path: "/team",
      title: "Team",
    });
    expect(() => run(doc, "page.duplicate", { id: about, path: "/" })).toThrow(/already exists/);
  });

  it("puts the copy right after the original once pages have an order", () => {
    let { doc, home, about } = site();
    doc = run(doc, "page.create", { path: "/contact" }).doc;
    doc = run(doc, "page.reorder", { id: about, index: 0 }).doc;
    expect(paths(doc)).toEqual(["/about", "/", "/contact"]);
    doc = run(doc, "page.duplicate", { id: home }).doc;
    expect(paths(doc)).toEqual(["/about", "/", "/home-copy", "/contact"]);
  });
});

describe("page.reorder", () => {
  it("orders by path until someone arranges the pages", () => {
    let { doc, home } = site();
    doc = run(doc, "page.create", { path: "/contact" }).doc;
    expect(paths(doc)).toEqual(["/", "/about", "/contact"]);
    const moved = run(doc, "page.reorder", { id: home, index: 2 });
    expect(paths(moved.doc)).toEqual(["/about", "/contact", "/"]);
    expect(apply(moved.doc, moved.inverse)).toEqual(doc);
    // A page made later has no key yet: it comes after the arranged ones.
    const later = run(moved.doc, "page.create", { path: "/a" }).doc;
    expect(paths(later)).toEqual(["/about", "/contact", "/", "/a"]);
    expect(() => run(moved.doc, "page.reorder", { id: home, index: 9 })).toThrow(/already there/);
  });

  it("any sequence of moves gives exactly the order asked for", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.record({ page: fc.nat(4), index: fc.nat(5) }), { maxLength: 12 }),
        (moves) => {
          let doc = site().doc;
          for (const path of ["/b", "/c", "/d"]) doc = run(doc, "page.create", { path }).doc;
          for (const move of moves) {
            const before = pageOrder(doc).map((page) => page.id);
            const id = before[move.page]!;
            const expected = before.filter((other) => other !== id);
            expected.splice(Math.min(move.index, expected.length), 0, id);
            try {
              doc = run(doc, "page.reorder", { id, index: move.index }).doc;
            } catch (error) {
              if (!(error instanceof CommandError)) throw error;
              expect(expected).toEqual(before);
            }
            expect(pageOrder(doc).map((page) => page.id)).toEqual(expected);
            expect(validate(doc)).toEqual([]);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("page.arrange", () => {
  it("puts the named pages first in the order given and keeps the rest as they were", () => {
    let { doc, home, about } = site();
    for (const path of ["/b", "/c"]) doc = run(doc, "page.create", { path }).doc;
    const byPath = (path: string) => Object.values(doc.pages).find((p) => p.path === path)!.id;
    const done = run(doc, "page.arrange", { ids: [byPath("/c"), about] });
    expect(paths(done.doc)).toEqual(["/c", "/about", "/", "/b"]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
    const all = run(doc, "page.arrange", { ids: [byPath("/b"), byPath("/c"), about, home] });
    expect(paths(all.doc)).toEqual(["/b", "/c", "/about", "/"]);
    expect(validate(all.doc)).toEqual([]);
  });

  it("refuses unknown and repeated pages, and an order that is already so", () => {
    const { doc, home, about } = site();
    expect(() => run(doc, "page.arrange", { ids: [home, "nope"] })).toThrow(/does not exist/);
    expect(() => run(doc, "page.arrange", { ids: [home, home] })).toThrow(/twice/);
    expect(() => run(doc, "page.arrange", { ids: [] })).toThrow(/invalid input/);
    const once = run(doc, "page.arrange", { ids: [home, about] }).doc;
    expect(() => run(once, "page.arrange", { ids: [home, about] })).toThrow(
      /already in this order/,
    );
  });
});

describe("page.setHome", () => {
  it("swaps paths with the page that was home, in one step", () => {
    const { doc, home, about } = site();
    const done = run(doc, "page.setHome", { id: about });
    expect(done.doc.pages[about]!.path).toBe("/");
    expect(done.doc.pages[home]!.path).toBe("/about");
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
    expect(() => run(doc, "page.setHome", { id: home })).toThrow(/already/);
  });

  it("takes / when no page has it, and refuses a page with parameters", () => {
    let { doc, home, about } = site();
    doc = run(doc, "page.update", { id: home, path: "/old" }).doc;
    doc = run(doc, "page.setHome", { id: about }).doc;
    expect(doc.pages[about]!.path).toBe("/");
    const dynamic = run(doc, "page.create", { path: "/blog/[slug]" });
    const id = (dynamic.result as { pageId: string }).pageId;
    expect(() => run(dynamic.doc, "page.setHome", { id })).toThrow(/parameters/);
  });
});

describe("page commands", () => {
  it("need design.write, and remove is marked destructive", () => {
    const { doc, about } = site();
    expect(() =>
      registry.execute("page.remove", { id: about }, { doc, actor, permissions: new Set() }),
    ).toThrow(/design.write/);
    expect(registry.get("page.remove")!.destructive).toBe(true);
    expect(registry.get("page.duplicate")!.destructive).toBe(false);
    expect(doc.pages[about]!.meta[PAGE_ORDER]).toBeUndefined();
  });
});
