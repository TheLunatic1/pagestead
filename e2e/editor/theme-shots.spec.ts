import { expect, test } from "@playwright/test";
import { openStudio, settled } from "./helpers.ts";

const SHOTS = "e2e/editor/screenshots/theme";

/** Pictures of every design-system surface, to look at; the behaviour is in theme.spec.ts. */
test("theme and classes surfaces", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await page.locator(".dv-tab", { hasText: "Theme" }).click();
  const panel = page.getByTestId("theme-panel");
  await expect(panel).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/01-empty.png` });
  await panel.getByRole("tab", { name: "Presets" }).click();
  await page.screenshot({ path: `${SHOTS}/02-presets.png` });
  await page.getByTestId("preset-fjord").click();
  await settled(page);
  await panel.getByRole("tab", { name: "Tokens" }).click();
  await page.screenshot({ path: `${SHOTS}/03-tokens.png` });
  await panel.screenshot({ path: `${SHOTS}/04-tokens-panel.png` });
  await page.getByTestId("token-section-kind:shadow").scrollIntoViewIfNeeded();
  await panel.screenshot({ path: `${SHOTS}/05-tokens-lower.png` });
  await page.getByTestId("token-value-shadow-md-open").click();
  // The popover fades in; a picture taken at once shows it half transparent.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/06-shadow.png` });
  await page.keyboard.press("Escape");
  await panel.getByRole("radio", { name: "Dark" }).click();
  await page.screenshot({ path: `${SHOTS}/07-dark.png` });
  await panel.getByRole("tab", { name: "Elements" }).click();
  await page.screenshot({ path: `${SHOTS}/08-elements.png` });
  await panel.getByRole("tab", { name: "Fonts" }).click();
  await page.screenshot({ path: `${SHOTS}/09-fonts.png` });
  await page.locator(".dv-tab", { hasText: "Classes" }).click();
  await page.getByTestId("class-new-name").fill("card");
  await page.getByTestId("class-create").click();
  await page.getByTestId("class-new-name").fill("btn");
  await page.getByTestId("class-create").click();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/10-classes.png` });
});
