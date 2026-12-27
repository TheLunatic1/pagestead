import type { BatchStep, NodeInput } from "@pagestead/commands";
import {
  entryPage,
  fieldOf,
  getRecord,
  PRICE_ATTRIBUTE,
  queryEntries,
  siteStore,
  titleField,
} from "@pagestead/doc";
import { type LibraryItem, token } from "@pagestead/library";
import type { Collection, Document, Entry, Field } from "@pagestead/schema";
import { t } from "../i18n.ts";

/** The parts of the page made for a collection: a list of its entries, and a page for each. */

const first = (collection: Collection, ...types: Field["type"][]) =>
  collection.fields.find((field) => types.includes(field.type));

const text = (value: string): NodeInput => ({ kind: "text", text: value });

function dateLine(collection: Collection): NodeInput[] {
  const date = first(collection, "date", "datetime");
  if (!date) return [];
  return [
    {
      tag: "time",
      bindings: { datetime: `entry.${date.name}_iso`, "cms:if": `entry.${date.name}` },
      styles: { "font-size": token("text-sm"), color: token("color-muted") },
      children: [text(`{entry.${date.name}}`)],
    },
  ];
}

function picture(collection: Collection, styles: Record<string, string>): NodeInput[] {
  const image = first(collection, "image");
  if (!image) return [];
  return [
    {
      tag: "img",
      props: { loading: "lazy", alt: "" },
      bindings: {
        src: `entry.${image.name}`,
        alt: `entry.${image.name}_alt`,
        "cms:if": `entry.${image.name}`,
      },
      styles: {
        display: "block",
        width: "100%",
        "object-fit": "cover",
        "border-radius": token("radius"),
        ...styles,
      },
    },
  ];
}

const heading = (tag: string, collection: Collection, size: "text-xl" | "text-4xl"): NodeInput => ({
  tag,
  styles: {
    margin: "0",
    "font-family": token("font-heading"),
    "font-size": token(size),
    "line-height": token("leading-tight"),
    color: token("color-text"),
    "overflow-wrap": "anywhere",
  },
  children: [text(`{entry.${titleField(collection)?.name ?? "slug"}}`)],
});

/** What a product costs, as money once the page is published. */
export const priceLine = (): NodeInput => ({
  tag: "p",
  props: { [PRICE_ATTRIBUTE]: "" },
  bindings: { "cms:if": "entry.price" },
  styles: { margin: "0", "font-weight": "600", color: token("color-text") },
  children: [text("{entry.price}")],
});

/** A section with a card for every entry; the card is one design, drawn for each. */
export function listNode(
  doc: Document,
  collection: Collection,
  options: { linked?: boolean; props?: NodeInput["props"]; heading?: "h1"; price?: boolean } = {},
): NodeInput {
  const summary = first(collection, "longtext");
  const card: NodeInput[] = [
    ...picture(collection, { "aspect-ratio": "3 / 2" }),
    ...dateLine(collection),
    heading("h3", collection, "text-xl"),
    ...((options.price ?? siteStore(doc)?.collection === collection.id) ? [priceLine()] : []),
    ...(summary
      ? [
          {
            tag: "p",
            bindings: { "cms:if": `entry.${summary.name}` },
            styles: {
              margin: "0",
              color: token("color-muted"),
              "line-height": token("leading-normal"),
            },
            children: [text(`{entry.${summary.name}}`)],
          },
        ]
      : []),
  ];
  const stack = {
    display: "flex",
    "flex-direction": "column",
    gap: token("space-3"),
    "min-width": "0",
  };
  const linked = options.linked ?? entryPage(doc, collection.id) !== undefined;
  return {
    tag: "section",
    styles: {
      padding: `${token("section-y")} ${token("gutter")}`,
      "font-family": token("font-body"),
      "background-color": token("color-bg"),
      color: token("color-text"),
    },
    children: [
      {
        tag: "div",
        styles: {
          "max-width": token("container"),
          margin: "0 auto",
          display: "flex",
          "flex-direction": "column",
          gap: token("space-10"),
        },
        children: [
          {
            tag: options.heading ?? "h2",
            styles: {
              margin: "0",
              "font-family": token("font-heading"),
              "font-size": token("text-4xl"),
              "line-height": token("leading-tight"),
            },
            children: [text(collection.name)],
          },
          {
            kind: "collection-list",
            tag: "div",
            props: { collection: collection.id, ...options.props },
            styles: {
              display: "grid",
              "grid-template-columns": "repeat(auto-fill, minmax(min(280px, 100%), 1fr))",
              gap: token("space-8"),
            },
            children: [
              linked
                ? {
                    tag: "a",
                    bindings: { href: "entry.url" },
                    styles: { ...stack, color: "inherit", "text-decoration": "none" },
                    children: card,
                  }
                : { tag: "article", styles: stack, children: card },
            ],
          },
        ],
      },
    ],
  };
}

