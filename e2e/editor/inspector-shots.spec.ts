import { expect, type Page, test } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

const shot = (name: string) => `e2e/editor/screenshots/inspector-${name}.png`;

async function section(page: Page, name: string) {
  const box = page.getByTestId(`section-${name}`);
  await box.scrollIntoViewIfNeeded();
  return box;
}

/** Each section at realistic content, simple view and advanced drawer, for review by eye. */
test("screenshots of every Inspector section", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const hero = frame.locator("section").first();
  await hero.click({ position: { x: 6, y: 6 } });
  await expect(page.getByTestId("inspector")).toHaveAttribute("data-node", /.+/);

  // Give every section something to show.
  await page.getByTestId("style-display").getByRole("radio", { name: "grid" }).click();
  await page.getByTestId("track-more-column").click();
  await page.getByTestId("track-more-column").click();
  await page.getByTestId("track-more-column").click();
  await page.getByTestId("layer-add-linear").click();
  await page.getByTestId("shadow-add").click();
  await page.getByTestId("transition-add").click();
  await page.getByTestId("style-position").getByRole("radio", { name: "relative" }).click();
  await settled(page);
  await page.getByTestId("inspector").screenshot({ path: shot("panel") });

  for (const name of [
    "layout",
    "spacing",
    "size",
    "position",
    "typography",
    "background",
    "border",
    "effects",
  ]) {
    const box = await section(page, name);
    await box.screenshot({ path: shot(name) });
    await page.getByTestId(`advanced-${name}`).click();
    await expect(page.getByTestId(`drawer-${name}`)).toBeVisible();
    await box.scrollIntoViewIfNeeded();
    await box.screenshot({ path: shot(`${name}-advanced`) });
    await page.getByTestId(`advanced-${name}`).click();
  }
  await (await section(page, "settings")).screenshot({ path: shot("settings") });
  await (await section(page, "css")).screenshot({ path: shot("css-list") });
  await page.getByTestId("section-css").getByRole("radio", { name: "Text" }).click();
  await (await section(page, "css")).screenshot({ path: shot("css-text") });

  // The color picker, over the panel.
  await (await section(page, "typography")).scrollIntoViewIfNeeded();
  await page.locator('.ui-color:has([data-testid="style-color"]) .ui-color__swatch').click();
  await expect(page.getByTestId("color-picker")).toBeVisible();
  await page.screenshot({
    path: shot("color-picker"),
    clip: { x: 1000, y: 0, width: 600, height: 1000 },
  });
});
