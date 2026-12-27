import { expect, type Page, test } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

const SHOTS = "e2e/editor/screenshots/shell";
const rows = (page: Page) => page.getByTestId("pages-panel").getByTestId("page-row");
const paths = (page: Page) =>
  rows(page).evaluateAll((list) => list.map((row) => (row as HTMLElement).dataset.path));
const pick = async (page: Page, path: string, item: string) => {
  await page.getByTestId(`page-menu-${path}`).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const create = async (page: Page, title: string, path?: string) => {
  await page.getByTestId("pages-new").click();
  await page.getByTestId("pages-new-title").fill(title);
  if (path) await page.getByTestId("pages-new-path").fill(path);
  await page.getByTestId("pages-new-create").click();
  await settled(page);
};

test.beforeEach(async ({ page }) => {
  await openStudio(page, { fresh: true });
  await page.getByRole("tab", { name: "Pages" }).click();
  await expect(page.getByTestId("pages-panel")).toBeVisible();
});

test("pages: create, a tree by path, validation, duplicate, open", async ({ page }) => {
  expect(await paths(page)).toEqual(["/"]);

  // A blank page; the path follows the title until it is typed by hand.
  await page.getByTestId("pages-new").click();
  await page.getByTestId("pages-new-title").fill("About us");
  await expect(page.getByTestId("pages-new-path")).toHaveValue("/about-us");
  await page.getByTestId("pages-new-create").click();
  await settled(page);
  expect(await paths(page)).toEqual(["/", "/about-us"]);
  // The new page is the one on the stage.
  await expect(page.getByTestId("page-select")).toContainText("About us");
  await expect(page.locator('[data-testid="page-row"][data-path="/about-us"]')).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(canvas(page).locator("h1")).toHaveCount(0);

  // A path in use, and one that is not a path, are refused before anything is sent.
  await page.getByTestId("pages-new").click();
  await page.getByTestId("pages-new-title").fill("Again");
  await page.getByTestId("pages-new-path").fill("/About-Us");
  await expect(page.getByTestId("pages-new-error")).toContainText("already at this path");
  await expect(page.getByTestId("pages-new-create")).toBeDisabled();
  await page.getByTestId("pages-new-path").fill("/bad path?");
  await expect(page.getByTestId("pages-new-error")).toContainText("cannot be used");
  await page.screenshot({ path: `${SHOTS}/pages-new.png` });
  // Under another page: the tree shows it there.
  await page.getByTestId("pages-new-path").fill("/about-us/team");
  await expect(page.getByTestId("pages-new-error")).toHaveCount(0);
  await page.getByTestId("pages-new-create").click();
  await settled(page);
  await expect(
    page.locator('[data-testid="page-row"][data-path="/about-us/team"]'),
  ).toHaveAttribute("data-parent", "/about-us");

  // A copy of the home page, from the form.
  await page.getByTestId("pages-new").click();
  await page.getByTestId("pages-new-title").fill("Landing");
  await page.getByTestId("pages-new-from").click();
  await page.getByRole("option", { name: "A copy of Home" }).click();
  await page.getByTestId("pages-new-create").click();
  await settled(page);
  await expect(page.getByTestId("page-select")).toContainText("Landing");
  await expect(canvas(page).locator("h1").first()).toContainText("Plan the work");

  // And from the row's menu; one undo takes the whole copy away.
  const before = await page.getByTestId("stat-nodes").innerText();
  await pick(page, "/", "Duplicate");
  await settled(page);
  expect(await paths(page)).toContain("/home-copy");
  expect(await page.getByTestId("stat-nodes").innerText()).not.toBe(before);
  await page.getByTestId("undo").click();
  await settled(page);
  expect(await paths(page)).not.toContain("/home-copy");
  expect(await page.getByTestId("stat-nodes").innerText()).toBe(before);

  // A click on a row opens that page.
  await page.getByTestId("page-open-/").click();
  await expect(page.getByTestId("page-select")).toContainText("Home");
  await page.screenshot({ path: `${SHOTS}/pages-panel.png` });
});

test("pages: reorder by menu and by drag, set as home, delete with one undo", async ({ page }) => {
  await create(page, "About");
  await create(page, "Contact");
  await create(page, "Pricing");
  expect(await paths(page)).toEqual(["/", "/about", "/contact", "/pricing"]);

  await pick(page, "/pricing", "Move up");
  await settled(page);
  expect(await paths(page)).toEqual(["/", "/about", "/pricing", "/contact"]);
  await page.getByTestId("undo").click();
  await settled(page);
  expect(await paths(page)).toEqual(["/", "/about", "/contact", "/pricing"]);

  // Drag the last row above the second.
  const from = (await page
    .locator('[data-testid="page-row"][data-path="/pricing"]')
    .boundingBox())!;
  const to = (await page.locator('[data-testid="page-row"][data-path="/about"]').boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y - 10, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + 3, { steps: 6 });
  await page.mouse.up();
  await settled(page);
  expect(await paths(page)).toEqual(["/", "/pricing", "/about", "/contact"]);
  // The order is part of the document: a reload keeps it.
  await page.reload();
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: "Pages" }).click();
  expect(await paths(page)).toEqual(["/", "/pricing", "/about", "/contact"]);

  // Set as home: the two pages trade addresses, in one step.
  await pick(page, "/about", "Set as home page");
  await settled(page);
  const afterHome = await paths(page);
  expect(afterHome).toContain("/");
  expect(afterHome).toContain("/about");
  await expect(page.locator('[data-testid="page-row"][data-path="/"]')).toContainText("About");
  await expect(page.locator('[data-testid="page-row"][data-path="/about"]')).toContainText("Home");
  await page.getByTestId("undo").click();
  await settled(page);
  await expect(page.locator('[data-testid="page-row"][data-path="/"]')).toContainText("Home");

  // Delete asks first, and says what goes.
  await page.getByTestId("page-open-/contact").click();
  await expect(page.getByTestId("page-select")).toContainText("Contact");
  await pick(page, "/contact", "Delete…");
  const dialog = page.getByTestId("page-delete-dialog");
  await expect(dialog).toContainText("/contact");
  await page.screenshot({ path: `${SHOTS}/page-delete.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await paths(page)).toContain("/contact");
  await pick(page, "/contact", "Delete…");
  await page.getByTestId("page-delete-confirm").click();
  await settled(page);
  expect(await paths(page)).not.toContain("/contact");
  // The stage moved to a page that exists.
  await expect(page.getByTestId("page-select")).not.toContainText("Contact");
  await expect(canvas(page).locator("body[data-n]")).toBeVisible();
  // One undo brings the page back, and the stage follows the change to it.
  await page.getByTestId("undo").click();
  await settled(page);
  expect(await paths(page)).toContain("/contact");
  await expect(page.getByTestId("page-select")).toContainText("Contact");
  // Redo removes it again and leaves the stage on a real page.
  await page.getByTestId("redo").click();
  await settled(page);
  expect(await paths(page)).not.toContain("/contact");
  await expect(page.getByTestId("page-select")).not.toContainText("Contact");
});

test("pages: undo follows the work across pages", async ({ page }) => {
  await create(page, "About");
  // Change something on the home page, then look at another page and undo.
  await page.getByTestId("page-open-/").click();
  const heading = canvas(page).locator("h1").first();
  await heading.click();
  await page.keyboard.press("Delete");
  await settled(page);
  await expect(canvas(page).locator("h1")).toHaveCount(0);
  await page.getByTestId("page-open-/about").click();
  await expect(page.getByTestId("page-select")).toContainText("About");
  await page.getByTestId("undo").click();
  await settled(page);
  // The undone change was on the home page: that is where the Studio goes, so it is seen.
  await expect(page.getByTestId("page-select")).toContainText("Home");
  await expect(canvas(page).locator("h1")).toHaveCount(1);
});

test("page settings: one save, one undo step, and the published page carries them", async ({
  page,
}) => {
  await create(page, "About");
  await page.getByTestId("page-settings-/about").click();
  const dialog = page.getByTestId("page-settings");
  await expect(dialog).toBeVisible();
  await page.getByTestId("page-settings-title").fill("About Acme");
  await page.getByTestId("page-settings-path").fill("/");
  await expect(page.getByTestId("page-settings-path-error")).toContainText("already at this path");
  await expect(page.getByTestId("page-settings-save")).toBeDisabled();
  await page.getByTestId("page-settings-path").fill("/company");
  await page.getByTestId("page-settings-lang").fill("fr");
  await page.getByTestId("page-settings-description").fill("Who we are and why.");
  await page.getByTestId("page-settings-canonical").fill("https://example.com/company");
  await page.getByTestId("page-settings-noindex").click();
  await page.getByTestId("page-settings-image").fill("https://example.com/share.png");
  await page.getByTestId("page-settings-head").fill('<meta name="theme-color" content="#123456">');
  await page.getByTestId("page-settings-css").fill("body { outline: 3px solid rgb(4, 5, 6); }");
  await page.screenshot({ path: `${SHOTS}/page-settings.png` });
  await page.getByTestId("page-settings-save").click();
  await expect(dialog).toHaveCount(0);
  await settled(page);

  const row = page.locator('[data-testid="page-row"][data-path="/company"]');
  await expect(row).toContainText("About Acme");
  await expect(row.getByLabel("Hidden from search engines")).toBeVisible();
  // The page CSS is on the canvas at once.
  await expect
    .poll(() =>
      canvas(page)
        .locator("body")
        .evaluate((el) => getComputedStyle(el).outlineColor),
    )
    .toBe("rgb(4, 5, 6)");

  // The published rendering has every one of them.
  await page.getByTestId("preview-open").click();
  const published = page.frameLocator('[data-testid="preview-frame"]');
  await expect(published.locator("html")).toHaveAttribute("lang", "fr");
  const head = (selector: string, attribute: string) =>
    published.locator(`head ${selector}`).first().getAttribute(attribute);
  expect(
    await published
      .locator("title")
      .innerText({ timeout: 5000 })
      .catch(() => null),
  ).not.toBe("");
  expect(await published.locator("html").evaluate(() => document.title)).toBe("About Acme");
  expect(await head('meta[name="description"]', "content")).toBe("Who we are and why.");
  expect(await head('link[rel="canonical"]', "href")).toBe("https://example.com/company");
  expect(await head('meta[name="robots"]', "content")).toBe("noindex");
  expect(await head('meta[property="og:image"]', "content")).toBe("https://example.com/share.png");
  expect(await head('meta[name="twitter:card"]', "content")).toBe("summary_large_image");
  expect(await head('meta[name="theme-color"]', "content")).toBe("#123456");
  expect(await published.locator("body").evaluate((el) => getComputedStyle(el).outlineColor)).toBe(
    "rgb(4, 5, 6)",
  );
  await page.getByTestId("preview-close").click();

  // Everything the dialog saved is one step.
  await page.getByTestId("undo").click();
  await settled(page);
  const back = page.locator('[data-testid="page-row"][data-path="/about"]');
  await expect(back).toContainText("About");
  await expect(back.getByLabel("Hidden from search engines")).toHaveCount(0);
  await expect(row).toHaveCount(0);
});

test("pages: the 404 page and the favicon setting", async ({ page }) => {
  await page.getByTestId("pages-add-404").click();
  await settled(page);
  expect(await paths(page)).toContain("/404");
  await expect(page.getByTestId("pages-add-404")).toHaveCount(0);
  await expect(canvas(page).locator("h1")).toHaveText("Page not found");
  // Heading, text and link arrive as one step.
  await page.getByTestId("undo").click();
  await settled(page);
  expect(await paths(page)).not.toContain("/404");
  await expect(page.getByTestId("pages-add-404")).toBeVisible();

  await page.getByTestId("open-settings").click();
  const favicon = page.getByTestId("settings-favicon");
  await favicon.scrollIntoViewIfNeeded();
  await favicon.fill("/favicon.svg");
  await favicon.press("Enter");
  await page.screenshot({ path: `${SHOTS}/settings-favicon.png` });
  await page.getByTestId("settings-done").click();
  await settled(page);
  await page.getByTestId("preview-open").click();
  const published = page.frameLocator('[data-testid="preview-frame"]');
  await expect(published.locator('head link[rel="icon"]')).toHaveAttribute("href", "/favicon.svg");
});
