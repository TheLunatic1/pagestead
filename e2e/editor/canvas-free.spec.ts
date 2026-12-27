import { type Page, test } from "@playwright/test";
import {
  authored,
  box,
  canvas,
  css,
  dragTo,
  drop,
  expect,
  handle,
  menuItem,
  nodeId,
  open,
  overlay,
  paste,
  scaleOf,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

const FIXTURE = `
<div id="stage" style="min-height:320px;background:#f4f1ea">
  <div id="a" style="width:200px;height:80px;background:#c9d6ee">A</div>
  <div id="b" style="width:200px;height:80px;background:#d9e8cf">B</div>
</div>`;

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);

async function menu(page: Page, id: string, item: string): Promise<void> {
  const target = await box(el(page, id));
  // The bottom of the container, where no child is.
  const at = id === "stage" ? { x: target.x + 30, y: target.y + target.height - 20 } : null;
  if (at) await page.mouse.click(at.x, at.y, { button: "right" });
  else await el(page, id).click({ button: "right" });
  await menuItem(page, item).click();
  await page.waitForTimeout(150);
  await settled(page);
}

/** Press on a child and move it by a distance in page pixels; the button stays down. */
async function moveBy(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const scale = await scaleOf(page);
  const from = await box(el(page, id));
  const start = { x: from.x + 20 * scale, y: from.y + 20 * scale };
  await dragTo(page, start, { x: start.x + dx * scale, y: start.y + dy * scale });
}

async function fixture(page: Page, html = FIXTURE): Promise<void> {
  await open(page, 21);
  await paste(page, html);
  await page.keyboard.press("Escape");
  await menu(page, "stage", "Free position");
}

test("a container can be switched to free position and back, nothing jumps", async ({ page }) => {
  await open(page, 21);
  await paste(page, FIXTURE);
  await page.keyboard.press("Escape");
  const before = { a: await box(el(page, "a")), b: await box(el(page, "b")) };

  await menu(page, "stage", "Free position");
  expect(await css(el(page, "stage"), "display")).toBe("grid");
  const after = { a: await box(el(page, "a")), b: await box(el(page, "b")) };
  for (const key of ["a", "b"] as const) {
    expect(Math.abs(after[key].x - before[key].x)).toBeLessThan(1.5);
    expect(Math.abs(after[key].y - before[key].y)).toBeLessThan(1.5);
    expect(Math.abs(after[key].width - before[key].width)).toBeLessThan(1.5);
  }
  // Stored as a place in the grid with offsets, never as absolute coordinates.
  expect(await css(el(page, "b"), "position")).toBe("static");
  expect(await authored(el(page, "b"), "margin-top")).toBe("80px");
  expect(await authored(el(page, "b"), "grid-area")).not.toBe("");

  // One step: a single undo is the normal layout again.
  await undo(page);
  expect(await css(el(page, "stage"), "display")).toBe("block");
  expect(await authored(el(page, "b"), "margin-top")).toBe("");

  await menu(page, "stage", "Free position");
  await menu(page, "stage", "Back to normal layout");
  expect(await css(el(page, "stage"), "display")).toBe("block");
  expect(await authored(el(page, "b"), "margin-top")).toBe("");
  expect(await authored(el(page, "b"), "grid-area")).toBe("");
});

test("children are dragged anywhere, snap to their siblings and keep relative offsets", async ({
  page,
}) => {
  await fixture(page);
  const scale = await scaleOf(page);

  // Roughly under A's right edge: B's left edge snaps to it and a guide shows.
  await moveBy(page, "b", 203, 60);
  await expect(overlay(page, ".guide").first()).toBeVisible();
  await shot(page, "free-snap");
  await drop(page);
  const a = await box(el(page, "a"));
  let b = await box(el(page, "b"));
  expect(Math.abs(b.x - (a.x + a.width))).toBeLessThan(0.75);
  expect(Math.abs(b.y - (a.y + 140 * scale))).toBeLessThan(8 * scale);
  // The horizontal offset is a share of the container, so it follows a narrower screen.
  expect(await authored(el(page, "b"), "margin-left")).toMatch(/%$/);
  expect(await authored(el(page, "b"), "margin-top")).toMatch(/px$/);

  await undo(page);
  b = await box(el(page, "b"));
  expect(Math.abs(b.x - a.x)).toBeLessThan(1);

  // Far from everything nothing snaps: it lands where it was let go.
  await moveBy(page, "b", 337, 133);
  await expect(overlay(page, ".guide")).toHaveCount(0);
  await drop(page);
  b = await box(el(page, "b"));
  expect(Math.abs(b.x - (a.x + 337 * scale))).toBeLessThan(1.5);
  expect(Math.abs(b.y - (a.y + 213 * scale))).toBeLessThan(1.5);
});

test("overlap and overflow are marked at the breakpoint being edited", async ({ page }) => {
  await fixture(page, FIXTURE.replace('id="b" style="width:200px', 'id="b" style="width:700px'));
  await expect(overlay(page, ".warn")).toHaveCount(0);

  // On top of A.
  await moveBy(page, "b", 60, -50);
  await drop(page);
  await expect(overlay(page, '.warn[data-issue="overlap"]').first()).toBeVisible();
  // The marker sits inside the corner of the element it is about, beside the resize
  // handle on that corner, not on top of it.
  const marker = await box(overlay(page, `.warn[data-id="${await nodeId(el(page, "b"))}"]`));
  const corner = await box(handle(page, "resize:ne"));
  const apart =
    marker.x + marker.width <= corner.x ||
    corner.x + corner.width <= marker.x ||
    marker.y + marker.height <= corner.y ||
    corner.y + corner.height <= marker.y;
  expect(apart).toBe(true);
  const target = await box(el(page, "b"));
  expect(marker.x).toBeGreaterThanOrEqual(target.x);
  expect(marker.y).toBeGreaterThanOrEqual(target.y);
  await shot(page, "free-overlap");
  await undo(page);
  await expect(overlay(page, ".warn")).toHaveCount(0);

  // Fine on the desktop, but too wide for a tablet at that place: there it sticks out.
  await moveBy(page, "b", 200, 100);
  await drop(page);
  await expect(overlay(page, ".warn")).toHaveCount(0);
  await page.locator('[role=radiogroup][aria-label="Breakpoint"] [data-value="tablet"]').click();
  await expect(overlay(page, '.warn[data-issue="overflow"]').first()).toBeVisible();
  await shot(page, "free-overflow-tablet");
  // The marker puts it right, here only and as one step.
  const wide = await box(el(page, "b"));
  await overlay(page, '.warn[data-issue="overflow"]').first().click();
  await expect(overlay(page, ".warn")).toHaveCount(0);
  await undo(page);
  await expect(overlay(page, '.warn[data-issue="overflow"]').first()).toBeVisible();
  expect((await box(el(page, "b"))).x).toBeCloseTo(wide.x, 0);
  // On a phone it is stacked, and fits.
  await page.locator('[role=radiogroup][aria-label="Breakpoint"] [data-value="mobile"]').click();
  await expect(overlay(page, ".warn")).toHaveCount(0);
});
