import { expect, test } from "@playwright/test";
import {
  canvas,
  centerOf,
  computedStyle,
  drag,
  nodeCount,
  openStudio,
  settled,
} from "./helpers.ts";

test.describe.configure({ mode: "serial" });

// The demo page's footer has link lists of its own, with some of the header's words
// ("Pricing", "Customers", "Changelog"). These tests work on the main navigation: the
// `nav` of the header on the canvas, and the first row of that name in Layers.

test("building a page with the mouse", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const before = await nodeCount(page);

  // --- Drag a Hero section from the Add panel onto the page, below the first hero.
  await page.getByRole("tab", { name: "Sections" }).click();
  await expect(frame.locator("h1")).toHaveCount(1);
  const heroBox = (await frame.locator("section").first().boundingBox())!;
  await drag(page, await centerOf(page.getByTestId("add-hero-split")), {
    x: heroBox.x + heroBox.width / 2,
    y: heroBox.y + heroBox.height - 4,
  });
  await expect(frame.locator("h1")).toHaveCount(2);
  await settled(page);
  expect(await nodeCount(page)).toBeGreaterThan(before);
  // It landed right after the first hero, as a sibling.
  const order = await frame
    .locator("body > *")
    .evaluateAll((els) => els.map((el) => el.querySelectorAll("h1").length));
  expect(order.slice(0, 3)).toEqual([0, 1, 1]);
  const newHero = frame.locator("body > *").nth(2);
  await expect(newHero.locator("img")).toHaveCount(1);

  // --- Drag a Button into the new hero, next to its heading.
  await page.getByRole("tab", { name: "Elements" }).click();
  const linksBefore = await newHero.locator("a, button").count();
  const newHeading = newHero.locator("h1");
  await newHeading.scrollIntoViewIfNeeded();
  const headingBox = (await newHeading.boundingBox())!;
  await drag(page, await centerOf(page.getByTestId("add-button-primary")), {
    x: headingBox.x + 40,
    y: headingBox.y + headingBox.height - 6,
  });
  await expect(newHero.locator("a, button")).toHaveCount(linksBefore + 1);
  // Directly after the heading, in the heading's own parent.
  expect(
    await newHeading.evaluate((el) => (el.nextElementSibling?.tagName ?? "").toLowerCase()),
  ).toMatch(/^(a|button)$/);
  await settled(page);

  // --- Reorder two elements by dragging: the two buttons of the first hero.
  const firstHero = frame.locator("body > *").nth(1);
  const trial = firstHero.getByText("Start free trial");
  const demo = firstHero.getByText("Book a demo");
  await trial.scrollIntoViewIfNeeded();
  const demoBox = (await demo.boundingBox())!;
  await drag(page, await centerOf(trial), {
    x: demoBox.x + demoBox.width - 4,
    y: demoBox.y + demoBox.height / 2,
  });
  await expect
    .poll(() => demo.evaluate((el) => el.nextElementSibling?.textContent ?? ""))
    .toBe("Start free trial");
  await settled(page);

  // --- Double-click a heading and type new text; clicking elsewhere commits.
  const heading = firstHero.locator("h1");
  await heading.dblclick();
  await expect(heading).toHaveAttribute("contenteditable", "true");
  await page.keyboard.type("Built by dragging");
  await firstHero.locator("p").first().click();
  await expect(heading).toHaveText("Built by dragging");
  await expect(heading).not.toHaveAttribute("contenteditable", /.*/);
  await settled(page);

  // --- Change its color and padding in the Inspector.
  // (The paragraph's floating toolbar sits over the middle of the heading: click beside it.)
  await heading.click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("inspector")).toContainText("Heading 1");
  const colorBefore = await computedStyle(heading, "color");
  await page.locator('.ui-color:has([data-testid="style-color"]) .ui-color__swatch').click();
  const preset = page.locator(".ui-picker__preset").nth(1);
  await preset.click();
  await expect.poll(() => computedStyle(heading, "color")).not.toBe(colorBefore);
  await page.getByTestId("inspector").locator(".insp-title").click(); // close the picker
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "local");

  const paddingHandle = page.locator(
    '.ui-num:has([data-testid="style-padding-top"]) .ui-num__handle',
  );
  const grip = await centerOf(paddingHandle);
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 12, grip.y, { steps: 4 });
  // Live preview while scrubbing: the page moves before anything is committed.
  await expect.poll(() => computedStyle(heading, "padding-top")).not.toBe("0px");
  await page.mouse.move(grip.x + 24, grip.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("style-padding-top")).toHaveValue("24px");
  await expect.poll(() => computedStyle(heading, "padding-top")).toBe("24px");
  await settled(page);

  // --- Switch to Mobile and change the font size there only.
  const desktopSize = await computedStyle(heading, "font-size");
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await expect(page.getByTestId("inspector-breakpoint")).toHaveText("Mobile");
  await expect.poll(() => frame.locator("html").evaluate(() => window.innerWidth)).toBe(390);
  await heading.click();
  const mobileBefore = await computedStyle(heading, "font-size");
  const sizeHandle = page.locator('.ui-num:has([data-testid="style-font-size"]) .ui-num__handle');
  const sizeGrip = await centerOf(sizeHandle);
  await page.mouse.move(sizeGrip.x, sizeGrip.y);
  await page.mouse.down();
  await page.mouse.move(sizeGrip.x - 10, sizeGrip.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("origin-font-size")).toHaveAttribute("data-origin", "local");
  const mobileAfter = await computedStyle(heading, "font-size");
  expect(mobileAfter).not.toBe(mobileBefore);
  // Padding set on desktop shows here as inherited, not as set here.
  await expect(page.locator('.spacing-padding > .spacing-side[data-side="top"]')).toHaveAttribute(
    "data-origin",
    "inherited",
  );
  await settled(page);

  await page.getByRole("radio", { name: /Desktop/ }).click();
  await expect.poll(() => frame.locator("html").evaluate(() => window.innerWidth)).toBe(1280);
  expect(await computedStyle(heading, "font-size")).toBe(desktopSize);

  // --- Undo with the toolbar button: the mobile size, then the padding.
  await page.getByTestId("undo").click();
  await settled(page);
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await expect.poll(() => computedStyle(heading, "font-size")).toBe(mobileBefore);
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await page.getByTestId("undo").click();
  await expect.poll(() => computedStyle(heading, "padding-top")).toBe("0px");
  await page.getByTestId("undo").click();
  await expect.poll(() => computedStyle(heading, "color")).toBe(colorBefore);
  await page.getByTestId("redo").click();
  await expect.poll(() => computedStyle(heading, "color")).not.toBe(colorBefore);
  await settled(page);

  // --- Reload: the document persisted.
  const saved = await nodeCount(page);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(canvas(page).locator("h1").first()).toHaveText("Built by dragging");
  await expect(canvas(page).locator("h1")).toHaveCount(2);
  expect(await nodeCount(page)).toBe(saved);
});

