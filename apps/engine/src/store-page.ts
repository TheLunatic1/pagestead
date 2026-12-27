import {
  amountOf,
  CART_ATTRIBUTE,
  CART_LINE_ATTRIBUTE,
  CART_LINES_ATTRIBUTE,
  formatMoney,
  getRecord,
  PRICE_ATTRIBUTE,
  productOf,
  STORE_ADD,
  STORE_PATH,
  siteStore,
  toMinor,
  VARIANTS_ATTRIBUTE,
} from "@pagestead/doc";
import type { Document, Entry } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes, defaultTreeAdapter } from "parse5";
import {
  attr,
  clone,
  detach,
  type Element,
  elements,
  type ParentNode,
  setAttr,
  setText,
} from "./finish.ts";
import type { CartLine, Store } from "./store.ts";

/** The store on the site's own pages, without a script: amounts, choices, the cart. */

type Page = DefaultTreeAdapterTypes.Document;

const textOf = (node: ParentNode): string =>
  node.childNodes
    .map((child) =>
      child.nodeName === "#text"
        ? (child as DefaultTreeAdapterTypes.TextNode).value
        : "tagName" in child
          ? textOf(child)
          : "",
    )
    .join("");

export const showsPrices = (html: string): boolean =>
  html.includes(` ${PRICE_ATTRIBUTE}`) || html.includes(`"${STORE_ADD}"`);

const element = (like: Element, tag: string, attrs: Record<string, string>): Element =>
  defaultTreeAdapter.createElement(
    tag,
    like.namespaceURI,
    Object.entries(attrs).map(([name, value]) => ({ name, value })),
  );

/** What is the same for every visitor: amounts as money, and the variants to choose from. */
export function fillPrices(page: Page, doc: Document, lang: string, entry?: Entry): void {
  const store = siteStore(doc);
  if (!store) return;
  const { currency } = store;
  for (const each of elements(page)) {
    if (attr(each, PRICE_ATTRIBUTE) !== undefined) {
      const amount = amountOf(textOf(each));
      setAttr(each, PRICE_ATTRIBUTE, undefined);
      if (amount !== undefined)
        setText(each, formatMoney(toMinor(amount, currency), currency, lang));
    }
    if (each.tagName !== "form" || attr(each, "action") !== STORE_ADD) continue;
    const inside = [...elements(each)];
    const named = inside.find((e) => attr(e, "name") === "product");
    // On the page of a product a form that does not say which one means that one.
    if (named && !attr(named, "value") && entry) setAttr(named, "value", entry.id);
    const product = productOf(doc, getRecord(doc.entries, attr(named ?? each, "value") ?? ""));
    for (const box of inside.filter((e) => attr(e, VARIANTS_ATTRIBUTE) !== undefined)) {
      if (!product?.variants.length) {
        detach(box);
        continue;
      }
      setAttr(box, VARIANTS_ATTRIBUTE, undefined);
      const select =
        box.tagName === "select" ? box : [...elements(box)].find((e) => e.tagName === "select");
      if (!select) continue;
      for (const child of [...select.childNodes]) detach(child);
      const same = product.variants.every(({ price }) => price === product.variants[0]?.price);
      for (const { name, price } of product.variants) {
        const option = element(select, "option", { value: name });
        setText(option, same ? name : `${name} · ${formatMoney(price, currency, lang)}`);
        defaultTreeAdapter.appendChild(select, option);
      }
    }
  }
}

const SHOP = new RegExp(`\\s(?:${CART_ATTRIBUTE}|${CART_LINES_ATTRIBUTE})[=\\s>]|"${STORE_PATH}`);
/** Whether a page shows anything that depends on the visitor's cart or on what is left. */
export const isShop = (html: string): boolean => SHOP.test(html);

const MESSAGES = {
  added: "It is in your cart.",
  gone: "This is no longer for sale.",
  left: "There are not that many left.",
  empty: "Your cart is empty.",
  closed: "Orders cannot be taken at the moment.",
  pay: "The payment page could not be opened. Please try again in a moment.",
  full: "The cart is full. Please order these first.",
  many: "Too many tries. Please wait a few minutes.",
} as const;
export type CartMessage = keyof typeof MESSAGES;
export const cartMessage = (code: string | null | undefined): string | undefined =>
  code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code as CartMessage] : undefined;

export function finishStore(
  page: Page,
  visit: {
    doc: Document;
    store: Store | undefined;
    cart: readonly CartLine[];
    message: string | undefined;
    lang: string;
  },
): void {
  const { doc, store, cart, message, lang } = visit;
  const currency = siteStore(doc)?.currency ?? "USD";
  const money = (amount: number) => formatMoney(amount, currency, lang);
  const count = cart.reduce((sum, { quantity }) => sum + quantity, 0);
  const total = cart.reduce((sum, { quantity, price }) => sum + quantity * price, 0);
  for (const each of elements(page)) {
    const what = attr(each, CART_ATTRIBUTE);
    if (what !== undefined) {
      setAttr(each, CART_ATTRIBUTE, undefined);
      if ((what === "empty" && count > 0) || (what === "full" && count === 0)) detach(each);
      else if (what === "count") setText(each, String(count));
      else if (what === "total") setText(each, money(total));
      else if (what === "message") {
        if (message === undefined) detach(each);
        else {
          setAttr(each, "role", "status");
          setText(each, message);
        }
      }
    }
    if (attr(each, CART_LINES_ATTRIBUTE) !== undefined) {
      setAttr(each, CART_LINES_ATTRIBUTE, undefined);
      const design = each.childNodes.find((node): node is Element => "tagName" in node);
      for (const child of [...each.childNodes]) detach(child);
      if (design)
        for (const line of cart) {
          const copy = clone(design);
          for (const part of [copy, ...elements(copy)]) fillLine(part, line, money);
          defaultTreeAdapter.appendChild(each, copy);
        }
    }
    if (each.tagName !== "form" || attr(each, "action") !== STORE_ADD || !store) continue;
    const inside = [...elements(each)];
    const id = attr(inside.find((e) => attr(e, "name") === "product") ?? each, "value") ?? "";
    const product = productOf(doc, getRecord(doc.entries, id));
    if (product && store.available(product)) continue;
    const button = inside.find(
      (e) => e.tagName === "button" && (attr(e, "type") ?? "submit") === "submit",
    );
    if (!button) continue;
    setAttr(button, "disabled", "");
    if (product) setText(button, "Sold out");
  }
}

function fillLine(part: Element, line: CartLine, money: (amount: number) => string): void {
  const { product, variant, quantity, price, title, image } = line;
  if (part.tagName === "input") {
    const name = attr(part, "name");
    if (name === "product") setAttr(part, "value", product);
    if (name === "variant") setAttr(part, "value", variant);
    if (name === "quantity" && attr(part, "type") !== "hidden")
      setAttr(part, "value", String(quantity));
  }
  const what = attr(part, CART_LINE_ATTRIBUTE);
  if (what === undefined) return;
  setAttr(part, CART_LINE_ATTRIBUTE, undefined);
  if (what === "image") {
    if (!image) detach(part);
    else {
      setAttr(part, "src", image);
      setAttr(part, "alt", title);
    }
  } else if (what === "variant" && !variant) detach(part);
  else if (what === "title") setText(part, title);
  else if (what === "variant") setText(part, variant);
  else if (what === "quantity") setText(part, String(quantity));
  else if (what === "price") setText(part, money(price));
  else if (what === "total") setText(part, money(price * quantity));
}
