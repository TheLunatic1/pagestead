import type { BatchStep, NodeInput } from "@pagestead/commands";
import { LIBRARY, token } from "@pagestead/library";
import type { Collection, Document, Field } from "@pagestead/schema";
import { entryPageSteps, listNode, priceLine } from "../content/design.ts";
import { t } from "../i18n.ts";

/**
 * Opening a store, in one go and one undo step: a collection of products with a few to start
 * from, a page for each, the shop and the cart. All of it is ordinary design from then on.
 */

const FIELDS: Field[] = [
  { name: "title", type: "text", label: "Name", required: true },
  { name: "price", type: "number", label: "Price" },
  { name: "image", type: "image", label: "Picture" },
  { name: "summary", type: "longtext", label: "In short" },
  { name: "body", type: "richtext", label: "Description" },
  {
    name: "variants",
    type: "longtext",
    label: "Variants",
    help: "One a line, such as “Large”, or “Large | 25” when it has a price of its own.",
  },
  {
    name: "digital",
    type: "boolean",
    label: "Digital",
    help: "A file or a ticket: nothing is sent by post.",
  },
];

const part = (id: string): NodeInput => {
  const item = LIBRARY.find((each) => each.id === id);
  if (!item) throw new Error(`the library has no ${id}`);
  return item.node;
};

export function storeSteps(doc: Document, currency: string): BatchStep[] {
  const taken = new Set([
    ...Object.keys(doc.collections ?? {}),
    ...Object.values(doc.pages).map(({ path }) => path),
  ]);
  const free = (name: string) => {
    let out = name;
    for (let n = 2; taken.has(out); n++) out = `${name}-${n}`;
    return out;
  };
  const collection: Collection = {
    id: free("products"),
    name: t("shop.products"),
    singular: t("shop.product"),
    sort: "title",
    fields: FIELDS,
  };
  const steps: BatchStep[] = [
    { name: "collection.create", input: { ...collection } },
    { name: "store.set", input: { set: { collection: collection.id, currency } } },
    ...(
      [
        ["first", { price: 24, variants: "S\nM\nL" }],
        ["second", { price: 12.5 }],
        ["third", { price: 9, digital: true }],
      ] as const
    ).map(([name, values]) => ({
      name: "entry.create",
      input: {
        collectionId: collection.id,
        slug: t(`shop.sample.${name}.slug`),
        status: "published",
        values: {
          title: t(`shop.sample.${name}`),
          summary: t("shop.sample.text"),
          ...values,
        },
      },
    })),
  ];
  const own = { ...doc, collections: { ...doc.collections, [collection.id]: collection } };
  steps.push(
    ...entryPageSteps(own, collection, {
      at: steps.length,
      byline: [priceLine()],
      after: [part("buy-form")],
    }),
  );
  const page = (path: string, title: string, node: NodeInput) => {
    const at = steps.length;
    steps.push(
      { name: "page.create", input: { path: free(path), title } },
      {
        name: "node.insert",
        input: { parentId: { $ref: `steps[${at}].result.rootNodeId` }, node },
      },
    );
  };
  page("/shop", t("shop.page"), {
    tag: "main",
    children: [
      {
        ...listNode(
          own,
          { ...collection, name: t("shop.page") },
          { linked: true, heading: "h1", price: true },
        ),
      },
    ],
  });
  page("/cart", t("shop.cart"), {
    tag: "main",
    styles: {
      padding: `${token("section-y")} ${token("gutter")}`,
      "font-family": token("font-body"),
      "background-color": token("color-bg"),
      color: token("color-text"),
      display: "flex",
      "flex-direction": "column",
      "align-items": "center",
      gap: token("space-8"),
    },
    children: [
      {
        tag: "h1",
        styles: {
          margin: "0",
          width: "100%",
          "max-width": "720px",
          "font-family": token("font-heading"),
          "font-size": token("text-4xl"),
        },
        children: [{ kind: "text", text: t("shop.cart") }],
      },
      part("cart"),
    ],
  });
  return steps;
}
