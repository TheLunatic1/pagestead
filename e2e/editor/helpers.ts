import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";

export const canvas = (page: Page): FrameLocator =>
  page.frameLocator('[data-testid="canvas-frame"]');

/** Which way drops work when the Studio opens. Call it before the page is loaded. */
export async function usePlacement(page: Page, mode: "free" | "layout"): Promise<void> {
  await page.addInitScript((mode) => {
    try {
      localStorage.getItem("cms.placement") ?? localStorage.setItem("cms.placement", mode);
    } catch {
      // The canvas frame is sandboxed and has no storage.
    }
  }, mode);
}

/** Open the Studio on the demo transport and wait until the canvas has drawn the page. */
export async function openStudio(
  page: Page,
  options: {
    fresh?: boolean;
    query?: string;
    /** "layout": drops take a place in the layout, which is what most specs are about. */
    placement?: "free" | "layout";
  } = {},
) {
  await usePlacement(page, options.placement ?? "layout");
  const url = `/${options.query ?? ""}`;
  await page.goto(url);
  if (options.fresh) {
    await page.evaluate(() => localStorage.clear());
    await page.goto(url);
  }
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("layers-panel").getByTestId("layer-row").first()).toBeVisible();
}

/**
 * The middle of an element, once it has stopped moving. Scrolling a list of the Add panel
 * draws the thumbnails that came into view, and each takes its real height as it is
 * drawn: a point measured before that is over another tile by the time the mouse goes
 * down. A person presses what they see, so the box has to be the same on three looks.
 */
export async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  await locator.scrollIntoViewIfNeeded();
  const read = async () => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("element has no box");
    return box;
  };
  let box = await read();
  let same = 0;
  await expect(async () => {
    await locator.page().waitForTimeout(50);
    const next = await read();
    same = next.x === box.x && next.y === box.y && next.height === box.height ? same + 1 : 0;
    box = next;
    expect(same).toBeGreaterThanOrEqual(2);
  }).toPass({ intervals: [0] });
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

type Spot = { x: number; y: number };

/** A real mouse drag: press, move in steps (so the app sees a drag, not a jump), release. */
export async function drag(page: Page, from: Spot, to: Spot, steps = 14) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps });
  // Let the canvas draw the indicator for the final position before releasing.
  await page.waitForTimeout(120);
  await page.mouse.up();
}

export function computedStyle(locator: Locator, property: string): Promise<string> {
  return locator.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

export function nodeCount(page: Page): Promise<number> {
  return page
    .getByTestId("stat-nodes")
    .innerText()
    .then((text) => Number(text));
}

/** Wait until every edit has been confirmed by the document server. */
export async function settled(page: Page) {
  await expect(page.getByTestId("stat-pending")).toHaveText("0");
}
