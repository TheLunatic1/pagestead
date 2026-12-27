import { expect, type Page, test } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

async function openClasses(page: Page) {
  await openStudio(page, { fresh: true });
  await page.locator(".dv-tab", { hasText: "Classes" }).click();
  await expect(page.getByTestId("classes-panel")).toBeVisible();
}

async function create(page: Page, name: string) {
  await page.getByTestId("class-new-name").fill(name);
  await page.getByTestId("class-create").click();
  await settled(page);
  await expect(page.getByTestId(`class-row-${name}`)).toBeVisible();
}

const rows = (page: Page) =>
  page
    .getByTestId("class-list")
    .locator('[data-testid^="class-row-"]')
    .evaluateAll((items) =>
      items
        .map((item) => item.getAttribute("data-testid")?.slice("class-row-".length) ?? "")
        // Only the classes this spec makes: the demo site has some of its own.
        .filter((name) => name.startsWith("t-")),
    );

async function menu(page: Page, name: string, item: string | RegExp) {
  await page.getByTestId(`class-menu-${name}`).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Select the first heading on the canvas and give it a class from the panel. */
async function addToHeading(page: Page, name: string) {
  await page.getByTestId("element-class-add").click();
  await page.getByRole("option", { name: `.${name}`, exact: true }).click();
  await settled(page);
  await expect(page.getByTestId(`element-class-${name}`)).toBeVisible();
}

test("classes are created, renamed, duplicated and reordered", async ({ page }) => {
  await openClasses(page);
  await create(page, "t-card");
  await create(page, "t-btn");
  // Until someone orders them by hand, classes are in name order.
  expect(await rows(page)).toEqual(["t-btn", "t-card"]);

  await menu(page, "t-btn", "Rename…");
  await page.getByTestId("class-rename-input").fill("t-button");
  await page.getByTestId("class-rename-confirm").click();
  await settled(page);
  await expect(page.getByTestId("class-row-t-button")).toBeVisible();

  await menu(page, "t-card", "Duplicate");
  await settled(page);
  // The copy sits right after the original, where it overrides it and nothing else.
  expect(await rows(page)).toEqual(["t-button", "t-card", "t-card-copy"]);

  await page.getByTestId("class-grip-t-card").dragTo(page.getByTestId("class-row-t-button"));
  await settled(page);
  expect(await rows(page)).toEqual(["t-card", "t-button", "t-card-copy"]);

  await menu(page, "t-card-copy", "Delete…");
  await expect(page.getByTestId("class-delete-confirm")).toHaveText("Delete");
  await page.getByTestId("class-delete-confirm").click();
  await settled(page);
  await expect(page.getByTestId("class-row-t-card-copy")).toHaveCount(0);
});

test("an element's classes are added, ordered and found again from the list", async ({ page }) => {
  await openClasses(page);
  await create(page, "t-one");
  await create(page, "t-two");
  await expect(page.getByTestId("class-count-t-one")).toHaveText("Not used");

  const heading = canvas(page).locator("h1").first();
  await heading.click();
  await addToHeading(page, "t-one");
  await addToHeading(page, "t-two");
  await expect(page.getByTestId("class-count-t-one")).toHaveText("Used by 1");
  const classOrder = () =>
    heading.evaluate((el) => [...el.classList].filter((name) => name.startsWith("t-")));
  expect(await classOrder()).toEqual(["t-one", "t-two"]);

  // Drop on the left half of the first chip: the dragged class now comes first.
  const first = page.getByTestId("element-class-t-one");
  const box = await first.boundingBox();
  if (!box) throw new Error("no chip");
  await page
    .getByTestId("element-class-t-two")
    .dragTo(first, { targetPosition: { x: 3, y: box.height / 2 } });
  await settled(page);
  expect(await classOrder()).toEqual(["t-two", "t-one"]);

  // Selecting something else, then asking the list who uses the class, selects the heading.
  await canvas(page).locator("p").first().click();
  await expect(page.getByTestId("element-class-t-one")).toHaveCount(0);
  await page.getByTestId("class-select-t-one").click();
  await expect(page.getByTestId("element-class-t-one")).toBeVisible();
});

test("deleting a class in use takes it off its elements, and undo puts it back", async ({
  page,
}) => {
  await openClasses(page);
  await create(page, "t-used");
  const heading = canvas(page).locator("h1").first();
  await heading.click();
  await addToHeading(page, "t-used");
  await expect(heading).toHaveClass(/t-used/);

  await menu(page, "t-used", "Delete…");
  await expect(page.getByTestId("class-delete-confirm")).toContainText("Take it off 1");
  await page.getByTestId("class-delete-confirm").click();
  await settled(page);
  await expect(page.getByTestId("class-row-t-used")).toHaveCount(0);
  await expect(heading).not.toHaveClass(/t-used/);

  await page.getByTestId("undo").click();
  await settled(page);
  await expect(page.getByTestId("class-row-t-used")).toBeVisible();
  await expect(heading).toHaveClass(/t-used/);
});
