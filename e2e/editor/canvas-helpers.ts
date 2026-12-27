import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Frame, type Locator, type Page } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

export { canvas, settled };

const SHOTS = path.join(import.meta.dirname, "..", "..", "test-results", "canvas-shots");

/** A picture of the Studio as it is now, mid-drag included: looked at, not compared. */
export async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/** The demo Studio on a small generated page: one flex row of four cards per 21 nodes. */
export async function open(
  page: Page,
  nodes = 42,
  placement: "free" | "layout" = "layout",
): Promise<void> {
  await openStudio(page, { query: `?stress=${nodes}`, placement });
}

export function frameOf(page: Page): Frame {
  const frame = page.frames().find((f) => f.url().includes("/_canvas/"));
  if (!frame) throw new Error("no canvas frame");
  return frame;
}

/** Something the canvas draws above the page, inside its shadow root. */
export const overlay = (page: Page, selector: string): Locator =>
  canvas(page).locator(`cms-overlay ${selector}`);

export const handle = (page: Page, name: string): Locator =>
  overlay(page, `[data-handle="${name}"]`);

export const selected = (page: Page): Locator => overlay(page, ".sel");

/** Paste HTML into the Studio as the system clipboard would deliver it. */
export async function paste(page: Page, html: string, text = ""): Promise<void> {
  await page.evaluate(
    ([h, t]) => {
      const data = new DataTransfer();
      if (h) data.setData("text/html", h);
      if (t) data.setData("text/plain", t);
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    },
    [html, text] as const,
  );
  await settled(page);
}

export async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("element has no box");
  return found;
}

export async function center(locator: Locator) {
  const b = await box(locator);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Press on `from`, move to `to` in steps, and stay there with the button down. */
export async function dragTo(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 12,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 5, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps });
  await page.waitForTimeout(150);
}

export async function drop(page: Page): Promise<void> {
  await page.mouse.up();
  // The drop crosses the frame boundary as a message before anything is pending.
  await page.waitForTimeout(150);
  await settled(page);
}

/** The node ids of an element's children in the frame, in order. */
export function childIds(locator: Locator): Promise<string[]> {
  return locator.evaluate((el) =>
    [...el.children].map((child) => (child as HTMLElement).dataset.n ?? ""),
  );
}

export const nodeId = (locator: Locator): Promise<string> =>
  locator.evaluate((el) => (el as HTMLElement).dataset.n ?? "");

export const css = (locator: Locator, property: string): Promise<string> =>
  locator.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);

export async function undo(page: Page): Promise<void> {
  await page.getByTestId("undo").click();
  await settled(page);
}

export async function selectedCount(page: Page): Promise<number> {
  return selected(page).count();
}

export { expect };

/** Screen pixels per page pixel: the Stage draws the frame scaled. */
export async function scaleOf(page: Page): Promise<number> {
  const outer = await box(page.getByTestId("canvas-frame"));
  const inner = await frameOf(page).evaluate(() => window.innerWidth);
  return outer.width / inner;
}

/**
 * What the page's stylesheets say for a node's own style, as written (unit included).
 * `media` picks the rules inside the block whose query contains it; "" is the base.
 */
export function authored(
  locator: Locator,
  property: string,
  where: { media?: string; state?: string } = {},
): Promise<string> {
  return locator.evaluate(
    (el, { property, media, state }) => {
      const id = (el as HTMLElement).dataset.n ?? "";
      let found = "";
      const visit = (rules: CSSRuleList, inMedia: string) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule) visit(rule.cssRules, rule.conditionText);
          else if (rule instanceof CSSStyleRule) {
            if (!rule.selectorText.includes(`"${id}"`)) continue;
            if (rule.selectorText.includes(":") !== (state !== "")) continue;
            if (state !== "" && !rule.selectorText.includes(state)) continue;
            if (media === "" ? inMedia !== "" : !inMedia.includes(media)) continue;
            const value = rule.style.getPropertyValue(property);
            if (value) found = value;
          }
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules, "");
      return found;
    },
    { property, media: where.media ?? "", state: where.state ?? "" },
  );
}

/** Drag a handle of the overlay by a distance given in page pixels. */
export async function dragHandle(
  page: Page,
  name: string,
  dx: number,
  dy: number,
  during?: () => Promise<void>,
): Promise<void> {
  const scale = await scaleOf(page);
  const from = await center(handle(page, name));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (dx * scale) / 2, from.y + (dy * scale) / 2, { steps: 4 });
  await page.mouse.move(from.x + dx * scale, from.y + dy * scale, { steps: 4 });
  await page.waitForTimeout(120);
  if (during) await during();
  await drop(page);
}

/** A row of the right-click menu by its label; the shortcut written beside it is not part of it. */
export const menuItem = (page: Page, label: string): Locator =>
  page
    .getByRole("menuitem")
    .filter({ hasText: new RegExp(`^${label}`) })
    .first();
