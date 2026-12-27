import { z } from "zod";
import { fetchOutside } from "./fetch-outside.ts";

/**
 * The marketplace: a public list of packs and templates, kept as the open collection
 * `listings` of the product's website (`website/`). Nothing is asked of it until somebody opens
 * it in the Studio, and what is installed from it goes through the same doors as any other
 * pack or template: looked at first, its code held.
 *
 * `CMS_MARKET_URL` names another site with such a collection; empty turns it off.
 */
export const MARKET_URL = "https://pagestead.nratlabs.com";
const MAX_LIST_BYTES = 2 * 1024 * 1024;
const FRESH_MS = 5 * 60_000;

export class MarketError extends Error {}

const text = (max: number) => z.string().trim().max(max);
const Listing = z.object({
  slug: z.string().min(1),
  url: z.string().nullish(),
  title: text(80).min(1),
  values: z.object({
    kind: z.enum(["pack", "template"]),
    source: text(500).min(1),
    summary: text(300).nullish(),
    author: text(80).nullish(),
    picture: z.object({ src: z.string() }).nullish(),
  }),
});

export interface MarketItem {
  id: string;
  name: string;
  kind: "pack" | "template";
  /** Where its files are: a Git repository or a zip. */
  source: string;
  summary?: string;
  author?: string;
  picture?: string;
  page?: string;
}

/** An address on the web, seen from the marketplace. Anything else a listing says is dropped. */
function webAddress(value: string | null | undefined, base: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The listings that can be read. One that cannot must not hide the others. */
export function readListings(raw: unknown, base: string): MarketItem[] {
  const list = z.object({ entries: z.array(z.unknown()) }).safeParse(raw);
  if (!list.success) throw new MarketError("The marketplace answered something unexpected.");
  return list.data.entries.flatMap((entry) => {
    const parsed = Listing.safeParse(entry);
    if (!parsed.success) return [];
    const { slug, title, url, values } = parsed.data;
    const source = webAddress(values.source, base);
    if (!source) return [];
    const picture = webAddress(values.picture?.src, base);
    const page = webAddress(url, base);
    return [
      {
        id: slug,
        name: title,
        kind: values.kind,
        source,
        ...(values.summary ? { summary: values.summary } : {}),
        ...(values.author ? { author: values.author } : {}),
        ...(picture ? { picture } : {}),
        ...(page ? { page } : {}),
      },
    ];
  });
}

export class Market {
  #kept: { at: number; items: MarketItem[] } | undefined;

  constructor(
    readonly base = (process.env.CMS_MARKET_URL ?? MARKET_URL).trim(),
    readonly get: (address: string, maxBytes: number) => Promise<Uint8Array> = fetchOutside,
  ) {}

  async list(): Promise<MarketItem[]> {
    if (this.base === "") throw new MarketError("The marketplace is turned off on this server.");
    if (this.#kept && Date.now() - this.#kept.at < FRESH_MS) return this.#kept.items;
    let raw: unknown;
    try {
      const address = new URL("/_content/listings.json", this.base).href;
      raw = JSON.parse(new TextDecoder().decode(await this.get(address, MAX_LIST_BYTES)));
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new MarketError(`The marketplace cannot be reached: ${why}`);
    }
    const items = readListings(raw, this.base);
    this.#kept = { at: Date.now(), items };
    return items;
  }
}
