import { type Page, test } from "@playwright/test";
import { LIBRARY } from "../../packages/library/src/index.ts";
import {
  authored,
  box,
  canvas,
  center,
  css,
  dragTo,
  drop,
  expect,
  nodeId,
  open,
  overlay,
  paste,
  scaleOf,
  selected,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";
import { centerOf } from "./helpers.ts";

/** What a person finds on opening the Studio: things land where they are dropped. */

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);

async function start(page: Page, html: string): Promise<void> {
  await open(page, 21, "free");
  await paste(page, html);
  await page.keyboard.press("Escape");
  await canvas(page)
    .locator("#s")
    .evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - 60));
  await page.waitForTimeout(150);
}

const EMPTY = `<section id="s" style="min-height:400px;padding:40px;background:#f4f1ea"></section>`;
const STACK = `<section id="s" style="padding:40px;background:#f4f1ea"><div id="d" style="display:flex;flex-direction:column;gap:16px;align-items:center;min-height:320px">
<h2 id="h" style="margin:0">A heading</h2><p id="p" style="margin:0">Some words under it</p><a id="k" href="/x" style="display:inline-block;padding:10px 20px;background:#222;color:#fff">Go</a></div></section>`;

async function pressTile(page: Page, search: string, tile: string) {
  await page.getByTestId("add-panel-search").fill(search);
  return centerOf(page.getByTestId(tile).first());
}

test("three buttons dragged into a section stay exactly where they are dropped", async ({
  page,
}) => {
  await start(page, EMPTY);
  const scale = await scaleOf(page);
  const from = await pressTile(page, "button", "tile-button-primary");
  const section = await box(el(page, "s"));
  const spots = [
    { x: section.x + section.width * 0.83, y: section.y + 90 * scale },
    { x: section.x + section.width * 0.3, y: section.y + 170 * scale },
    { x: section.x + section.width * 0.62, y: section.y + 290 * scale },
  ];
  const before: { x: number; y: number }[] = [];
  for (const [i, spot] of spots.entries()) {
    await dragTo(page, from, spot);
    if (i === 0) await shot(page, "place-new-button");
    await drop(page);
    const added = el(page, "s").locator("> *").nth(i);
    const at = await center(added);
    expect(Math.abs(at.x - spot.x)).toBeLessThan(9 * scale);
    expect(Math.abs(at.y - spot.y)).toBeLessThan(9 * scale);
    // The ones dropped earlier have not moved.
    for (const [j, old] of before.entries()) {
      const now = await center(el(page, "s").locator("> *").nth(j));
      expect(Math.abs(now.x - old.x)).toBeLessThan(1);
      expect(Math.abs(now.y - old.y)).toBeLessThan(1);
    }
    before.push(at);
  }
  await shot(page, "place-three-buttons");
  // One drop is one step.
  await undo(page);
  await expect(el(page, "s").locator("> *")).toHaveCount(2);
});

test("a drag snaps to the middle and the sides, and says so", async ({ page }) => {
  await start(page, EMPTY);
  const scale = await scaleOf(page);
  const from = await pressTile(page, "button", "tile-button-primary");
  const section = await box(el(page, "s"));
  const middle = { x: section.x + section.width / 2, y: section.y + section.height / 2 };
  await dragTo(page, from, { x: middle.x + 4 * scale, y: middle.y - 4 * scale });
  await expect(overlay(page, ".spot")).toHaveText("Middle center");
  await expect(overlay(page, ".guide")).toHaveCount(2);
  await shot(page, "place-snap-center");
  await drop(page);
  const button = el(page, "s").locator("> *").first();
  let at = await center(button);
  expect(Math.abs(at.x - middle.x)).toBeLessThan(1);
  expect(Math.abs(at.y - middle.y)).toBeLessThan(1);

  // Now to the right, still in the middle.
  const size = await box(button);
  const inner = section.x + section.width - 40 * scale;
  await dragTo(page, at, { x: inner - size.width / 2 - 4 * scale, y: at.y + 3 * scale });
  await expect(overlay(page, ".spot")).toHaveText("Middle right");
  await drop(page);
  const moved = await box(button);
  expect(Math.abs(moved.x + moved.width - inner)).toBeLessThan(1);

  // With Ctrl held nothing snaps.
  at = await center(button);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 20, at.y, { steps: 3 });
  await page.keyboard.down("Control");
  await page.mouse.move(at.x - 300 * scale, at.y + 3 * scale, { steps: 5 });
  await page.waitForTimeout(100);
  await expect(overlay(page, ".guide")).toHaveCount(0);
  await drop(page);
  await page.keyboard.up("Control");
});

