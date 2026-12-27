import { type Page, test } from "@playwright/test";
import {
  authored,
  box,
  canvas,
  css,
  dragHandle,
  expect,
  handle,
  menuItem,
  open,
  overlay,
  paste,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

const FIXTURE = `
<div id="px" style="width:300px;height:120px;padding:20px;margin:24px;border-radius:8px;background:#dde3f0">px</div>
<div id="pct" style="width:50%;height:6rem;background:#e6efe0">percent and rem</div>
<div id="row" style="display:flex;gap:16px;padding:16px;background:#f4f1ea">
  <div id="r1" style="width:120px;height:60px;background:#cfd8ea"></div>
  <div id="r2" style="width:120px;height:60px;background:#cfd8ea"></div>
  <div id="r3" style="width:120px;height:60px;background:#cfd8ea"></div>
</div>`;

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);
const near = (value: string, expected: number, tolerance = 2) =>
  expect(Math.abs(Number.parseFloat(value) - expected)).toBeLessThanOrEqual(tolerance);

async function fixture(page: Page, id: string, html = FIXTURE): Promise<void> {
  await open(page, 21);
  await paste(page, html);
  await el(page, id).click({ position: { x: 6, y: 6 } });
  await expect(handle(page, "resize:se").or(handle(page, "resize:s")).first()).toBeVisible();
}

/** The resize handles on show, by name, in a fixed order. */
async function handles(page: Page): Promise<string[]> {
  const names = await overlay(page, '[data-handle^="resize:"]').evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLElement).dataset.handle?.slice("resize:".length) ?? ""),
  );
  return names.sort();
}

const right = (rect: { x: number; width: number }) => rect.x + rect.width;
const bottom = (rect: { y: number; height: number }) => rect.y + rect.height;

test("a block in the flow has the handles that do what they show, as one step", async ({
  page,
}) => {
  await fixture(page, "px");
  // Its left and top edges are held by the flow: a handle there could only grow the far side.
  expect(await handles(page)).toEqual(["e", "s", "se"]);

  await dragHandle(page, "resize:e", 100, 0, async () => {
    await expect(overlay(page, ".size")).toContainText("440 × 160");
    // The page itself already shows the size, before anything is saved.
    near(await css(el(page, "px"), "width"), 400);
    await shot(page, "resize-east");
  });
  near(await authored(el(page, "px"), "width"), 400);
  expect(await authored(el(page, "px"), "width")).toMatch(/px$/);
  expect(await authored(el(page, "px"), "height")).toBe("120px");

  // A corner changes both, and one undo takes both back.
  await dragHandle(page, "resize:se", 50, 30);
  near(await authored(el(page, "px"), "width"), 450);
  near(await authored(el(page, "px"), "height"), 150);
  await undo(page);
  near(await authored(el(page, "px"), "width"), 400);
  expect(await authored(el(page, "px"), "height")).toBe("120px");
});

test("a centred block grows on both sides, a right-aligned one from its left", async ({ page }) => {
  await fixture(
    page,
    "mid",
    `<div id="mid" style="width:300px;height:80px;margin:0 auto;background:#dde3f0">centred</div>
<div id="end" style="width:300px;height:80px;margin-left:auto;background:#e6efe0">right</div>`,
  );
  expect(await handles(page)).toEqual(["e", "s", "se", "sw", "w"]);
  const mid = await box(el(page, "mid"));
  // Both edges move, so the edge under the pointer follows it: half the growth each side.
  await dragHandle(page, "resize:w", -30, 0);
  near(await authored(el(page, "mid"), "width"), 360);
  const wider = await box(el(page, "mid"));
  const scale = wider.width / 360;
  near(String(wider.x), mid.x - 30 * scale);
  near(String(right(wider)), right(mid) + 30 * scale);
  await dragHandle(page, "resize:e", 20, 0);
  near(await authored(el(page, "mid"), "width"), 400);

  await el(page, "end").click({ position: { x: 6, y: 6 } });
  // Its right edge is the held one: the east handle could not move it.
  await expect.poll(() => handles(page)).toEqual(["s", "sw", "w"]);
  const end = await box(el(page, "end"));
  await dragHandle(page, "resize:w", -40, 0);
  near(await authored(el(page, "end"), "width"), 340);
  const after = await box(el(page, "end"));
  near(String(right(after)), right(end), 1);
  near(String(after.x), end.x - 40 * scale);
});

