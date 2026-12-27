import { expect, type Locator, type Page, test } from "@playwright/test";
import { shot } from "./canvas-helpers.ts";
import { canvas, centerOf, computedStyle, drag, openStudio, settled } from "./helpers.ts";

/**
 * Components designed in the Studio, with the mouse: made from a selection, used many
 * times, changed in one place, changed for one use. The keyboard types text and nothing
 * else.
 */

const DEMO_KEY = "cms.demo.document.v1";

/** The site as the demo saved it, with keys sorted: an undo may put a record back last. */
async function saved(page: Page): Promise<string> {
  await settled(page);
  // The demo writes a moment after the last edit; two equal looks are the final text.
  let last = "";
  await expect(async () => {
    await page.waitForTimeout(350);
    const text = await page.evaluate((key) => localStorage.getItem(key) ?? "", DEMO_KEY);
    const same = text !== "" && text === last;
    last = text;
    expect(same).toBe(true);
  }).toPass({ intervals: [0] });
  const sort = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sort)
      : value !== null && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([key, inner]) => [key, sort(inner)]),
          )
        : value;
  return JSON.stringify(sort(JSON.parse(last)));
}

/** What the page publishes: the body of the document the preview draws. */
async function published(page: Page): Promise<{ html: string; body: string }> {
  await page.getByTestId("preview-open").click();
  const frame = page.getByTestId("preview-frame");
  await expect(frame).toHaveAttribute("srcdoc", /<body/);
  const html = (await frame.getAttribute("srcdoc"))!;
  await page.getByTestId("preview-close").click();
  await expect(page.getByTestId("preview")).toHaveCount(0);
  return { html, body: /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]! };
}

const count = (text: string, part: string | RegExp) =>
  [...text.matchAll(new RegExp(part, "g"))].length;

const openPanel = (page: Page, name = "Components") =>
  page.locator(".dv-tab", { hasText: name }).click();

async function menuOf(page: Page, id: string, entry: string): Promise<void> {
  await page.getByTestId(`component-menu-${id}`).click();
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
}

async function type(page: Page, testId: string, value: string): Promise<void> {
  const input = page.getByTestId(testId);
  await input.fill(value);
  await input.press("Enter");
  await settled(page);
}

async function choose(page: Page, testId: string, option: string): Promise<void> {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await settled(page);
}

/** Press one button of a row of toggles in the Inspector, by the CSS value it sets. */
async function toggle(page: Page, property: string, value: string): Promise<void> {
  await page.getByTestId(`style-${property}`).locator(`[data-value="${value}"]`).click();
  await settled(page);
}

async function editText(page: Page, target: Locator, text: string): Promise<void> {
  await target.dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(text);
  await page.getByTestId("edit-done").click();
  await settled(page);
}

const backToPage = async (page: Page) => {
  await page.getByTestId("component-back").click();
  await expect(page.getByTestId("component-banner")).toHaveCount(0);
};

/**
 * Select something on the page as a person would: the floating toolbar of the last
 * selection may lie over it, so the selection goes somewhere else first.
 */
async function pick(page: Page, target: Locator): Promise<void> {
  await canvas(page).locator("a", { hasText: "Acme" }).first().click();
  await target.click();
}

const aligned = (all: Locator) =>
  all.evaluateAll((list) => list.map((el) => getComputedStyle(el).textAlign));

