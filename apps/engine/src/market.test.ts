import { describe, expect, it } from "vitest";
import { Market, MarketError, readListings } from "./market.ts";

const base = "https://market.example";
const listing = (values: object, slug = "wheel") => ({ id: "e1", slug, title: "Wheel", values });

describe("marketplace listings", () => {
  it("reads what is listed, with whole addresses", () => {
    const [item] = readListings(
      {
        entries: [
          {
            ...listing({
              kind: "pack",
              source: "/market/w.zip",
              picture: { src: "/uploads/w.webp" },
            }),
            url: "/marketplace/wheel",
          },
        ],
      },
      base,
    );
    expect(item).toEqual({
      id: "wheel",
      name: "Wheel",
      kind: "pack",
      source: `${base}/market/w.zip`,
      picture: `${base}/uploads/w.webp`,
      page: `${base}/marketplace/wheel`,
    });
  });

  it("leaves out what cannot be used, and keeps the rest", () => {
    const items = readListings(
      {
        entries: [
          listing({ kind: "pack", source: "javascript:alert(1)" }),
          listing({ kind: "virus", source: "https://a.example/x.zip" }),
          null,
          listing({ kind: "template", source: "https://a.example/x.git", picture: null }, "ok"),
        ],
      },
      base,
    );
    expect(items.map(({ id }) => id)).toEqual(["ok"]);
    expect(() => readListings("<html>", base)).toThrow(MarketError);
  });

  it("asks once in a while, says why it failed, and can be off", async () => {
    let asked = 0;
    const market = new Market(base, async (address) => {
      asked++;
      expect(address).toBe(`${base}/_content/listings.json`);
      return new TextEncoder().encode('{"entries":[]}');
    });
    await market.list();
    await market.list();
    expect(asked).toBe(1);
    const down = new Market(base, () => Promise.reject(new Error("it answered 503")));
    await expect(down.list()).rejects.toThrow("cannot be reached: it answered 503");
    await expect(new Market("").list()).rejects.toThrow("turned off");
  });
});