test("a positioned element resizes from every edge, the opposite edge stays put", async ({
  page,
}) => {
  await fixture(
    page,
    "abs",
    `<div id="rel" style="position:relative;height:320px;background:#f4f1ea">
  <div id="abs" style="position:absolute;left:100px;top:60px;width:200px;height:100px;background:#c9d6ee">abs</div>
</div>`,
  );
  expect(await handles(page)).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
  const before = await box(el(page, "abs"));

  await dragHandle(page, "resize:w", -40, 0, async () => {
    // Live, before anything is saved: the left edge is under the pointer.
    near(await css(el(page, "abs"), "left"), 60);
    near(await css(el(page, "abs"), "width"), 240);
  });
  near(await authored(el(page, "abs"), "width"), 240);
  near(await authored(el(page, "abs"), "left"), 60);
  near(String(right(await box(el(page, "abs")))), right(before), 1);
  // The size and the offset are one step.
  await undo(page);
  expect(await authored(el(page, "abs"), "width")).toBe("200px");
  expect(await authored(el(page, "abs"), "left")).toBe("100px");

  await dragHandle(page, "resize:n", 0, -20);
  near(await authored(el(page, "abs"), "height"), 120);
  near(await authored(el(page, "abs"), "top"), 40);
  near(String(bottom(await box(el(page, "abs")))), bottom(before), 1);

  await dragHandle(page, "resize:nw", 30, 10);
  near(await authored(el(page, "abs"), "width"), 170);
  near(await authored(el(page, "abs"), "left"), 130);
  near(await authored(el(page, "abs"), "height"), 110);
  near(await authored(el(page, "abs"), "top"), 50);
  const after = await box(el(page, "abs"));
  near(String(right(after)), right(before), 1);
  near(String(bottom(after)), bottom(before), 1);

  // The far handles leave the offset alone.
  await dragHandle(page, "resize:e", 25, 0);
  near(await authored(el(page, "abs"), "width"), 195);
  near(await authored(el(page, "abs"), "left"), 130);
});

test("in a free-position container the left and top handles move the offset too", async ({
  page,
}) => {
  await open(page, 21);
  await paste(
    page,
    `<div id="stage" style="min-height:320px;background:#f4f1ea">
  <div id="a" style="width:200px;height:80px;background:#c9d6ee">A</div>
  <div id="b" style="width:200px;height:80px;background:#d9e8cf">B</div>
</div>`,
  );
  await page.keyboard.press("Escape");
  const stage = await box(el(page, "stage"));
  await page.mouse.click(stage.x + 30, stage.y + stage.height - 20, { button: "right" });
  await menuItem(page, "Free position").click();
  await page.waitForTimeout(150);
  await settled(page);

  await el(page, "b").click({ position: { x: 6, y: 6 } });
  await expect(handle(page, "resize:nw")).toBeVisible();
  expect(await handles(page)).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
  expect(await authored(el(page, "b"), "margin-top")).toBe("80px");
  const before = await box(el(page, "b"));

  await dragHandle(page, "resize:n", 0, -30);
  near(await authored(el(page, "b"), "height"), 110);
  near(await authored(el(page, "b"), "margin-top"), 50);
  near(String(bottom(await box(el(page, "b")))), bottom(before), 1);

  await dragHandle(page, "resize:w", 40, 0);
  near(await authored(el(page, "b"), "width"), 160);
  // Across, a free container keeps offsets as a share of its width.
  expect(await authored(el(page, "b"), "margin-left")).toMatch(/%$/);
  near(await css(el(page, "b"), "margin-left"), 40);
  near(String(right(await box(el(page, "b")))), right(before), 1);
  // Still a place in the grid with offsets, never absolute coordinates.
  expect(await css(el(page, "b"), "position")).toBe("static");

  await undo(page);
  near(await authored(el(page, "b"), "width"), 200);
  near(await css(el(page, "b"), "margin-left"), 0, 0.5);
});

test("Shift keeps the proportions", async ({ page }) => {
  await fixture(page, "px");
  await page.keyboard.down("Shift");
  await dragHandle(page, "resize:se", 150, 0, () => shot(page, "resize-shift"));
  await page.keyboard.up("Shift");
  near(await authored(el(page, "px"), "width"), 450);
  // The box that is seen keeps its shape: padding included.
  const now = await el(page, "px").evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width / rect.height;
  });
  near(String(now), 340 / 160, 0.03);
});

test("a resize keeps the unit the value was written in", async ({ page }) => {
  await fixture(page, "pct");
  const parent = Number.parseFloat(await css(canvas(page).locator("body"), "width"));
  await dragHandle(page, "resize:e", parent * 0.1, 0);
  const width = await authored(el(page, "pct"), "width");
  expect(width).toMatch(/%$/);
  near(width, 60, 1);
  await dragHandle(page, "resize:s", 0, 32);
  const height = await authored(el(page, "pct"), "height");
  expect(height).toMatch(/rem$/);
  near(height, 8, 0.2);
});

test("a resize is written for the breakpoint and the state being edited", async ({ page }) => {
  await fixture(page, "px");
  await page.locator('[role=radiogroup][aria-label="Breakpoint"] [data-value="tablet"]').click();
  await el(page, "px").click({ position: { x: 6, y: 6 } });
  await dragHandle(page, "resize:s", 0, 40);
  near(await authored(el(page, "px"), "height", { media: "991" }), 160);
  expect(await authored(el(page, "px"), "height")).toBe("120px");

  await page.locator('[role=radiogroup][aria-label="Breakpoint"] [data-value="base"]').click();
  await el(page, "px").click({ position: { x: 6, y: 6 } });
  await page.locator('[role=radiogroup][aria-label="State"] [data-value=":hover"]').click();
  await dragHandle(page, "resize:s", 0, 60);
  // The page shows the state being edited; back on "None" the base value is untouched.
  near(await css(el(page, "px"), "height"), 180);
  await page.locator('[role=radiogroup][aria-label="State"] [data-value=""]').click();
  await expect.poll(() => css(el(page, "px"), "height")).toBe("120px");
  await undo(page);
  await page.locator('[role=radiogroup][aria-label="State"] [data-value=":hover"]').click();
  await expect.poll(() => css(el(page, "px"), "height")).toBe("120px");
});