test("a selection becomes a component; props, variants and the master reach the right uses", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openStudio(page, { fresh: true });
  await openPanel(page);

  // A first edit, so that the demo has saved the site it started from.
  await canvas(page).locator("h1").click();
  await toggle(page, "text-align", "left");

  // Every action below is remembered, to walk back over at the end: one step each.
  const states: string[] = [await saved(page)];
  const step = async (action: () => Promise<unknown>) => {
    await action();
    states.push(await saved(page));
  };

  // The feature card around a heading.
  const cards = canvas(page).locator("h3", { hasText: "Roadmaps that stay current" });
  await cards.click();
  await page.getByTestId("tb-parent").click();
  const nodes = await page.getByTestId("stat-nodes").innerText();
  await step(() => page.getByTestId("component-save").click());
  await expect(page.getByTestId("instance-section")).toBeVisible();
  // The page looks as it did: the instance draws the same elements in the same place.
  await expect(cards).toHaveCount(1);
  expect(Number(await page.getByTestId("stat-nodes").innerText())).toBeGreaterThan(Number(nodes));
  const id = (await page.getByTestId("instance-section").getAttribute("data-component"))!;
  await expect(page.getByTestId(`component-uses-${id}`)).toHaveText("1 use");

  await step(async () => {
    await menuOf(page, id, "Rename");
    await page.getByTestId("component-rename-input").fill("Feature");
    await page.getByRole("button", { name: "Rename", exact: true }).click();
  });
  await expect(page.getByTestId(`component-name-${id}`)).toHaveText("Feature");

  // Double-clicking the instance opens the component, where its heading becomes a property.
  const font = await computedStyle(cards, "font-family");
  const body = await computedStyle(canvas(page).locator("body"), "font-family");
  await cards.dblclick();
  await expect(page.getByTestId("component-banner-name")).toHaveText(
    "Editing the component Feature",
  );
  await expect(canvas(page).locator("h1")).toHaveCount(0);
  // It is drawn in the page's type, as it will be on the page.
  expect(await computedStyle(cards, "font-family")).toBe(font);
  expect(await computedStyle(canvas(page).locator("body"), "font-family")).toBe(body);
  await cards.click();
  await step(() => page.getByTestId("master-bind-text").click());
  await expect(page.getByTestId("master-bound-text")).toContainText("title");
  await shot(page, "components-master");
  await backToPage(page);
  await expect(canvas(page).locator("h1")).toHaveCount(1);

  // A second by a click, a third by dragging its tile onto the page.
  await cards.click();
  await step(() => page.getByTestId(`component-place-${id}`).click());
  await expect(cards).toHaveCount(2);
  await step(async () => {
    const tile = await centerOf(page.getByTestId(`component-place-${id}`));
    const last = canvas(page).locator("h3", { hasText: "Works with your tools" });
    const box = (await last.boundingBox())!;
    await drag(page, tile, { x: box.x + box.width / 2, y: box.y - 60 }, 20);
  });
  await expect(cards).toHaveCount(3);
  await expect(page.getByTestId(`component-uses-${id}`)).toHaveText("3 uses");

  // A click on what an instance shows selects the instance, never a part of it.
  const titles = canvas(page).locator("h3[data-c]");
  await expect(titles).toHaveCount(3);
  await openPanel(page, "Layers");
  await pick(page, titles.nth(1));
  await expect(page.getByTestId("instance-section")).toBeVisible();
  const row = page.locator('[data-testid="layer-row"][data-selected]');
  await expect(row).toHaveAttribute("data-kind", "component");
  await expect(row).toContainText("Feature");
  await shot(page, "components-layers");
  await openPanel(page);
  await step(() => type(page, "instance-prop-title", "Only this one"));
  await expect(titles).toHaveText([
    "Roadmaps that stay current",
    "Only this one",
    "Roadmaps that stay current",
  ]);
  await shot(page, "components-instance");

  // The master: its text and its style show on all three, the overridden title aside.
  await page.getByTestId("instance-edit").click();
  await step(() => editText(page, canvas(page).locator("p"), "Edited once."));
  await canvas(page).locator("h3").click();
  await page.getByTestId("tb-parent").click();
  await step(() => toggle(page, "text-align", "center"));

  // A variant is restyled while the master is drawn in it.
  await step(() => page.getByTestId("variant-add").click());
  await expect(page.getByTestId("component-banner")).toHaveAttribute("data-variant", /.+/);
  await canvas(page).locator("h3").click();
  await page.getByTestId("tb-parent").click();
  await step(() => toggle(page, "text-align", "right"));
  expect(await aligned(canvas(page).locator("h3"))).toEqual(["right"]);
  await shot(page, "components-variant");
  await page.getByTestId("variant-done").click();
  expect(await aligned(canvas(page).locator("h3"))).toEqual(["center"]);
  await backToPage(page);
  await expect(canvas(page).locator("p", { hasText: "Edited once." })).toHaveCount(3);
  expect(await aligned(titles)).toEqual(["center", "center", "center"]);

  await pick(page, titles.nth(2));
  await step(() => choose(page, "instance-variant-Style", "Variant 1"));
  expect(await aligned(titles)).toEqual(["center", "center", "right"]);

  // One instance's own style wins, and goes again with a reset; so does its title.
  await pick(page, titles.nth(1));
  await step(() => toggle(page, "text-align", "left"));
  expect(await aligned(titles)).toEqual(["center", "left", "right"]);
  await step(() => page.getByTestId("instance-prop-reset-title").click());
  await expect(titles.nth(1)).toHaveText("Roadmaps that stay current");
  await step(() => page.getByTestId("instance-reset-all").click());
  expect(await aligned(titles)).toEqual(["center", "center", "right"]);

  // Published: the elements themselves, nothing of ours around them, one rule for all.
  const out = await published(page);
  expect(count(out.body, "<h3[^>]*>Roadmaps that stay current</h3>")).toBe(3);
  expect(count(out.body, "Edited once.")).toBe(3);
  expect(out.body).not.toMatch(/<x-|<cms-|data-n=|data-c=|<script/);
  const root = /<div class="(n:[^" ]+)[^"]*"><div[^>]*>\s*<svg[\s\S]{0,900}?Roadmaps/.exec(
    out.body,
  );
  expect(root).not.toBeNull();
  const rule = `.${root![1]!.replace(":", "\\:")}{`;
  expect(out.html.split(rule).length - 1).toBe(1);

  // Back over every action, and forward again: each was one step.
  for (let at = states.length - 2; at >= 0; at--) {
    await page.getByTestId("undo").click();
    expect(await saved(page), `undo to ${at}`).toBe(states[at]);
  }
  for (let at = 1; at < states.length; at++) {
    await page.getByTestId("redo").click();
    expect(await saved(page), `redo to ${at}`).toBe(states[at]);
  }
});

