import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

const dir = path.join(import.meta.dirname, "screenshots");
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(dir, `${name}.png`) });

async function breakpoint(page: Page, name: string, width: number) {
  await page.getByRole("radio", { name: new RegExp(name) }).click();
  await expect
    .poll(() =>
      canvas(page)
        .locator("html")
        .evaluate(() => window.innerWidth),
    )
    .toBe(width);
  await page.waitForTimeout(500);
}

test("screenshots of the Studio", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  await page
    .getByTestId("layer-row")
    .filter({ hasText: /^Section/ })
    .first()
    .click();
  await expect(page.getByTestId("inspector")).toContainText("Section");
  await page.waitForTimeout(600);
  await shot(page, "studio-desktop");

  await breakpoint(page, "Tablet", 768);
  await shot(page, "studio-tablet");

  await breakpoint(page, "Mobile", 390);
  await page.getByRole("tab", { name: "Sections" }).click();
  await page.waitForTimeout(800);
  await shot(page, "studio-mobile");

  // A selection with its label and floating toolbar.
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await page.getByRole("tab", { name: "Elements" }).click();
  const heading = frame.locator("h1");
  await heading.click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("floating-toolbar")).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, "studio-selection");

  // Editing text: the hint replaces the toolbar.
  await heading.dblclick();
  await expect(page.getByTestId("edit-hint")).toBeVisible();
  await page.waitForTimeout(200);
  await shot(page, "studio-text-edit");
  await page.keyboard.press("Escape");

  // A state preview: the button shown as hovered while the pointer is elsewhere.
  const button = frame.locator("section").first().getByText("Start free trial");
  await button.click();
  await page
    .getByRole("radiogroup", { name: "State" })
    .getByRole("radio", { name: ":hover", exact: true })
    .click();
  await page.getByTestId("css-new-property").fill("background-color");
  await page.getByTestId("css-new-value").fill("#1f8f4e");
  await page.getByTestId("css-add").click();
  await settled(page);
  await page.waitForTimeout(400);
  await shot(page, "studio-state-preview");

  // The library dialog, then "My library" with the saved item.
  await page.getByTestId("tb-more").click();
  await page.getByRole("menuitem", { name: /library/i }).click();
  await page.getByTestId("library-name").fill("Trial button");
  await page.getByTestId("library-category").fill("Buttons");
  await page.waitForTimeout(300);
  await shot(page, "studio-library-dialog");
  await page.getByTestId("library-save").click();
  await page
    .getByTestId("layer-row")
    .filter({ hasText: /^Section/ })
    .nth(1)
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to library…" }).click();
  await page.getByTestId("library-name").fill("Feature grid");
  await page.getByTestId("library-category").fill("Sections");
  await page.getByTestId("library-save").click();
  await page.getByRole("tab", { name: "My library" }).click();
  await expect(page.locator('[data-testid^="tile-mine-"]')).toHaveCount(2);
  await page.waitForTimeout(900);
  await shot(page, "studio-my-library");

  // A hidden built-in, shown again with its tag.
  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByTestId("tile-row").hover();
  await page.getByTestId("more-row").click();
  await page.getByRole("menuitem", { name: "Hide from this site" }).click();
  await page.getByTestId("add-show-hidden").click();
  await page.waitForTimeout(300);
  await shot(page, "studio-hidden-builtin");

  // The demo's honest "no versions here" note, and the Versions panel.
  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByTestId("save-version").click();
  await expect(page.getByTestId("version-demo")).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, "studio-versions-demo");
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: "Layers" }).click();
  await frame.locator("h1").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Control+k");
  await page.waitForTimeout(400);
  await shot(page, "studio-palette");
});
