import { expect, type Page, test } from "@playwright/test";
import { openStudio, settled } from "./helpers.ts";

/**
 * The in-page demo keeps its undo and redo steps beside its document, so a reload does
 * not forget them. The edits here are to the site's name, in Site settings.
 */
const HISTORY_KEY = "cms.demo.history.v1";

async function rename(page: Page, name: string): Promise<void> {
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-site-name").fill(name);
  // Leaving the field commits it; then the dialog closes.
  await page.getByTestId("settings-done").click();
  await expect(page.getByTestId("site-settings")).toHaveCount(0);
  await settled(page);
}

async function siteName(page: Page): Promise<string> {
  await page.getByTestId("open-settings").click();
  const name = await page.getByTestId("settings-site-name").inputValue();
  await page.getByTestId("settings-done").click();
  await expect(page.getByTestId("site-settings")).toHaveCount(0);
  return name;
}

/** How many undo and redo steps are in the browser's storage right now. */
const saved = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const history = raw ? JSON.parse(raw).history : undefined;
    return history ? [history.undo.length, history.redo.length] : null;
  }, HISTORY_KEY);

async function reload(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId("layers-panel").getByTestId("layer-row").first()).toBeVisible();
}

test("undo and redo survive a reload of the demo", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const undo = page.getByTestId("undo");
  const redo = page.getByTestId("redo");
  await expect(undo).toBeDisabled();
  const original = await siteName(page);

  await rename(page, "One");
  await rename(page, "Two");
  await undo.click();
  await settled(page);
  expect(await siteName(page)).toBe("One");

  // The steps are written with the document; a reload starts from both.
  await expect.poll(() => saved(page)).toEqual([1, 1]);
  await reload(page);
  expect(await siteName(page)).toBe("One");
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();

  await redo.click();
  await settled(page);
  expect(await siteName(page)).toBe("Two");
  await expect(redo).toBeDisabled();
  await undo.click();
  await undo.click();
  await settled(page);
  expect(await siteName(page)).toBe(original);
  await expect(undo).toBeDisabled();

  // And once more: what was undone after the reload can be redone after the next one.
  await expect.poll(() => saved(page)).toEqual([0, 2]);
  await reload(page);
  await expect(undo).toBeDisabled();
  await redo.click();
  await redo.click();
  await settled(page);
  expect(await siteName(page)).toBe("Two");
  await expect(redo).toBeDisabled();
});

test("steps saved for another document are not used", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await rename(page, "One");
  await expect.poll(() => saved(page)).toEqual([1, 0]);
  // As if a save had been cut short between the document and its steps.
  await page.evaluate((key) => {
    const raw = JSON.parse(localStorage.getItem(key) ?? "{}");
    localStorage.setItem(key, JSON.stringify({ ...raw, of: "0:0" }));
  }, HISTORY_KEY);
  await reload(page);
  expect(await siteName(page)).toBe("One");
  await expect(page.getByTestId("undo")).toBeDisabled();
  await expect(page.getByTestId("redo")).toBeDisabled();
});