test("layers: select both ways and drag to reparent", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const layers = page.getByTestId("layers-panel");

  // Layers -> canvas.
  await layers.getByTestId("layer-row").filter({ hasText: "Pricing" }).first().click();
  await expect(page.getByTestId("inspector")).toContainText("Link");

  // Drag the "Pricing" link onto the lower edge of the first nav link: right after it.
  const pricing = layers.getByTestId("layer-row").filter({ hasText: "Pricing" }).first();
  const product = layers.getByTestId("layer-row").filter({ hasText: "Product" }).first();
  // Selecting scrolled the list to the row; measure once it has come to rest.
  await page.waitForTimeout(300);
  const target = (await product.boundingBox())!;
  await drag(page, await centerOf(pricing), { x: target.x + 80, y: target.y + target.height - 3 });
  await expect
    .poll(() => frame.locator("header nav a").evaluateAll((els) => els.map((el) => el.textContent)))
    .toEqual(["Product", "Pricing", "Customers", "Changelog"]);

  // Canvas -> layers.
  await frame.getByText("Book a demo").click();
  const selected = layers.locator('[data-testid="layer-row"][data-selected]');
  await expect(selected).toContainText("Book a demo");

  // A node cannot be dropped into its own subtree: dragging the nav onto its child does nothing.
  const nav = layers.getByTestId("layer-row").filter({ hasText: /^Nav/ }).first();
  const customers = layers.getByTestId("layer-row").filter({ hasText: "Customers" }).first();
  const count = await nodeCount(page);
  // Selecting on the canvas scrolled the list down to the hero's rows. Both rows are
  // measured once the list has brought them back and come to rest.
  await customers.scrollIntoViewIfNeeded();
  const from = await centerOf(nav);
  const child = await centerOf(customers);
  await drag(page, from, { x: child.x, y: child.y });
  await expect(frame.locator("header nav a")).toHaveCount(4);
  expect(await nodeCount(page)).toBe(count);
});

test("command palette runs a command through its generated form", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  await frame.locator("h1").click();
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("node.setText");
  await page.getByTestId("palette-command-node.setText").click();
  await expect(page.getByTestId("palette-form")).toBeVisible();
  // The id is prefilled from the selection.
  await expect(page.getByTestId("palette-field-id")).not.toHaveValue("");
  await page.getByTestId("palette-field-text").fill("Set from the palette");
  await page.getByTestId("palette-run").click();
  await expect(frame.locator("h1")).toHaveText("Set from the palette");

  // A UI action: switch breakpoint.
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-input").fill("breakpoint tablet");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inspector-breakpoint")).toHaveText("Tablet");
});

