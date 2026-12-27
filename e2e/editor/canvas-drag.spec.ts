import { type Page, test } from "@playwright/test";
import {
  box,
  canvas,
  center,
  childIds,
  dragTo,
  drop,
  expect,
  frameOf,
  open,
  overlay,
  paste,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

const item = (label: string) =>
  `<p id="${label}" style="margin:0;padding:12px;background:#e8eef7">${label}</p>`;

const FIXTURE = `
<div id="col" style="display:flex;flex-direction:column;gap:12px;padding:16px">
  ${["a", "b", "c"].map(item).join("")}
</div>
<div id="grid" style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:16px">
  ${["g1", "g2", "g3", "g4", "g5", "g6"].map(item).join("")}
</div>
<div id="flow" style="padding:16px">${["f1", "f2", "f3"].map(item).join("")}</div>
<div id="empty" style="padding:16px;min-height:80px;background:#f4f1ea"></div>`;

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);

async function ids(page: Page, parent: string): Promise<string[]> {
  return el(page, parent).evaluate((node) => [...node.children].map((child) => child.id));
}

async function fixture(page: Page): Promise<void> {
  await open(page, 21);
  await paste(page, FIXTURE);
  await expect(el(page, "empty")).toBeVisible();
  // Nothing selected, so a press starts from a clean state.
  await page.keyboard.press("Escape");
}

test("a drop lands where the line shows: column, grid and normal flow", async ({ page }) => {
  await fixture(page);

  // Flex column: c above a. The line is horizontal.
  let target = await box(el(page, "a"));
  await dragTo(page, await center(el(page, "c")), {
    x: target.x + target.width / 2,
    y: target.y + 3,
  });
  const line = await box(overlay(page, ".line"));
  expect(line.width).toBeGreaterThan(line.height * 4);
  await expect(overlay(page, ".pill.target")).toContainText("Box");
  await expect(canvas(page).locator("cms-ghost")).toHaveCount(1);
  await shot(page, "drag-column");
  await drop(page);
  expect(await ids(page, "col")).toEqual(["c", "a", "b"]);

  // Grid: g1 between g5 and g6. The line is vertical.
  target = await box(el(page, "g6"));
  await dragTo(page, await center(el(page, "g1")), {
    x: target.x + 3,
    y: target.y + target.height / 2,
  });
  const gridLine = await box(overlay(page, ".line"));
  expect(gridLine.height).toBeGreaterThan(gridLine.width * 4);
  await shot(page, "drag-grid");
  await drop(page);
  expect(await ids(page, "grid")).toEqual(["g2", "g3", "g4", "g5", "g1", "g6"]);

  // Normal flow: f1 to the end.
  target = await box(el(page, "f3"));
  await dragTo(page, await center(el(page, "f1")), {
    x: target.x + target.width / 2,
    y: target.y + target.height - 3,
  });
  await shot(page, "drag-flow");
  await drop(page);
  expect(await ids(page, "flow")).toEqual(["f2", "f3", "f1"]);

  // Into the empty container, across parents. The toolbar of the selection is in the way.
  await page.keyboard.press("Escape");
  await dragTo(page, await center(el(page, "f2")), await center(el(page, "empty")));
  await shot(page, "drag-into-empty");
  await expect(overlay(page, ".container")).toBeVisible();
  await drop(page);
  expect(await ids(page, "empty")).toEqual(["f2"]);
  await undo(page);
  expect(await ids(page, "empty")).toEqual([]);
  expect(await ids(page, "flow")).toEqual(["f2", "f3", "f1"]);
});

test("Esc cancels a drag and Alt drops a copy", async ({ page }) => {
  await fixture(page);
  const target = await box(el(page, "a"));
  const above = { x: target.x + target.width / 2, y: target.y + 3 };

  await dragTo(page, await center(el(page, "c")), above);
  await expect(overlay(page, ".line")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(overlay(page, ".line")).toBeHidden();
  await expect(canvas(page).locator("cms-ghost")).toHaveCount(0);
  await drop(page);
  expect(await ids(page, "col")).toEqual(["a", "b", "c"]);

  await page.keyboard.down("Alt");
  await dragTo(page, await center(el(page, "c")), above);
  await shot(page, "drag-alt-duplicate");
  await drop(page);
  await page.keyboard.up("Alt");
  const now = await childIds(el(page, "col"));
  expect(now).toHaveLength(4);
  expect(await el(page, "col").locator("> p").first().textContent()).toBe("c");
  // The original stayed where it was.
  expect(await el(page, "col").locator("> p").last().textContent()).toBe("c");
  await undo(page);
  expect(await childIds(el(page, "col"))).toHaveLength(3);
});

test("a drag near the edge scrolls the page", async ({ page }) => {
  await open(page, 800);
  const frame = frameOf(page);
  const first = canvas(page).locator("section > div").first();
  const start = await box(first);
  const stage = await box(page.getByTestId("canvas-frame"));
  await dragTo(
    page,
    { x: start.x + 8, y: start.y + 8 },
    { x: start.x + 200, y: stage.y + stage.height - 6 },
  );
  await page.waitForTimeout(700);
  const scrolled = await frame.evaluate(() => window.scrollY);
  await shot(page, "drag-autoscroll");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(scrolled).toBeGreaterThan(40);
});

test("the + between sections and inside an empty container adds at that spot", async ({ page }) => {
  await fixture(page);
  const body = canvas(page).locator("body");
  const before = await childIds(body);

  // Between the first two top-level blocks.
  const first = await box(body.locator("> *").nth(0));
  await page.mouse.move(first.x + first.width / 2, first.y + first.height - 2);
  const between = overlay(page, `[data-handle="plus:${await body.getAttribute("data-n")}:1"]`);
  await expect(between).toBeVisible();
  await shot(page, "plus-between");
  await between.click();
  await expect(overlay(page, ".pending")).toBeVisible();
  await page.getByTestId("add-heading").click();
  await settled(page);
  const after = await childIds(body);
  expect(after).toHaveLength(before.length + 1);
  expect(after[0]).toBe(before[0]);
  expect(after[2]).toBe(before[1]);
  await expect(body.locator("> *").nth(1)).toHaveJSProperty("tagName", "H2");

  // Inside the empty container.
  const empty = el(page, "empty");
  await empty.hover();
  const inside = overlay(page, `[data-handle="plus:${await empty.getAttribute("data-n")}:0"]`);
  await expect(inside).toBeVisible();
  await shot(page, "plus-empty");
  await inside.click();
  await page.getByTestId("add-heading").click();
  await settled(page);
  expect(await childIds(empty)).toHaveLength(1);
});