test("moving something out of a stack leaves everything else where it was", async ({ page }) => {
  await start(page, STACK);
  const scale = await scaleOf(page);
  const before = { h: await box(el(page, "h")), k: await box(el(page, "k")) };
  const section = await box(el(page, "s"));
  const p = await center(el(page, "p"));
  await dragTo(page, p, { x: section.x + section.width * 0.8, y: p.y + 120 * scale });
  await shot(page, "place-out-of-stack");
  await drop(page);
  const after = { h: await box(el(page, "h")), k: await box(el(page, "k")) };
  for (const key of ["h", "k"] as const) {
    expect(Math.abs(after[key].x - before[key].x)).toBeLessThan(1);
    expect(Math.abs(after[key].y - before[key].y)).toBeLessThan(1);
    expect(Math.abs(after[key].width - before[key].width)).toBeLessThan(1);
  }
  const at = await center(el(page, "p"));
  expect(Math.abs(at.x - (section.x + section.width * 0.8))).toBeLessThan(9 * scale);
  expect((await box(el(page, "s"))).height).toBeCloseTo(section.height, 0);

  await undo(page);
  expect(await css(el(page, "d"), "display")).toBe("flex");
});

test("a heading that spans its container is dragged by its words", async ({ page }) => {
  await start(
    page,
    `<section id="s" style="min-height:300px;padding:40px"><h2 id="h" style="margin:0">Words</h2></section>`,
  );
  const section = await box(el(page, "s"));
  const scale = await scaleOf(page);
  const h = await box(el(page, "h"));
  const grab = { x: h.x + 20 * scale, y: h.y + h.height / 2 };
  await dragTo(page, grab, { x: section.x + section.width * 0.7, y: section.y + 200 * scale });
  await drop(page);
  const moved = await box(el(page, "h"));
  expect(moved.width).toBeLessThan(h.width / 2);
  expect(Math.abs(moved.x + 20 * scale - (section.x + section.width * 0.7))).toBeLessThan(
    9 * scale,
  );
});

test("on a phone the arrangement becomes a stack in reading order", async ({ page }) => {
  await start(page, EMPTY);
  const scale = await scaleOf(page);
  const from = await pressTile(page, "button", "tile-button-primary");
  const section = await box(el(page, "s"));
  for (const [x, y] of [
    [0.7, 300],
    [0.3, 100],
  ] as const) {
    await dragTo(page, from, { x: section.x + section.width * x, y: section.y + y * scale });
    await drop(page);
  }
  const kids = el(page, "s").locator("> *");
  expect(await authored(kids.nth(0), "order", { media: "767" })).toBe("1");
  expect(await authored(kids.nth(1), "order", { media: "767" })).toBe("0");
  await page.locator('[role=radiogroup][aria-label="Breakpoint"] [data-value="mobile"]').click();
  await page.waitForTimeout(300);
  const first = await box(kids.nth(1));
  const second = await box(kids.nth(0));
  expect(second.y).toBeGreaterThan(first.y + first.height);
  await expect(overlay(page, ".warn")).toHaveCount(0);
});

test("something dropped on the bare page gets a section and keeps its place", async ({ page }) => {
  await open(page, 21, "free");
  const from = await pressTile(page, "button", "tile-button-primary");
  const last = await box(canvas(page).locator("body > *").last());
  const stage = await box(page.getByTestId("stage"));
  const spot = { x: last.x + last.width * 0.75, y: last.y + last.height + 60 };
  test.skip(spot.y > stage.y + stage.height, "no bare page on screen");
  const count = await canvas(page).locator("body > *").count();
  await dragTo(page, from, spot);
  await shot(page, "place-bare-page");
  await drop(page);
  await expect(canvas(page).locator("body > *")).toHaveCount(count + 1);
  const section = canvas(page).locator("body > section[data-free]").last();
  const at = await center(section.locator("> *"));
  expect(Math.abs(at.x - spot.x)).toBeLessThan(3);
});

test("the toolbar puts an element against a side or in the middle", async ({ page }) => {
  await start(page, STACK);
  await el(page, "k").click();
  await page.getByTestId("tb-align").click();
  await page.getByTestId("align-x-end").click();
  await settled(page);
  const holder = await box(el(page, "d"));
  const k = await box(el(page, "k"));
  expect(Math.abs(k.x + k.width - (holder.x + holder.width))).toBeLessThan(1);
});