test("padding, margin, gap and corner radius are dragged on the page", async ({ page }) => {
  await fixture(page, "px");

  await dragHandle(page, "padding:top", 0, 20, async () => {
    await expect(overlay(page, ".blabel")).toContainText("40");
    await shot(page, "spacing-padding");
  });
  expect(await authored(el(page, "px"), "padding-top")).toBe("40px");
  expect(await authored(el(page, "px"), "padding-bottom")).toBe("20px");

  await dragHandle(page, "margin:bottom", 0, 16, () => shot(page, "spacing-margin"));
  expect(await authored(el(page, "px"), "margin-bottom")).toBe("40px");

  // Alt moves all four sides together, as one step.
  await page.keyboard.down("Alt");
  await dragHandle(page, "padding:left", 10, 0);
  await page.keyboard.up("Alt");
  expect(await authored(el(page, "px"), "padding-left")).toBe("30px");
  expect(await authored(el(page, "px"), "padding-right")).toBe("30px");
  await undo(page);
  expect(await authored(el(page, "px"), "padding-left")).toBe("20px");
  expect(await authored(el(page, "px"), "padding-right")).toBe("20px");

  // Spacing handles show while the pointer is over the element.
  await el(page, "px").hover();
  await dragHandle(page, "radius:tl", 20, 20, async () => {
    await shot(page, "spacing-radius");
  });
  const radius = Number.parseFloat(await css(el(page, "px"), "border-top-left-radius"));
  expect(radius).toBeGreaterThan(8);
  expect(await css(el(page, "px"), "border-bottom-right-radius")).toBe(`${radius}px`);

  await el(page, "row").click({ position: { x: 4, y: 4 } });
  await el(page, "row").hover({ position: { x: 6, y: 6 } });
  await expect(handle(page, "gap:both:x")).not.toHaveCount(0);
  const before = await box(el(page, "r2"));
  await dragHandle(page, "gap:both:x", 24, 0, async () => {
    await expect(overlay(page, ".blabel")).toContainText("40");
    await shot(page, "spacing-gap");
  });
  expect(await css(el(page, "row"), "column-gap")).toBe("40px");
  expect((await box(el(page, "r2"))).x).toBeGreaterThan(before.x);
});

test("a positioned element placed with the inset shorthand resizes from its west and north edges", async ({
  page,
}) => {
  await fixture(
    page,
    "abs",
    `<div id="rel" style="position:relative;height:320px;background:#f4f1ea">
  <div id="abs" style="position:absolute;inset:60px auto auto 100px;width:200px;height:100px;background:#c9d6ee">abs</div>
</div>`,
  );
  const before = await box(el(page, "abs"));

  await dragHandle(page, "resize:w", -40, 0, async () => {
    near(await css(el(page, "abs"), "left"), 60);
    near(await css(el(page, "abs"), "width"), 240);
  });
  near(await css(el(page, "abs"), "left"), 60);
  near(await css(el(page, "abs"), "width"), 240);
  near(String(right(await box(el(page, "abs")))), right(before), 1);
  // The other three sides of the shorthand are as they were.
  near(await css(el(page, "abs"), "top"), 60);

  await dragHandle(page, "resize:n", 0, -20);
  near(await css(el(page, "abs"), "top"), 40);
  near(await css(el(page, "abs"), "height"), 120);
  near(await css(el(page, "abs"), "left"), 60);
  near(String(bottom(await box(el(page, "abs")))), bottom(before), 1);

  // One step each, and undo brings the shorthand's own values back.
  await undo(page);
  await undo(page);
  near(await css(el(page, "abs"), "left"), 100);
  near(await css(el(page, "abs"), "top"), 60);
  near(await css(el(page, "abs"), "width"), 200);
});

test("a box stretched by inset alone resizes from any edge and keeps the other three", async ({
  page,
}) => {
  await fixture(
    page,
    "fill",
    `<div id="rel" style="position:relative;width:600px;height:320px;background:#f4f1ea">
  <div id="fill" style="position:absolute;inset:40px 100px;background:#c9d6ee">fill</div>
</div>`,
  );
  const side = (name: string) => css(el(page, "fill"), name);
  near(await side("width"), 400);

  await dragHandle(page, "resize:w", 50, 0);
  near(await side("left"), 150);
  near(await side("width"), 350);
  near(await side("right"), 100);

  await dragHandle(page, "resize:n", 0, 30);
  near(await side("top"), 70);
  near(await side("height"), 210);
  near(await side("bottom"), 40);
  near(await side("left"), 150);

  await dragHandle(page, "resize:e", -60, 0);
  near(await side("width"), 290);
  near(await side("left"), 150);
});
