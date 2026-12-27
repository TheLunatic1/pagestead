import { existsSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, settled, usePlacement } from "./helpers.ts";

/** The images of a site: added once, described once, and used from there. On a real Engine. */

let site: EngineSite | undefined;
test.afterEach(() => {
  site?.stop();
  site = undefined;
});

const svg = (color: string, label: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300"><rect width="400" height="300" fill="${color}"/><circle cx="320" cy="60" r="40" fill="#fff"/><text x="20" y="280" font-size="40">${label}</text></svg>`,
  );

const openImages = async (page: Page) => {
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-images").click();
  await expect(page.getByTestId("media-dialog")).toBeVisible();
};

test("images are uploaded, described, found, used and deleted from one place", async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  await usePlacement(page, "layout");
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("main > h1")).toBeVisible({ timeout: 30_000 });

  await openImages(page);
  await page.getByTestId("media-file").setInputFiles([
    { name: "Harbour.svg", mimeType: "image/svg+xml", buffer: svg("#2563eb", "Harbour") },
    { name: "Forest.svg", mimeType: "image/svg+xml", buffer: svg("#15803d", "Forest") },
  ]);
  await expect(page.getByTestId("media-grid").locator("li")).toHaveCount(2);
  await page.getByTestId("media-search").fill("harb");
  await expect(page.getByTestId("media-grid").locator("li")).toHaveCount(1);
  await page.getByTestId("media-harbour.svg").click();
  await expect(page.getByTestId("media-details")).toContainText("400 × 300");
  await expect(page.getByTestId("media-details")).toContainText("Not used anywhere yet.");
  await page.getByTestId("media-alt").fill("Boats in the harbour");
  await page.getByTestId("media-alt").press("Enter");
  const focus = page.getByTestId("media-focus");
  const box = (await focus.boundingBox())!;
  await focus.click({ position: { x: box.width * 0.8, y: box.height * 0.2 } });
  await expect(page.getByTestId("media-focus-reset")).toBeVisible();
  await page.keyboard.press("Escape");

  // An image element takes it from the library, with what it shows.
  await page.getByTestId("add-group-media").click();
  await page.getByTestId("tile-image").click();
  await settled(page);
  await page.getByTestId("tb-image").click();
  await page.getByTestId("tb-images").click();
  await expect(page.getByTestId("media-use")).toBeDisabled();
  await page.getByTestId("media-harbour.svg").click();
  await page.getByTestId("media-use").click();
  await settled(page);
  const image = canvas(page).locator('img[src="/uploads/harbour.svg"]');
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((el) => getComputedStyle(el).objectPosition))
    .toMatch(/^(79|80|81)% (19|20|21)%$/);

  await openImages(page);
  await page.getByTestId("media-harbour.svg").click();
  await expect(page.getByTestId("media-uses").locator("li")).toHaveCount(1);
  await page.screenshot({ path: "e2e/editor/screenshots/images.png" });
  await page.getByTestId("media-delete").click();
  await expect(page.getByTestId("media-delete-dialog")).toContainText("1 place");
  await page.getByTestId("media-delete-dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByTestId("media-forest.svg").click();
  await page.getByTestId("media-delete").click();
  await page.getByTestId("media-delete-dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("media-grid").locator("li")).toHaveCount(1);
  expect(existsSync(path.join(site.dir, "public/uploads/forest.svg"))).toBe(false);
});