test("a button's background and text are two named colors", async ({ page }) => {
  await start(page, STACK);
  await el(page, "k").click();
  await expect(selected(page)).toHaveCount(1);
  await page.getByTestId("tb-fill").locator(".ui-color__swatch").click();
  await shot(page, "color-toolbar");
  await page.getByTestId("color-hex").fill("#00aa55");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await settled(page);
  expect(await css(el(page, "k"), "background-color")).toBe("rgb(0, 170, 85)");
  expect(await css(el(page, "k"), "color")).toBe("rgb(255, 255, 255)");
  await page.getByTestId("color-text").fill("#ffee00");
  await page.getByTestId("color-text").press("Enter");
  await settled(page);
  expect(await css(el(page, "k"), "color")).toBe("rgb(255, 238, 0)");
  expect(await css(el(page, "k"), "background-color")).toBe("rgb(0, 170, 85)");
  expect(await nodeId(el(page, "k"))).not.toBe("");
});

// Each of these is laid out in a way that once made something else move.
for (const id of [
  "hero-centered",
  "features-checklist",
  "pricing-inverted",
  "stats-feature",
  "logos-quote",
  "blog-docs",
]) {
  test(`moving one thing out of ${id} moves nothing else`, async ({ page }) => {
    await open(page, 1, "free");
    await page.getByTestId("add-panel-search").fill(LIBRARY.find((item) => item.id === id)!.name);
    await page.getByTestId(`add-${id}`).first().click();
    await settled(page);
    const section = canvas(page).locator("body > *").last();
    await section.evaluate((node) =>
      window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY),
    );
    await page.waitForTimeout(150);
    const movedId = await section.locator("h1, h2, h3, p, img, a").first().getAttribute("data-n");
    const moved = section.locator(`[data-n="${movedId}"]`);
    const others = () =>
      section.evaluate((root, skip) => {
        const origin = root.getBoundingClientRect();
        return [root, ...root.querySelectorAll<HTMLElement>("[data-n]")]
          .filter((node) => !node.closest(`[data-n="${skip}"]`))
          .map((node) => {
            const r = node.getBoundingClientRect();
            const id = (node as HTMLElement).dataset.n!;
            return [id, r.x - origin.x, r.y - origin.y, r.width, r.height] as const;
          });
      }, movedId);
    const before = await others();
    const at = await box(moved);
    const from = { x: at.x + 12, y: at.y + Math.min(at.height / 2, 12) };
    const whole = await box(section);
    const dx = at.x > whole.x + whole.width / 2 ? -170 : 170;
    await dragTo(page, from, { x: from.x + dx, y: from.y + 45 });
    await drop(page);
    const after = new Map((await others()).map(([key, ...rect]) => [key, rect]));
    for (const [key, ...rect] of before)
      for (const [i, value] of rect.entries())
        expect(Math.abs(after.get(key)![i]! - value), key).toBeLessThan(1.5);
    const now = await box(moved);
    expect(Math.abs(now.x - at.x - dx)).toBeLessThan(12);
    expect(Math.abs(now.y - at.y - 45)).toBeLessThan(12);

    await page
      .getByRole("radiogroup", { name: "Breakpoint" })
      .locator('[data-value="mobile"]')
      .click();
    await expect
      .poll(() =>
        section.evaluate((root) => {
          const width = document.documentElement.clientWidth;
          return [...root.querySelectorAll("[data-free] > *")].filter((node) => {
            const r = node.getBoundingClientRect();
            return r.width > 0 && (r.left < -2 || r.right > width + 2);
          }).length;
        }),
      )
      .toBe(0);
  });
}

test("what is added with a click goes below the last thing and stays inside", async ({ page }) => {
  await start(page, EMPTY);
  const scale = await scaleOf(page);
  const section = await box(el(page, "s"));
  await dragTo(page, await pressTile(page, "button", "tile-button-primary"), {
    x: section.x + 300 * scale,
    y: section.y + 80 * scale,
  });
  await drop(page);
  // As wide as the section: it cannot start where the button does.
  await page.getByTestId("add-panel-search").fill("image");
  await page.locator('[data-testid^="tile-image"]').first().click();
  await settled(page);
  const button = await box(el(page, "s").locator("> a, > button").first());
  const image = await box(el(page, "s").locator("> img"));
  const around = await box(el(page, "s"));
  expect(image.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(image.x).toBeGreaterThanOrEqual(around.x);
  expect(image.x + image.width).toBeLessThanOrEqual(around.x + around.width);
});
