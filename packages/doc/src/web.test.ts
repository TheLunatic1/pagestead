import { emptyDocument, type JsonValue } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  cleanSiteUrl,
  movedRedirects,
  type Redirect,
  redirectFor,
  redirectPath,
  redirectProblem,
  siteRedirects,
  xmlText,
} from "./web.ts";

const withSettings = (settings: Record<string, JsonValue>) => {
  const doc = emptyDocument();
  return { ...doc, site: { site: { ...doc.site.site!, settings } } };
};

test("a site's address is an origin and nothing else", () => {
  expect(cleanSiteUrl(" https://Example.com/ ")).toBe("https://example.com");
  expect(cleanSiteUrl("http://localhost:8080")).toBe("http://localhost:8080");
  for (const bad of ["example.com", "https://a.b/c", "javascript:alert(1)", "https://u:p@a.b", ""])
    expect(cleanSiteUrl(bad), bad).toBeUndefined();
});

describe("redirects", () => {
  test("what cannot be a redirect is named", () => {
    const ok: Redirect[] = [
      { from: "/old", to: "/new" },
      { from: "/old", to: "https://example.com/x?y=1#z" },
      { from: "/blog/*", to: "/news/*" },
      { from: "/blog/*", to: "/news" },
      { from: "/caf\u00e9", to: "/" },
    ];
    for (const redirect of ok) expect(redirectProblem(redirect), redirect.from).toBeUndefined();
    const bad: Redirect[] = [
      { from: "old", to: "/new" },
      { from: "/old", to: "new" },
      { from: "/old", to: "//evil.example" },
      { from: "/old", to: "/\\evil.example" },
      { from: "/old", to: "javascript:alert(1)" },
      { from: "/old", to: "/new\r\nSet-Cookie: a=b" },
      { from: "/_api/site", to: "/new" },
      { from: "/a*b", to: "/new" },
      { from: "/old", to: "/new/*" },
      { from: "/a/*", to: "/a/b/*" },
      { from: "/a/*", to: "/a/b" },
      { from: "/a", to: "/a" },
    ];
    for (const redirect of bad)
      expect(redirectProblem(redirect), JSON.stringify(redirect)).toBeTypeOf("string");
  });

  test("settings can hold anything; what is not a redirect is dropped", () => {
    expect(siteRedirects(withSettings({ redirects: "x" }))).toEqual([]);
    expect(
      siteRedirects(
        withSettings({
          redirects: [null, 1, { from: "/a" }, { from: "/a", to: "/b", temporary: "yes" }],
        }),
      ),
    ).toEqual([{ from: "/a", to: "/b" }]);
  });

  test("the closest one wins, and a pattern keeps the rest of the address", () => {
    const list: Redirect[] = [
      { from: "/*", to: "https://old.example/*" },
      { from: "/blog/*", to: "/news/*" },
      { from: "/blog/first", to: "/about", temporary: true },
    ];
    expect(redirectFor(list, "/blog/first")).toEqual({ to: "/about", temporary: true });
    expect(redirectFor(list, "/blog/a/b c")).toEqual({ to: "/news/a/b%20c", temporary: false });
    expect(redirectFor(list, "/x")?.to).toBe("https://old.example/x");
    expect(redirectFor(list.slice(1), "/blog")).toBeUndefined();
  });

  test("whatever a visitor types, a redirect within the site stays within the site", async () => {
    const list: Redirect[] = [{ from: "/go/*", to: "/*" }];
    await fc.assert(
      fc.property(fc.string({ unit: "binary" }), (rest) => {
        const to = redirectFor(list, `/go/${rest}`)?.to;
        expect(new URL(to ?? "/", "https://site.example").origin).toBe("https://site.example");
      }),
    );
  });

  test("moving twice leads straight to the end, and moving back leaves nothing behind", () => {
    const once = movedRedirects([], "/a", "/b");
    const twice = movedRedirects(once, "/b", "/c");
    expect(twice).toEqual([
      { from: "/a", to: "/c" },
      { from: "/b", to: "/c" },
    ]);
    expect(movedRedirects(once, "/b", "/a")).toEqual([{ from: "/b", to: "/a" }]);
  });

  test("a page for entries moves as everything below it", () => {
    expect(redirectPath("/blog/[slug]")).toBe("/blog/*");
    expect(redirectPath("/about")).toBe("/about");
    expect(redirectPath("/blog/[slug]/more")).toBeUndefined();
  });
});

test("XML text holds nothing that could end it", () => {
  expect(xmlText("a<b>&\"'\u0000\u0008c")).toBe("a&lt;b&gt;&amp;&quot;&#39;c");
});
