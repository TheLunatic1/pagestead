import type { Page } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entryPosition, moveEntry, pageIds, pageRows, pagesTree } from "./pages-tree.ts";

const page = (path: string): Page => ({ id: path, path, title: path, meta: {}, rootNodeId: "r" });
const pages = (...paths: string[]) => paths.map(page);
const shape = (paths: string[], collapsed?: Set<string>) =>
  pageRows(pagesTree(pages(...paths)), collapsed).map(
    (row) => `${"  ".repeat(row.depth)}${row.entry.path}${row.entry.page ? "" : " (folder)"}`,
  );

describe("pagesTree", () => {
  it("nests by path, with home as one of the top entries", () => {
    expect(shape(["/", "/about", "/blog", "/blog/first", "/blog/second", "/contact"])).toEqual([
      "/",
      "/about",
      "/blog",
      "  /blog/first",
      "  /blog/second",
      "/contact",
    ]);
  });

  it("makes a folder for a path no page has, where its first page stands", () => {
    expect(shape(["/zebra", "/docs/api/auth", "/about", "/docs/intro"])).toEqual([
      "/zebra",
      "/docs (folder)",
      "  /docs/api (folder)",
      "    /docs/api/auth",
      "  /docs/intro",
      "/about",
    ]);
  });

  it("gives a folder its page when one turns up later in the list", () => {
    expect(shape(["/blog/first", "/blog"])).toEqual(["/blog", "  /blog/first"]);
  });

  it("hides what is under a collapsed entry", () => {
    expect(shape(["/blog", "/blog/first", "/x"], new Set(["/blog"]))).toEqual(["/blog", "/x"]);
  });
});

describe("moveEntry", () => {
  const tree = pagesTree(pages("/", "/about", "/blog", "/blog/a", "/blog/b", "/contact"));

  it("moves an entry with everything under it among its siblings", () => {
    expect(moveEntry(tree, "/blog", 0)).toEqual([
      "/blog",
      "/blog/a",
      "/blog/b",
      "/",
      "/about",
      "/contact",
    ]);
    expect(moveEntry(tree, "/", 9)).toEqual([
      "/about",
      "/blog",
      "/blog/a",
      "/blog/b",
      "/contact",
      "/",
    ]);
    expect(moveEntry(tree, "/blog/b", 0)).toEqual([
      "/",
      "/about",
      "/blog",
      "/blog/b",
      "/blog/a",
      "/contact",
    ]);
  });

  it("says when nothing would move", () => {
    expect(moveEntry(tree, "/about", 1)).toBeUndefined();
    expect(moveEntry(tree, "/nope", 0)).toBeUndefined();
    expect(entryPosition(tree, "/blog/b")).toEqual({ index: 1, count: 2 });
    expect(entryPosition(tree, "/contact")).toEqual({ index: 3, count: 4 });
  });

  it("the order it gives rebuilds a tree with the entry where it was put", async () => {
    const segment = fc.constantFrom("a", "b", "c");
    const path = fc.array(segment, { minLength: 1, maxLength: 3 }).map((s) => `/${s.join("/")}`);
    await fc.assert(
      fc.property(
        fc.uniqueArray(path, { minLength: 1, maxLength: 12 }),
        fc.nat(),
        fc.nat(8),
        (paths, pick, index) => {
          const before = pagesTree(pages(...paths));
          const rows = pageRows(before);
          const target = rows[pick % rows.length]!.entry.path;
          const order = moveEntry(before, target, index);
          if (!order) return;
          expect([...order].sort()).toEqual([...paths].sort());
          const after = pagesTree(order.map(page));
          // The same pages, the same nesting, and the tree reads in exactly the new order.
          expect(pageIds(after)).toEqual(order);
          const position = entryPosition(after, target)!;
          expect(position.index).toBe(Math.min(index, position.count - 1));
        },
      ),
    );
  });
});