test("right-click delete, keyboard delete, undo", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  await expect(frame.getByText("Book a demo")).toHaveCount(1);
  // Nothing has been done yet, so there is nothing to undo or redo.
  await expect(page.getByTestId("undo")).toBeDisabled();
  await expect(page.getByTestId("redo")).toBeDisabled();
  await frame.getByText("Book a demo").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(frame.getByText("Book a demo")).toHaveCount(0);
  await expect(page.getByTestId("undo")).toBeEnabled();
  await expect(page.getByTestId("redo")).toBeDisabled();
  await page.getByTestId("undo").click();
  await expect(frame.getByText("Book a demo")).toHaveCount(1);
  await expect(page.getByTestId("undo")).toBeDisabled();
  await expect(page.getByTestId("redo")).toBeEnabled();

  // The same menu on a layer row. A duplicate is one step: one undo takes all of it back.
  const nodes = await nodeCount(page);
  await page
    .getByTestId("layer-row")
    .filter({ hasText: "Changelog" })
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(frame.locator("header nav a").filter({ hasText: "Changelog" })).toHaveCount(2);
  await expect(page.getByTestId("redo")).toBeDisabled();
  await page.getByTestId("undo").click();
  await expect(frame.locator("header nav a").filter({ hasText: "Changelog" })).toHaveCount(1);
  await expect.poll(() => nodeCount(page)).toBe(nodes);
  await page.getByTestId("redo").click();
  await expect(frame.locator("header nav a").filter({ hasText: "Changelog" })).toHaveCount(2);

  // Keys pressed inside the frame reach the Studio.
  await frame.getByText("Book a demo").click();
  await page.keyboard.press("Delete");
  await expect(frame.getByText("Book a demo")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(frame.getByText("Book a demo")).toHaveCount(1);
});

test("click to add, floating toolbar, links do not navigate, resize handle", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const url = () => frame.locator("html").evaluate(() => location.href);
  const start = await url();

  // A link on the page is selected, not followed.
  await frame.locator("header nav").getByText("Customers").click();
  expect(await url()).toBe(start);
  await expect(page.getByTestId("floating-toolbar")).toBeVisible();

  // Click an Add-panel item: it goes right after the selection.
  await page.getByTestId("add-link").click();
  await expect(frame.locator("header nav a")).toHaveCount(5);
  expect(
    await frame
      .locator("header nav a")
      .evaluateAll((els) => els.findIndex((el) => el.textContent === "Customers")),
  ).toBe(1);
  await expect(frame.locator("header nav a").nth(2)).not.toHaveText("Pricing");

  // Toolbar: move up, duplicate, delete.
  await page.getByTestId("tb-more").click();
  await page.getByRole("menuitem", { name: /Move up/ }).click();
  await expect(frame.locator("header nav a").nth(2)).toHaveText("Customers");
  await page.getByTestId("tb-delete").click();
  await expect(frame.locator("header nav a")).toHaveCount(4);

  // Resize an image-free box with the corner handle: one style.set on release.
  const heading = frame.locator("h1");
  await heading.click();
  const box = (await heading.boundingBox())!;
  const before = await computedStyle(heading, "width");
  await drag(
    page,
    { x: box.x + box.width + 1, y: box.y + box.height / 2 },
    { x: box.x + box.width - 119, y: box.y + box.height / 2 },
  );
  await expect(page.getByTestId("origin-width")).toHaveAttribute("data-origin", "local");
  expect(await computedStyle(heading, "width")).not.toBe(before);
});

test("new page, page switcher, zoom", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  await page.getByTestId("new-page").click();
  await page.getByTestId("new-page-path").fill("/about");
  await page.getByTestId("new-page-title").fill("About");
  await page.getByTestId("new-page-create").click();
  await expect(frame.locator("h1")).toHaveCount(0);
  await expect(page.getByTestId("page-select")).toContainText("About");

  // Click to add on an empty page: it goes at the end of the body.
  await page.getByTestId("add-heading").click();
  await expect(frame.locator("body > *")).toHaveCount(1);

  await page.getByTestId("page-select").click();
  await page.getByRole("option", { name: /Home/ }).click();
  await expect(frame.locator("h1")).toHaveCount(1);
  await expect(frame.locator("header nav a")).toHaveCount(4);

  // Zoom scales the frame without changing the viewport the page sees.
  const width = () => frame.locator("html").evaluate(() => window.innerWidth);
  expect(await width()).toBe(1280);
  const before = (await page.getByTestId("canvas-frame").boundingBox())!.width;
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect
    .poll(async () => (await page.getByTestId("canvas-frame").boundingBox())!.width)
    .toBeLessThan(before);
  expect(await width()).toBe(1280);
  await page.getByTestId("zoom-fit").click();
  await expect
    .poll(async () => (await page.getByTestId("canvas-frame").boundingBox())!.width)
    .toBe(before);
});