const SAMPLE_IMAGE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><path fill="#8884" d="M0 0h3v2H0z"/></svg>',
)}`;

/** Entries to draw a list with in the Add panel: the site's own, or made up while it has none. */
export function sampleEntries(doc: Document, collection: Collection): Record<string, Entry> {
  const own = queryEntries(doc, collection.id, { drafts: true, limit: 3 });
  const made = Array.from({ length: 3 - own.length }, (_, i): Entry => {
    const values: Entry["values"] = {};
    for (const field of collection.fields) {
      if (field.type === "text")
        values[field.name] = `${collection.singular ?? collection.name} ${own.length + i + 1}`;
      else if (field.type === "longtext") values[field.name] = t("content.sample");
      else if (field.type === "date") values[field.name] = "2026-01-15";
      else if (field.type === "image") values[field.name] = { src: SAMPLE_IMAGE, alt: "" };
    }
    const id = `sample-${i}`;
    return { id, slug: id, collectionId: collection.id, status: "published", values };
  });
  return Object.fromEntries([...own, ...made].map((e) => [e.id, { ...e, status: "published" }]));
}

/** The list as something the Add panel offers and a drag can carry. */
export function listItem(doc: Document, collection: Collection): LibraryItem {
  return {
    id: `${CONTENT_ITEM}${collection.id}`,
    name: t("content.item.list", { name: collection.name }),
    category: "elements",
    group: CONTENT_GROUP,
    keywords: [collection.name, collection.id, "content", "collection", "entries", "cms", "list"],
    node: listNode(doc, collection),
    previewWidth: 1200,
  };
}

export const CONTENT_GROUP = "Content";
export const CONTENT_ITEM = "content-list-";

export interface EntryPageParts {
  /** How many steps of the batch come before these. */
  at?: number;
  /** Under the heading, in place of the date alone. */
  byline?: NodeInput[];
  /** After the text. */
  after?: NodeInput[];
  /** Sections below the entry. */
  sections?: NodeInput[];
}

/** The steps that make a page every entry has its own copy of, designed and ready. */
export function entryPageSteps(
  doc: Document,
  collection: Collection,
  { at = 0, byline, after = [], sections = [] }: EntryPageParts = {},
): BatchStep[] {
  const taken = new Set(Object.values(doc.pages).map((page) => page.path));
  let path = `/${collection.id}/[slug]`;
  for (let n = 2; taken.has(path); n++) path = `/${collection.id}-${n}/[slug]`;
  const summary = first(collection, "longtext");
  const image = first(collection, "image");
  const body = first(collection, "richtext");
  const title = `{entry.${titleField(collection)?.name ?? "slug"}}`;
  const meta: Record<string, string> = {};
  if (summary) meta.description = `{entry.${summary.name}}`;
  if (image) meta["og:image"] = `{entry.${image.name}}`;
  const parts: NodeInput[] = [
    ...(byline ? [] : dateLine(collection)),
    heading("h1", collection, "text-4xl"),
    ...(byline ?? []),
    ...picture(collection, { "max-height": "60vh" }),
    ...(body
      ? [
          {
            tag: "div",
            bindings: { "cms:html": `entry.${body.name}` },
            styles: {
              "font-size": token("text-lg"),
              "line-height": token("leading-normal"),
              "overflow-wrap": "anywhere",
            },
          },
        ]
      : summary && fieldOf(collection, summary.name)
        ? [
            {
              tag: "p",
              bindings: { "cms:if": `entry.${summary.name}` },
              styles: { "line-height": token("leading-normal") },
              children: [text(`{entry.${summary.name}}`)],
            },
          ]
        : []),
    ...after,
  ];
  const page = (what: string) => ({ $ref: `steps[${at}].result.${what}` });
  return [
    { name: "page.create", input: { path, title } },
    {
      name: "page.setCollection",
      input: { id: page("pageId"), collectionId: collection.id },
    },
    ...(Object.keys(meta).length > 0
      ? [{ name: "page.update", input: { id: page("pageId"), meta } }]
      : []),
    {
      name: "node.insert",
      input: {
        parentId: page("rootNodeId"),
        node: {
          tag: "main",
          styles: {
            padding: `${token("section-y")} ${token("gutter")}`,
            "font-family": token("font-body"),
            "background-color": token("color-bg"),
            color: token("color-text"),
          },
          children: [
            {
              tag: "article",
              styles: {
                "max-width": "44rem",
                margin: "0 auto",
                display: "flex",
                "flex-direction": "column",
                gap: token("space-6"),
              },
              children: parts,
            },
            ...sections,
          ],
        },
      },
    },
  ];
}

/**
 * A blog in one go: posts, who writes them and what they are about, with a page for each
 * author and each tag that lists the posts. `name` is what the blog itself is called, which
 * is also where it lives: "Blog" is at /blog.
 */
export function blogSteps(
  doc: Document,
  blog: { id: string; name: string; singular: string; sort: string; fields: readonly Field[] },
  withPages: boolean,
): BatchStep[] {
  const free = (id: string) => {
    let out = id;
    for (let n = 2; out === blog.id || getRecord(doc.collections, out); n++) out = `${id}-${n}`;
    return out;
  };
  const authors: Collection = {
    id: free("authors"),
    name: t("content.blog.authors"),
    singular: t("content.blog.author"),
    sort: "name",
    fields: [
      { name: "name", type: "text", label: t("content.new.name"), required: true },
      { name: "photo", type: "image", label: "Photo" },
      { name: "bio", type: "longtext", label: "Bio" },
    ],
  };
  const tags: Collection = {
    id: free("tags"),
    name: t("content.blog.tags"),
    singular: t("content.blog.tag"),
    sort: "name",
    fields: [
      { name: "name", type: "text", label: t("content.new.name"), required: true },
      { name: "description", type: "longtext", label: "Description" },
    ],
  };
  const author: Field = {
    name: "author",
    type: "reference",
    label: t("content.blog.author"),
    collection: authors.id,
  };
  const tagged: Field = {
    name: "tags",
    type: "references",
    label: t("content.blog.tags"),
    collection: tags.id,
  };
  const at = blog.fields.findIndex((field) => field.type === "richtext");
  const posts: Collection = {
    ...blog,
    fields: [...blog.fields.slice(0, at), author, tagged, ...blog.fields.slice(at)],
  };
  // What a post points to has to be there before the post's fields are.
  const steps: BatchStep[] = [authors, tags, posts].map((collection) => ({
    name: "collection.create",
    input: { ...collection },
  }));
  if (!withPages) return steps;

  const quiet = { color: token("color-muted"), "font-size": token("text-sm") };
  const row = { display: "flex", "flex-wrap": "wrap", "align-items": "center" };
  const byline: NodeInput = {
    tag: "div",
    styles: { ...row, ...quiet, gap: token("space-3") },
    children: [
      {
        tag: "span",
        bindings: { "cms:if": "entry.author" },
        children: [
          text(t("content.blog.by")),
          {
            tag: "a",
            bindings: { href: "entry.author.url" },
            styles: { color: token("color-accent-text") },
            children: [text("{entry.author.name}")],
          },
        ],
      },
      ...dateLine(posts),
    ],
  };
  const chips: NodeInput = {
    tag: "nav",
    props: { "aria-label": t("content.blog.tags") },
    bindings: { "cms:if": "entry.tags" },
    children: [
      {
        kind: "collection-list",
        tag: "div",
        props: { collection: tags.id, where: [{ field: "id", op: "is", entry: "tags" }] },
        styles: { ...row, gap: token("space-2") },
        children: [
          {
            tag: "a",
            bindings: { href: "entry.url" },
            styles: {
              ...quiet,
              padding: `${token("space-1")} ${token("space-3")}`,
              "border-radius": token("radius-pill"),
              border: `1px solid ${token("color-border")}`,
              "text-decoration": "none",
            },
            children: [text("{entry.name}")],
          },
        ],
      },
    ],
  };
  const postsWhere = (field: string) =>
    listNode(doc, posts, {
      linked: true,
      props: { where: [{ field, op: "is", entry: "id" }] },
    });
  const add = (collection: Collection, parts: EntryPageParts) =>
    steps.push(...entryPageSteps(doc, collection, { at: steps.length, ...parts }));
  add(posts, { byline: [byline], after: [chips] });
  add(authors, { sections: [postsWhere("author")] });
  add(tags, { sections: [postsWhere("tags")] });
  return steps;
}
