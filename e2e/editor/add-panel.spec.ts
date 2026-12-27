import { expect, type Page, test } from "@playwright/test";
import { canvas, nodeCount, openStudio, settled } from "./helpers.ts";

/** The Add panel and the "New site" flow, in the in-page demo. */

const panel = (page: Page) => page.getByTestId("add-panel");

/** Pictures for a person to look at, beside the library's other screenshots. */
const shot = (name: string) =>
  `${process.env.LIBRARY_OUT ?? "e2e/.library-out"}/studio/${name}.png`;

async function openTab(page: Page, name: "Elements" | "Sections" | "My library") {
  await panel(page).getByRole("tab", { name, exact: true }).click();
}

async function menuOf(page: Page, id: string, entry: string) {
  await page.getByTestId(`tile-${id}`).hover();
  await page.getByTestId(`more-${id}`).click();
  await page.getByRole("menuitem", { name: entry }).click();
}

test.beforeEach(async ({ page }) => {
  await openStudio(page, { fresh: true });
});

test("categories narrow a tab, and search looks through every one", async ({ page }) => {
  await openTab(page, "Sections");
  await expect(page.getByTestId("add-hero-split")).toBeAttached();
  await expect(page.getByTestId("add-pricing-cards")).toBeAttached();

  await page.getByTestId("add-group-hero").click();
  await expect(page.getByTestId("add-hero-split")).toBeVisible();
  await expect(page.getByTestId("add-pricing-cards")).toHaveCount(0);

  await page.getByTestId("add-group-all").click();
  await page.getByTestId("add-panel-search").fill("pricing");
  await expect(page.getByTestId("add-pricing-cards")).toBeVisible();
  await expect(page.getByTestId("add-hero-split")).toHaveCount(0);

  await page.getByTestId("add-panel-search").fill("zzzz nothing");
  await expect(page.getByTestId("add-empty")).toBeVisible();
});

test("a click adds the item, which then leads the recently used", async ({ page }) => {
  const before = await nodeCount(page);
  await page.getByTestId("add-heading").click();
  await settled(page);
  expect(await nodeCount(page)).toBeGreaterThan(before);
  await expect(page.getByTestId("recent-heading")).toBeVisible();

  // One undo takes the whole item back out.
  await page.keyboard.press("Control+z");
  await settled(page);
  expect(await nodeCount(page)).toBe(before);
});

test("a pinned item stays at the top across a reload", async ({ page }) => {
  await menuOf(page, "paragraph", "Pin to the top");
  await expect(page.getByTestId("pinned-paragraph")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("pinned-paragraph")).toBeVisible();

  await page.getByTestId("tile-pinned-paragraph").hover();
  await page.getByTestId("more-pinned-paragraph").click();
  await page.getByRole("menuitem", { name: "Unpin" }).click();
  await expect(page.getByTestId("pinned-paragraph")).toHaveCount(0);
});

test("the variant picker changes what a tile adds", async ({ page }) => {
  await page.getByTestId("add-panel-search").fill("button");
  await expect(page.getByTestId("add-button-primary")).toBeVisible();
  await page.getByTestId("variants-button").click();
  await expect(page.getByTestId("variant-picker-button")).toBeVisible();
  await page.screenshot({ path: shot("variant-picker") });
  await page.getByTestId("variant-style-ghost").click();
  await page.getByTestId("variant-size-large").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("add-button-ghost-lg")).toBeVisible();
  await expect(page.getByTestId("add-button-primary")).toHaveCount(0);

  const before = await nodeCount(page);
  await page.getByTestId("add-button-ghost-lg").click();
  await settled(page);
  expect(await nodeCount(page)).toBeGreaterThan(before);
});

test("with an empty container selected, a click adds inside it", async ({ page }) => {
  await page.getByTestId("add-panel-search").fill("container");
  await page.getByTestId("add-container").click();
  await settled(page);
  // The new container is the selection, and it has nothing in it yet.
  const selected = canvas(page).locator("[data-n]:not(body)").filter({ hasText: /^$/ }).last();
  await expect(selected).toBeAttached();
  const id = await selected.getAttribute("data-n");

  await page.getByTestId("add-panel-search").fill("paragraph");
  await page.getByTestId("add-paragraph").click();
  await settled(page);
  await expect(canvas(page).locator(`[data-n="${id}"] > p`)).toHaveCount(1);
});

test("a built-in item can be hidden from the site and brought back", async ({ page }) => {
  await menuOf(page, "paragraph", "Hide from this site");
  await expect(page.getByTestId("add-paragraph")).toHaveCount(0);
  await expect(page.getByTestId("add-hidden-bar")).toBeVisible();
  await page.getByTestId("add-restore").click();
  await expect(page.getByTestId("add-paragraph")).toBeAttached();
});

