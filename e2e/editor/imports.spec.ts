import { readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

/** A marketplace of our own: the list as a site gives it, and the pack the website offers. */
const LISTED = [
  { slug: "tilt-card", title: "Tilt card", values: { kind: "pack", source: "/tilt.zip" } },
  { slug: "bakery", title: "Bakery", values: { kind: "template", source: "/bakery.zip" } },
];
let site: EngineSite;
let market: Server;
test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  market = createServer((request, response) => {
    if (request.url === "/_content/listings.json")
      response.end(JSON.stringify({ entries: LISTED }));
    else if (request.url === "/tilt.zip")
      response.end(readFileSync("website/public/market/tilt-card.zip"));
    else response.writeHead(404).end();
  });
  await new Promise<void>((done) => market.listen(0, "127.0.0.1", done));
  site = await startEngine({
    CMS_MARKET_URL: `http://127.0.0.1:${(market.address() as AddressInfo).port}`,
    CMS_ALLOW_PRIVATE_HOOKS: "1",
  });
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});
test.afterEach(() => {
  market?.close();
  return site?.stop();
});

const WXR = `<?xml version="1.0"?><rss xmlns:wp="w"><channel><title>Old blog</title>
<wp:wxr_version>1.2</wp:wxr_version><wp:base_blog_url>https://old.example</wp:base_blog_url>
<item><title>First words</title><link>https://old.example/first/</link><dc:creator>anna</dc:creator>
<content:encoded><![CDATA[<p>It <strong>began</strong> here.</p>]]></content:encoded>
<wp:post_name>first</wp:post_name><wp:post_date>2020-02-03 10:00:00</wp:post_date>
<wp:status>publish</wp:status><wp:post_type>post</wp:post_type></item>
<item><title>Contact</title><link>https://old.example/contact/</link>
<content:encoded><![CDATA[<h2>Write to us</h2>]]></content:encoded><wp:post_name>contact</wp:post_name>
<wp:status>publish</wp:status><wp:post_type>page</wp:post_type></item></channel></rss>`;

test("a WordPress blog moves in", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-wordpress").click();
  await page
    .getByTestId("wordpress-file-input")
    .setInputFiles({ name: "old.xml", mimeType: "text/xml", buffer: Buffer.from(WXR) });
  await expect(page.getByTestId("wordpress-found")).toContainText("Old blog: 1 posts, 1 pages");
  await page.screenshot({ path: "test-results/canvas-shots/wordpress.png" });
  await page.getByTestId("wordpress-start").click();
  await expect(page.getByTestId("wordpress-report")).toContainText("1 posts, 1 pages");
  await page.getByTestId("wordpress-close").click();
  await expect(page.getByTestId("entry-first")).toBeVisible();

  const visitor = await page.context().newPage();
  await visitor.goto(new URL("/first", site.url).href);
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("First words");
  await expect(visitor.getByText("It began here.")).toBeVisible();
  await visitor.goto(new URL("/contact", site.url).href);
  await expect(visitor.getByRole("heading", { level: 2 })).toHaveText("Write to us");
  await visitor.screenshot({ path: "test-results/canvas-shots/wordpress-page.png" });
});

test("a block goes into a pack and comes out of one, and a site into a template", async ({
  page,
}) => {
  await canvas(page).locator("body[data-n] h1").click({ button: "right" });
  await page.getByRole("menuitem", { name: /library/i }).click();
  await page.getByTestId("library-name").fill("Big words");
  await page.getByTestId("library-save").click();
  await page.getByTestId("add-packs").click();
  await page.getByRole("tab", { name: "Share" }).click();
  await page.getByTestId("pack-name").fill("My blocks");
  await page.getByText("Big words", { exact: true }).last().click();
  await page.screenshot({ path: "test-results/canvas-shots/packs-share.png" });
  const made = page.waitForEvent("download");
  await page.getByTestId("pack-make").click();
  const pack = await made;
  expect(pack.suggestedFilename()).toBe("my-blocks.zip");
  const zip = {
    name: "p.zip",
    mimeType: "application/zip",
    buffer: readFileSync(await pack.path()),
  };
  const shared = page.waitForEvent("download");
  await page.getByTestId("template-download").click();
  const template = readFileSync(await (await shared).path());

  // The site has that block already, and it is not the pack's to replace.
  await page.getByRole("tab", { name: "Get a pack" }).click();
  await page.getByTestId("pack-file-input").setInputFiles(zip);
  await expect(page.getByTestId("pack-found")).toContainText("Blocks: Big words");
  await expect(page.getByTestId("pack-install")).toBeDisabled();
  await page.screenshot({ path: "test-results/canvas-shots/packs-get.png" });
  await page.keyboard.press("Escape");

  await page.getByTestId("open-new-site").click();
  await page.getByTestId("template-from").click();
  await page.getByTestId("new-site-name").fill("Second");
  await page
    .getByTestId("new-site-file-input")
    .setInputFiles({ name: "t.zip", mimeType: "application/zip", buffer: template });
  await page.screenshot({ path: "test-results/canvas-shots/new-site-from.png" });
  await page.getByTestId("new-site-create").click();
  await expect(page).toHaveURL(/site=second/);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });

  // Without the block, the pack brings it back.
  rmSync(join(dirname(site.dir), "second", "library"), { recursive: true });
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-packs").click();
  await page.getByRole("tab", { name: "Installed" }).click();
  await expect(page.getByText("No packs yet.", { exact: false })).toBeVisible();
  await page.getByRole("tab", { name: "Get a pack" }).click();
  await page.getByTestId("pack-file-input").setInputFiles(zip);
  await page.getByTestId("pack-install").click();
  await expect(page.getByTestId("pack-my-blocks")).toBeVisible();
  await page.getByTestId("pack-remove-my-blocks").click();
  await page.getByTestId("pack-remove-confirm").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No packs yet.", { exact: false })).toBeVisible();
});

test("a pack is chosen in the marketplace, looked at and installed; a template starts a site", async ({
  page,
}) => {
  await page.getByTestId("add-packs").click();
  await expect(page.getByTestId("market-tilt-card")).toBeVisible();
  await page.screenshot({ path: "test-results/canvas-shots/market.png" });
  await page.getByTestId("market-search").fill("bake");
  await expect(page.getByTestId("market-tilt-card")).toHaveCount(0);
  await page.getByTestId("market-search").fill("");
  await page.getByTestId("market-get-tilt-card").click();
  await expect(page.getByTestId("pack-found")).toContainText("code/components/TiltCard.tsx");
  await page.getByTestId("pack-install").click();
  await expect(page.getByTestId("pack-tilt-card")).toBeVisible();
  // Its code came from somebody else, so it waits.
  expect(readFileSync(join(site.dir, ".cms", "held.json"), "utf8")).toContain("TiltCard.tsx");

  await page.getByRole("tab", { name: "Marketplace" }).click();
  await page.getByTestId("market-get-bakery").click();
  await expect(page.getByTestId("new-site-url")).toHaveValue(/\/bakery\.zip$/);
});