test("slot content belongs to the instance; detach and delete leave plain elements", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openStudio(page, { fresh: true });
  await openPanel(page);
  await canvas(page).locator("h1").click();
  await toggle(page, "text-align", "left");
  const states: string[] = [await saved(page)];
  const step = async (action: () => Promise<unknown>) => {
    await action();
    states.push(await saved(page));
  };

  // The first use adds the component to the site and an instance to the page, in one step.
  await step(() => page.getByTestId("starter-place-card").click());
  await expect(page.getByTestId("component-card")).toBeVisible();
  await step(() => page.getByTestId("component-place-card").click());
  const titles = canvas(page).locator("h3[data-c]");
  await expect(titles).toHaveCount(2);

  // What is in the slot is on the page: it is edited there, and only in this card.
  const texts = canvas(page).locator("p", { hasText: "A short description" });
  await expect(texts).toHaveCount(2);
  await step(() => editText(page, texts.nth(0), "Mine alone."));
  await expect(texts).toHaveCount(1);
  await expect(canvas(page).locator("p", { hasText: "Mine alone." })).toHaveCount(1);
  // The layers show the slot between the instance and its content.
  await openPanel(page, "Layers");
  await pick(page, canvas(page).locator("p", { hasText: "Mine alone." }));
  await expect(page.locator('[data-testid="layer-row"][data-kind="slot"]').first()).toContainText(
    "content",
  );
  await openPanel(page);
  // An element added from the Add panel goes in beside the selection, inside the slot.
  await canvas(page).locator("p", { hasText: "Mine alone." }).click();
  await page.getByTestId("add-panel-search").fill("button");
  await step(() => page.getByTestId("add-button-primary").click());
  const slot = canvas(page).locator("[data-n]", {
    has: page.locator(":scope > p", { hasText: "Mine alone." }),
  });
  await expect(slot.last().locator(":scope > a, :scope > button")).toHaveCount(2);

  const before = await published(page);
  await pick(page, titles.nth(0));
  await step(() => page.getByTestId("instance-detach").click());
  await expect(page.getByTestId("instance-section")).toHaveCount(0);
  await expect(canvas(page).locator("p", { hasText: "Mine alone." })).toHaveCount(1);
  await expect(page.getByTestId("component-uses-card")).toHaveText("1 use");
  const text = (html: string) => html.replace(/ class="[^"]*"/g, "");
  expect(text((await published(page)).body)).toBe(text(before.body));

  // Deleting one in use asks: keep it, or leave plain elements behind.
  await menuOf(page, "card", "Delete");
  await expect(page.getByTestId("component-delete-used")).toBeVisible();
  await shot(page, "components-delete");
  await page.getByTestId("component-delete-keep").click();
  await expect(page.getByTestId("component-card")).toBeVisible();
  expect(await saved(page)).toBe(states.at(-1));
  await step(async () => {
    await menuOf(page, "card", "Delete");
    await page.getByTestId("component-delete-detach").click();
  });
  await expect(page.getByTestId("component-card")).toHaveCount(0);
  await expect(page.getByTestId("starter-card")).toBeVisible();
  expect(text((await published(page)).body)).toBe(text(before.body));

  for (let at = states.length - 2; at >= 0; at--) {
    await page.getByTestId("undo").click();
    expect(await saved(page), `undo to ${at}`).toBe(states[at]);
  }
  for (let at = 1; at < states.length; at++) {
    await page.getByTestId("redo").click();
    expect(await saved(page), `redo to ${at}`).toBe(states[at]);
  }
});

