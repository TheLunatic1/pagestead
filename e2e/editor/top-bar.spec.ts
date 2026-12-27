import { expect, test } from "@playwright/test";

/** The window decides how wide the Studio is. A top bar that does not fit pushes panels out of it. */
for (const width of [1100, 1280, 1366, 1440, 1536, 1920])
  test(`everything in the top bar can be reached in a window ${width} px wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/?demo");
    await expect(page.getByTestId("save-version")).toBeVisible({ timeout: 30_000 });
    for (const id of ["ask-ai", "preview-open", "open-palette", "open-settings", "save-version"]) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x, id).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, id).toBeLessThanOrEqual(width);
    }
    // Longer words than the demo's, as with an Engine and in other languages.
    await page.locator(".top-conn").evaluate((element) => {
      element.textContent = "Verbindung wird hergestellt";
    });
    const [studio, bar] = await page.evaluate(() =>
      [".studio", ".topbar"].map((name) => document.querySelector(name)!.scrollWidth),
    );
    expect(studio).toBeLessThanOrEqual(width);
    expect(bar).toBeLessThanOrEqual(width);
  });
