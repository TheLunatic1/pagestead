import type { Document, Entry, JsonValue } from "@pagestead/schema";
import { z } from "zod";
import { getRecord } from "./apply.ts";
import { collectionOf, entryTitle } from "./content.ts";

/**
 * The store. Products are the entries of an ordinary collection, so their pages are designed
 * like any other. What is sold, for how much and to where is in the site; how many are left,
 * who bought what, and files for sale are on the server, never in the repo.
 */

export const STORE_SETTING = "store";
export const STORE_PATH = "/_store/";
export const STORE_ADD = `${STORE_PATH}add`;
export const STORE_CHECKOUT = `${STORE_PATH}checkout`;

/** An amount in the store's currency, in the text of the element that has this. */
export const PRICE_ATTRIBUTE = "data-price";
/** A box in a form that adds to the cart, only there for products with variants. */
export const VARIANTS_ATTRIBUTE = "data-variants";
/** Holds the lines of the cart; its first element is the design of one. */
export const CART_LINES_ATTRIBUTE = "data-cart-lines";
/** In that design: what of the line is shown. */
export const CART_LINE_ATTRIBUTE = "data-line";
/** `count`, `total`, `message`, or `empty` and `full`: only shown when the cart is that. */
export const CART_ATTRIBUTE = "data-cart";

export const StoreSettings = z.object({
  collection: z.string().default("products"),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'a currency is three letters, such as "USD"')
    .default("USD"),
  /** Paid in some other way: on delivery, by bank transfer. The text says how. */
  later: z.object({ on: z.boolean(), text: z.string().max(1000) }).default({ on: false, text: "" }),
  shipping: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        price: z.number().min(0).max(1_000_000),
        /** Free when the goods cost at least this much. */
        freeFrom: z.number().min(0).optional(),
      }),
    )
    .max(5)
    .default([]),
  /** Where things are sent to, as two-letter codes. */
  countries: z
    .array(z.string().regex(/^[A-Z]{2}$/, "a country is two letters"))
    .max(250)
    .default([]),
  /** Stripe works out taxes, and takes the discount codes made there. */
  tax: z.boolean().default(false),
  codes: z.boolean().default(false),
  /** Who is told about a new order. */
  notify: z.array(z.string().max(200)).max(10).default([]),
});
export type StoreSettings = z.infer<typeof StoreSettings>;

/** Undefined for a site without a store. */
export function siteStore(doc: Pick<Document, "site">): StoreSettings | undefined {
  const raw = getRecord(doc.site.site?.settings ?? {}, STORE_SETTING);
  if (raw === undefined) return undefined;
  const read = StoreSettings.safeParse(raw);
  return read.success ? read.data : undefined;
}

/** How many of the smallest coin are one: 100 for dollars, 1 for yen. */
export function minorUnits(currency: string): number {
  // Stripe counts these in whole ones, whatever a table of currencies says.
  if (/^(BIF|CLP|DJF|GNF|JPY|KMF|KRW|MGA|PYG|RWF|UGX|VND|VUV|XAF|XOF|XPF)$/.test(currency))
    return 1;
  if (/^(BHD|JOD|KWD|OMR|TND)$/.test(currency)) return 1000;
  return 100;
}

export const toMinor = (amount: number, currency: string): number => {
  const units = minorUnits(currency);
  const minor = Math.round(amount * units);
  // Card companies take no more than two decimals of these.
  return units === 1000 ? Math.round(minor / 10) * 10 : minor;
};

export function formatMoney(minor: number, currency: string, lang = "en"): string {
  const amount = minor / minorUnits(currency);
  const digits = { style: "currency", currency } as const;
  try {
    return new Intl.NumberFormat(lang, digits).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export interface Variant {
  name: string;
  /** In the smallest coin. */
  price: number;
}

export interface Product {
  id: string;
  title: string;
  price: number;
  image: string;
  /** Empty for a product there is one kind of. */
  variants: Variant[];
  /** Nothing to send: a file, a ticket. */
  digital: boolean;
}

export const amountOf = (value: JsonValue | undefined): number | undefined => {
  const amount =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.trim().replace(",", "."))
        : Number.NaN;
  return Number.isFinite(amount) && amount >= 0 && amount < 10_000_000 ? amount : undefined;
};

/** One variant a line: "Large", or "Large | 25" when it has a price of its own. */
export function readVariants(text: JsonValue | undefined, price: number, currency: string) {
  const variants: Variant[] = [];
  if (typeof text !== "string") return variants;
  for (const line of text.split(/\r?\n/).slice(0, 100)) {
    const [name = "", own] = line.split("|").map((part) => part.trim());
    if (!name || variants.some((variant) => variant.name === name)) continue;
    const amount = amountOf(own);
    variants.push({ name, price: amount === undefined ? price : toMinor(amount, currency) });
  }
  return variants;
}

export function productOf(doc: Document, entry: Entry | undefined): Product | undefined {
  const store = siteStore(doc);
  if (!store || entry?.collectionId !== store.collection || entry.status !== "published")
    return undefined;
  const { currency } = store;
  const amount = amountOf(getRecord(entry.values, "price"));
  const price = amount === undefined ? undefined : toMinor(amount, currency);
  const variants = readVariants(getRecord(entry.values, "variants"), price ?? -1, currency);
  // Without a price it is only shown, not sold.
  const sold = variants.filter((variant) => variant.price >= 0);
  if (price === undefined && sold.length === 0) return undefined;
  const picture = getRecord(entry.values, "image");
  const image =
    typeof picture === "string"
      ? picture
      : typeof picture === "object" && picture !== null && !Array.isArray(picture)
        ? picture.src
        : "";
  return {
    id: entry.id,
    title: entryTitle(doc, entry),
    price: price ?? sold[0]!.price,
    image: typeof image === "string" ? image : "",
    variants: sold,
    digital: getRecord(entry.values, "digital") === true,
  };
}

/** Everything that is sold. */
export function siteProducts(doc: Document): Product[] {
  const store = siteStore(doc);
  if (!store || !collectionOf(doc, store.collection)) return [];
  return Object.values(doc.entries ?? {})
    .map((entry) => productOf(doc, entry))
    .filter((product) => product !== undefined)
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** The page that shows the cart, if the site has one. */
export function cartPage(doc: Document): string | undefined {
  const ids = new Set(
    Object.values(doc.nodes)
      .filter((node) => node.props[CART_LINES_ATTRIBUTE] !== undefined)
      .map(({ pageId }) => pageId),
  );
  return Object.values(doc.pages)
    .filter(({ id, path }) => ids.has(id) && !path.includes("["))
    .map(({ path }) => path)
    .sort()[0];
}