test("own categories can be made, renamed, reordered and removed", async ({ page }) => {
  await openTab(page, "My library");
  await page.getByTestId("add-manage-categories").click();
  const dialog = page.getByTestId("library-categories-dialog");
  await expect(dialog).toBeVisible();

  for (const name of ["Brand", "Campaigns"]) {
    await page.getByTestId("category-new-name").fill(name);
    await page.getByTestId("category-new-add").click();
    await expect(page.getByTestId(`category-${name}`)).toBeVisible();
  }
  const order = () =>
    dialog
      .locator(".category-row")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")));
  expect(await order()).toEqual(["category-Brand", "category-Campaigns"]);

  await page.getByTestId("category-up-Campaigns").click();
  await expect.poll(order).toEqual(["category-Campaigns", "category-Brand"]);

  await page.getByTestId("category-rename-Brand").click();
  await page.getByTestId("category-rename-input").fill("Identity");
  await page.getByTestId("category-rename-save").click();
  await expect(page.getByTestId("category-Identity")).toBeVisible();
  await expect(page.getByTestId("category-Brand")).toHaveCount(0);

  await page.getByTestId("category-remove-Campaigns").click();
  await expect(page.getByTestId("category-Campaigns")).toHaveCount(0);
  await page.getByTestId("library-categories-done").click();
  await expect(dialog).toHaveCount(0);

  // The order is the site's, not the browser tab's: it is there after a reload.
  await page.reload();
  await openTab(page, "My library");
  await expect(page.getByTestId("add-group-identity")).toBeVisible();
});

test("thumbnails are drawn only near the part of the list in view", async ({ page }) => {
  await openTab(page, "Sections");
  const list = page.getByTestId("add-list");
  const tiles = await list.locator(".add-tile").count();
  expect(tiles).toBeGreaterThanOrEqual(100);
  const drawn = () => list.locator(".thumb-page").count();
  await expect.poll(drawn).toBeGreaterThan(0);
  expect(await drawn()).toBeLessThan(tiles / 2);

  await panel(page).screenshot({ path: shot("add-sections") });
  const last = list.locator(".add-tile").last();
  await expect(last.locator(".thumb-page")).toHaveCount(0);
  const started = Date.now();
  await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(last.locator(".thumb-page")).toHaveCount(1);
  expect(Date.now() - started).toBeLessThan(3000);
  // What was scrolled away is let go again.
  await expect.poll(drawn).toBeLessThan(tiles / 2);
  await expect(list.locator(".add-tile").first().locator(".thumb-page")).toHaveCount(0);
});

test("a tile keeps its place and size when its thumbnail is drawn", async ({ page }) => {
  for (const tab of ["Sections", "Elements"] as const) {
    await openTab(page, tab);
    // By its class as well: one of the elements is itself called "list".
    const list = page.locator('.panel-body[data-testid="add-list"]');
    const tiles = list.locator(".add-tile");
    await expect(tiles.first().locator(".thumb-page")).toHaveCount(1);
    // Where every tile is in the list, and how big: it must not depend on what is drawn.
    const boxes = () =>
      tiles.evaluateAll((all) =>
        all.map((tile) => {
          const box = (tile as HTMLElement).getBoundingClientRect();
          const top = box.top + (tile.closest(".panel-body")?.scrollTop ?? 0);
          return `${tile.getAttribute("data-testid")} ${Math.round(top)} ${Math.round(box.height)}`;
        }),
      );
    const last = tiles.last();
    await expect(last.locator(".thumb-page")).toHaveCount(0);
    const before = await boxes();
    expect(before.length).toBeGreaterThan(20);

    // Down the whole list a screen at a time, so every thumbnail is drawn at least once.
    const steps = await list.evaluate((el) => Math.ceil(el.scrollHeight / el.clientHeight));
    for (let step = 1; step <= steps; step++) {
      await list.evaluate((el) => el.scrollBy(0, el.clientHeight));
      await page.waitForTimeout(120);
      expect(await boxes(), `${tab}, screen ${step}`).toEqual(before);
    }
    await expect(last.locator(".thumb-page")).toHaveCount(1);
    expect(await boxes()).toEqual(before);
    await list.evaluate((el) => el.scrollTo(0, 0));
  }
});

test("New site starts the demo again from a template", async ({ page }) => {
  await page.getByTestId("open-new-site").click();
  const dialog = page.getByTestId("new-site-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("new-site-create")).toBeDisabled();
  await expect(page.getByTestId("template-blank")).toHaveAttribute("aria-checked", "true");
  for (const id of ["saas", "agency", "portfolio", "blog", "restaurant", "links", "docs", "store"])
    await expect(page.getByTestId(`template-${id}`)).toBeVisible();
  // The preview is the template's own home page, drawn live.
  await expect(page.getByTestId("template-restaurant").locator("h1")).toHaveText(
    "Open fire, short menu, long evenings",
  );

  await page.getByTestId("new-site-name").fill("Corner Kitchen");
  await page.getByTestId("template-restaurant").click();
  await dialog.screenshot({ path: shot("new-site") });
  await page.getByTestId("new-site-create").click();

  await expect(canvas(page).locator("h1")).toHaveText("Open fire, short menu, long evenings", {
    timeout: 30_000,
  });
  await expect(dialog).toHaveCount(0);
});

test("New site can start blank", async ({ page }) => {
  await page.getByTestId("open-new-site").click();
  await page.getByTestId("new-site-name").fill("Empty one");
  await page.getByTestId("new-site-create").click();
  await expect(page.getByTestId("new-site-dialog")).toHaveCount(0, { timeout: 30_000 });
  // An empty body has no height, so it is there without being visible.
  await expect(canvas(page).locator("body[data-n]")).toBeAttached({ timeout: 30_000 });
  await expect(canvas(page).locator("body[data-n] > *")).toHaveCount(0);
});