test("every built-in button is restyled in one place, and a container becomes a slot", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openStudio(page, { fresh: true });
  await openPanel(page);
  await canvas(page).locator("h1").click();
  await page.getByTestId("starter-place-button").click();
  await settled(page);
  for (let i = 0; i < 2; i++) {
    await page.getByTestId("component-place-button").click();
    await settled(page);
  }
  const buttons = canvas(page).locator("a[data-c]");
  await expect(buttons).toHaveCount(3);
  await pick(page, buttons.nth(1));
  await choose(page, "instance-variant-Style", "Secondary");
  const plain = await computedStyle(buttons.nth(1), "background-color");

  // From the page: the component of any of them, one change of its color, by picking one.
  await pick(page, buttons.nth(0));
  await page.getByTestId("instance-edit").click();
  await canvas(page).locator("a").click();
  await page.locator('.ui-color:has([data-testid="style-color"]) .ui-color__swatch').click();
  await expect(page.getByTestId("color-picker")).toBeVisible();
  await type(page, "color-hex", "#0a7f3f");
  // A click beside the picker closes it.
  await page.getByTestId("inspector-breakpoint").click();
  await expect(page.getByTestId("color-picker")).toHaveCount(0);
  await toggle(page, "text-align", "right");
  await backToPage(page);
  const green = "rgb(10, 127, 63)";
  await expect.poll(() => computedStyle(buttons.nth(0), "color")).toBe(green);
  expect(await computedStyle(buttons.nth(2), "color")).toBe(green);
  // The variant keeps what it sets itself.
  expect(await computedStyle(buttons.nth(1), "color")).not.toBe(green);
  expect(await computedStyle(buttons.nth(1), "background-color")).toBe(plain);
  expect(await aligned(buttons)).toEqual(["right", "right", "right"]);

  // The Add panel has them too: in a tab of their own, and in a search.
  const add = page.getByTestId("add-panel");
  await add.getByRole("tab", { name: "Components", exact: true }).click();
  await expect(add.getByTestId("component-button")).toBeVisible();
  await expect(add.getByTestId("starter-badge")).toBeVisible();
  await page.getByTestId("add-panel-search").fill("butt");
  await add.getByTestId("component-place-button").click();
  await settled(page);
  await expect(buttons).toHaveCount(4);
  await page.getByTestId("add-panel-search").fill("");
  await add.getByRole("tab", { name: "Elements", exact: true }).click();

  // A new component, built from nothing: a box, a heading in it, and a slot.
  await page.getByTestId("component-new").click();
  await expect(page.getByTestId("component-banner")).toBeVisible();
  await page.getByTestId("add-panel-search").fill("stack");
  await page.getByTestId("add-stack").click();
  await settled(page);
  await expect(page.getByTestId("master-slot-make")).toBeVisible();
  await page.getByTestId("master-slot-make").click();
  await expect(page.getByTestId("master-slot")).toContainText("content");
  await backToPage(page);
  await canvas(page).locator("h1").click();
  await page.getByTestId("component-place-component").click();
  await settled(page);
  await expect(page.getByTestId("component-uses-component")).toHaveText("1 use");
  await shot(page, "components-panel");
});

test("a property offers choices, and a variant has a value of its own for it", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await openPanel(page);
  await canvas(page).locator("h1").click();
  await page.getByTestId("starter-place-badge").click();
  await settled(page);
  await page.getByTestId("instance-edit").click();
  await canvas(page).locator("[data-n]", { hasText: /./ }).last().click();
  const label = page.getByTestId("master-prop-choices-label");
  await expect(label).toHaveValue("");
  await type(page, "master-prop-choices-label", "Fresh, Sale");
  // What it says now stays one of them.
  await label.blur();
  const options = (await label.inputValue()).split(", ");
  expect(options).toHaveLength(3);
  expect(options.slice(1)).toEqual(["Fresh", "Sale"]);

  // In the variant it says Sale.
  await page.getByTestId("variant-pick-accent").click();
  await expect(page.getByTestId("master-variant-values")).toBeVisible();
  await choose(page, "variant-prop-label", "Sale");
  await shot(page, "components-variant-values");
  await backToPage(page);

  const badge = canvas(page).locator("[data-n][data-c]");
  await expect(badge).toHaveText(options[0]!);
  await badge.click();
  await choose(page, "instance-variant-Style", "Accent");
  await expect(badge).toHaveText("Sale");
  await choose(page, "instance-prop-label", "Fresh");
  await expect(badge).toHaveText("Fresh");
  await page.getByTestId("instance-prop-reset-label").click();
  await expect(badge).toHaveText("Sale");

  // No list, and it is free text again.
  await page.getByTestId("instance-edit").click();
  await canvas(page).locator("[data-n]", { hasText: /./ }).last().click();
  await type(page, "master-prop-choices-label", "");
  await backToPage(page);
  await badge.click();
  await expect(page.getByTestId("instance-prop-label")).toHaveJSProperty("tagName", "INPUT");
});
