// @vitest-environment happy-dom
import { apply } from "@pagestead/doc";
import { type Document, emptyDocument, type Node } from "@pagestead/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, test } from "vitest";
import { createDocStore, PageRenderer, renderPageToHtml } from "./index.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function node(id: string, parentId: string | null, more: Partial<Node>): Node {
  return {
    id,
    pageId: "p",
    parentId,
    order: `a${id}`,
    kind: "element",
    props: {},
    bindings: {},
    classes: [],
    ...more,
  };
}

function site(nodes: Node[], page = {}): Document {
  const doc = emptyDocument();
  doc.pages.p = {
    id: "p",
    path: "/blog/[slug]",
    title: "Blog",
    meta: {},
    rootNodeId: "r",
    ...page,
  };
  for (const each of [node("r", null, { tag: "body" }), ...nodes]) doc.nodes[each.id] = each;
  doc.collections.posts = {
    id: "posts",
    name: "Posts",
    sort: "title",
    fields: [
      { name: "title", type: "text" },
      { name: "cover", type: "image" },
      { name: "body", type: "richtext" },
    ],
  };
  const add = (slug: string, values: object, status: "draft" | "published" = "published") => {
    const entry = { id: `e-${slug}`, collectionId: "posts", slug, status, values: { ...values } };
    doc.entries[entry.id] = entry;
  };
  add("one", { title: "One <b>", body: "Hi **you**\n\n| a |\n|---|\n| 1 |", cover: "/1.png" });
  add("two", { title: "Two" });
  add("later", { title: "Later" }, "draft");
  return doc;
}

const list = [
  node("l", "r", { kind: "collection-list", tag: "ul", props: { collection: "posts", id: "x" } }),
  node("li", "l", { tag: "li" }),
  node("t", "li", { kind: "text", text: "{entry.title}" }),
  node("u", "li", {
    tag: "img",
    bindings: { src: "entry.cover", alt: "entry.cover_alt", "cms:if": "entry.cover" },
  }),
];
const body = (html: string) => /<body[^>]*>(.*)<\/body>/s.exec(html)![1]!;

describe("a list of entries", () => {
  test("is its element once and its content once per published entry", () => {
    expect(body(renderPageToHtml(site(list), "p", { mode: "publish" }))).toBe(
      '<ul id="x"><li>One &lt;b&gt;<img alt="" src="/1.png"/></li><li>Two</li></ul>',
    );
  });

  test("with nothing to list is empty on the page and shows its design on the canvas", () => {
    const doc = site(list);
    doc.entries = {};
    expect(body(renderPageToHtml(doc, "p", { mode: "publish" }))).toBe('<ul id="x"></ul>');
    expect(body(renderPageToHtml(doc, "p", { mode: "canvas" }))).toContain("{entry.title}");
  });

  test("follows its entries on the canvas, without drawing anything else again", () => {
    const doc = site([...list, node("h", "r", { tag: "h1" })]);
    const store = createDocStore(doc);
    const host = document.createElement("div");
    const drawn: string[] = [];
    const root = createRoot(host);
    act(() =>
      root.render(
        <PageRenderer
          doc={doc}
          pageId="p"
          mode="canvas"
          mount="inline"
          store={store}
          onNodeRender={(id) => drawn.push(id)}
        />,
      ),
    );
    expect(host.querySelectorAll('[data-n="li"]')).toHaveLength(2);
    drawn.length = 0;
    act(() =>
      store.setDoc(
        apply(doc, [
          { op: "patch", table: "entries", id: "e-later", set: { status: "published" }, unset: [] },
        ]),
      ),
    );
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Later",
      "One <b>",
      "Two",
    ]);
    expect(drawn).not.toContain("h");
    act(() => root.unmount());
  });
});

describe("a page made for entries", () => {
  const nodes = [
    node("h", "r", { tag: "h1" }),
    node("ht", "h", { kind: "text", text: "{entry.title}" }),
    node("a", "r", { tag: "article", bindings: { "cms:html": "entry.body" } }),
  ];
  const page = {
    collectionId: "posts",
    title: "{entry.title} | Blog",
    meta: { description: "{entry.body}", "og:image": "{entry.cover}", "cms:css": "h1{color:red}" },
  };

  test("shows the entry, in its body and in its head", () => {
    const html = renderPageToHtml(site(nodes, page), "p", { mode: "publish", entryId: "e-one" });
    expect(html).toContain("<title>One &lt;b&gt; | Blog</title>");
    expect(html).toContain('<meta name="description" content="Hi you a 1"/>');
    expect(html).toContain('<meta property="og:image" content="/1.png"/>');
    expect(body(html)).toContain("<article><p>Hi <strong>you</strong></p>\n<table>");
    const two = renderPageToHtml(site(nodes, page), "p", { mode: "publish", entryId: "e-two" });
    expect(two).not.toContain("og:image");
    expect(two).not.toContain("description");
  });

  test("shows the first entry on the canvas until another is asked for", () => {
    const doc = site(nodes, page);
    const host = document.createElement("div");
    const root = createRoot(host);
    const draw = (entryId?: string) =>
      act(() =>
        root.render(
          <PageRenderer doc={doc} pageId="p" mode="canvas" mount="inline" entryId={entryId} />,
        ),
      );
    draw();
    expect(host.querySelector("h1")!.textContent).toBe("Later");
    draw("e-two");
    expect(host.querySelector("h1")!.textContent).toBe("Two");
    act(() => root.unmount());
  });
});

describe("a list that depends on the entry around it", () => {
  const related = (props: Node["props"]) => [
    node("l", "r", {
      kind: "collection-list",
      tag: "ul",
      props: { collection: "posts", ...props },
    }),
    node("li", "l", { tag: "li" }),
    node("t", "li", { kind: "text", text: "{entry.title}" }),
  ];
  const items = (props: Node["props"], entryId = "e-one") => {
    const doc = site(related(props), { collectionId: "posts" });
    doc.entries["e-one"]!.values.next = ["e-two"];
    doc.entries["e-two"]!.values.next = ["e-two", "e-one"];
    const html = body(renderPageToHtml(doc, "p", { mode: "publish", entryId }));
    return [...html.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1]);
  };

  test("lists what the entry points to, and what points to it", () => {
    expect(items({ where: [{ field: "id", op: "is", entry: "next" }] })).toEqual(["Two"]);
    expect(items({ where: [{ field: "next", op: "is", entry: "id" }] })).toEqual(["Two"]);
    expect(items({ where: [{ field: "next", op: "is", entry: "id" }] }, "e-two")).toHaveLength(2);
    expect(items({ except: true })).toEqual(["Two"]);
  });

  test("lists nothing where the entry says nothing, though others say nothing too", () => {
    expect(items({ where: [{ field: "cover", op: "is", entry: "cover" }] }, "e-two")).toEqual([]);
  });
});
