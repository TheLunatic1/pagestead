import { test } from "@playwright/test";
import {
  box,
  canvas,
  childIds,
  dragTo,
  drop,
  expect,
  menuItem,
  nodeId,
  open,
  overlay,
  selected,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

const cards = (page: import("@playwright/test").Page) => canvas(page).locator("section > div");

test("shift and ctrl click add to and remove from the selection, shared with Layers", async ({
  page,
}) => {
  await open(page);
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await expect(selected(page)).toHaveCount(1);
  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });
  await cards(page)
    .nth(2)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Control"] });
  await expect(selected(page)).toHaveCount(3);
  const layers = page.getByTestId("layers-panel");
  await expect(layers.locator('[data-selected="true"]')).toHaveCount(3);
  await shot(page, "select-multi");

  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });
  await expect(selected(page)).toHaveCount(2);

  // From the Layers panel: ctrl toggles a row, and the canvas follows.
  const id = await nodeId(cards(page).nth(3));
  await layers.locator(`[data-node="${id}"]`).click({ modifiers: ["Control"] });
  await expect(selected(page)).toHaveCount(3);
  // A plain click on one of them collapses the selection to it.
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await expect(selected(page)).toHaveCount(1);
});

test("a marquee from the empty page selects what it encloses", async ({ page }) => {
  await open(page);
  const section = canvas(page).locator("section").first();
  const s = await box(section);
  const first = await box(cards(page).nth(0));
  const second = await box(cards(page).nth(1));
  // Shift-drag starts a marquee anywhere; here from the section's padding.
  await page.keyboard.down("Shift");
  await dragTo(
    page,
    { x: s.x + 4, y: s.y + 4 },
    { x: second.x + second.width + 6, y: second.y + second.height + 6 },
  );
  await expect(overlay(page, ".marquee")).toBeVisible();
  await shot(page, "select-marquee");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(selected(page)).toHaveCount(2);
  const ids = await childIds(section);
  await expect(selected(page).nth(0)).toHaveAttribute("data-id", ids[0]!);
  await expect(selected(page).nth(1)).toHaveAttribute("data-id", ids[1]!);
  expect(first.x).toBeLessThan(second.x);
});

test("delete, duplicate, wrap and move act on the whole selection as one step", async ({
  page,
}) => {
  await open(page);
  const section = canvas(page).locator("section").first();
  const before = await childIds(section);
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });

  // Wrap both from the right-click menu.
  await cards(page)
    .nth(0)
    .click({ button: "right", position: { x: 8, y: 8 } });
  await menuItem(page, "Wrap in container").click();
  await settled(page);
  let now = await childIds(section);
  expect(now).toHaveLength(3);
  expect(await childIds(section.locator("> div").first())).toEqual(before.slice(0, 2));
  await undo(page);
  expect(await childIds(section)).toEqual(before);

  // Duplicate both: one undo takes both copies away.
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });
  await page.keyboard.press("Control+d");
  await expect.poll(async () => (await childIds(section)).length).toBe(6);
  await settled(page);
  await undo(page);
  expect(await childIds(section)).toEqual(before);

  // Drag both to the end of the row: they land together, in order.
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });
  const first = await box(cards(page).nth(0));
  // Pressed on the card's own padding: a press on its heading would drag the heading.
  const from = { x: first.x + 8, y: first.y + 8 };
  const last = await box(cards(page).nth(3));
  await dragTo(page, from, { x: last.x + last.width + 8, y: last.y + last.height / 2 });
  await expect(overlay(page, ".dim")).toHaveCount(2);
  await shot(page, "select-multi-drag");
  await drop(page);
  now = await childIds(section);
  expect(now).toEqual([before[2], before[3], before[0], before[1]]);
  await undo(page);
  expect(await childIds(section)).toEqual(before);

  // Delete both.
  await cards(page)
    .nth(0)
    .click({ position: { x: 8, y: 8 } });
  await cards(page)
    .nth(1)
    .click({ position: { x: 8, y: 8 }, modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  // The key travels from the frame to the Studio as a message.
  await expect.poll(() => childIds(section)).toEqual(before.slice(2));
  await undo(page);
  expect(await childIds(section)).toEqual(before);
});
