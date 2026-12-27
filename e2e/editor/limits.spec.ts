import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  canvas,
  centerOf,
  computedStyle,
  drag,
  nodeCount,
  openStudio,
  settled,
} from "./helpers.ts";

// The demo page's footer has link lists of its own, with some of the header's words.
// These tests work on the main navigation: the `nav` of the header on the canvas, and
// the first row of that name in Layers.

/** Add one declaration to the selected element through the Inspector's CSS list. */
async function addDeclaration(page: Page, property: string, value: string) {
  await page.getByTestId("css-new-property").fill(property);
  await page.getByTestId("css-new-value").fill(value);
  await page.getByTestId("css-add").click();
  await settled(page);
}

const state = (page: Page, name: string) =>
  page.getByRole("radiogroup", { name: "State" }).getByRole("radio", { name, exact: true });

test("text: Enter makes a line break in a paragraph, one undo takes the edit back", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const hero = frame.locator("section").first();
  const paragraph = hero.locator("p").first();
  const original = await paragraph.innerText();

  await paragraph.dblclick();
  await expect(paragraph).toHaveAttribute("contenteditable", "true");
  await expect(page.getByTestId("edit-hint")).toBeVisible();
  await page.keyboard.type("Line one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Line two");
  // Still editing: Enter did not commit.
  await expect(paragraph).toHaveAttribute("contenteditable", "true");
  await hero.locator("h1").click({ position: { x: 8, y: 8 } });
  await expect(paragraph).not.toHaveAttribute("contenteditable", /.*/);
  await settled(page);
  await expect
    .poll(() => paragraph.evaluate((el) => el.innerHTML))
    .toMatch(/^Line one<br[^>]*>Line two$/);

  // The text and the break were one batch: one step back restores the paragraph.
  await page.getByTestId("undo").click();
  await expect(paragraph).toHaveText(original);
  await expect(paragraph.locator("br")).toHaveCount(0);
  await expect(page.getByTestId("undo")).toBeDisabled();
  await page.getByTestId("redo").click();
  await expect(paragraph.locator("br")).toHaveCount(1);

  // Ctrl+Enter commits as well.
  await paragraph.dblclick();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  await page.keyboard.press("Control+Enter");
  await expect(paragraph).not.toHaveAttribute("contenteditable", /.*/);
  await expect(paragraph).toContainText("Line two!");
  await expect(paragraph.locator("br")).toHaveCount(1);

  // A button is one line: Enter commits.
  const buttonId = await hero.getByText("Book a demo").getAttribute("data-n");
  const button = frame.locator(`[data-n="${buttonId}"]`);
  await button.dblclick();
  await page.keyboard.type("Talk to us");
  await page.keyboard.press("Enter");
  await expect(button).not.toHaveAttribute("contenteditable", /.*/);
  await expect(button).toHaveText("Talk to us");
  await expect(button.locator("br")).toHaveCount(0);

  // Escape puts everything back and records nothing.
  await settled(page);
  const heading = hero.locator("h1");
  const title = await heading.innerText();
  await heading.dblclick();
  await page.keyboard.type("Thrown away");
  await page.keyboard.press("Escape");
  await expect(heading).toHaveText(title);
  await expect(page.getByTestId("redo")).toBeDisabled();
});

test("text: a line break, done and cancel with the mouse alone", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const paragraph = canvas(page).locator("section").first().locator("p").first();
  const original = await paragraph.innerText();

  await paragraph.dblclick();
  await page.keyboard.type("Above");
  await page.getByTestId("edit-break").click();
  await expect(paragraph.locator("br")).not.toHaveCount(0);
  // The caret stayed in the text: typing carries on after the break.
  await page.keyboard.type("Below");
  await expect(paragraph).toHaveAttribute("contenteditable", "true");
  await page.getByTestId("edit-done").click();
  await expect(paragraph).not.toHaveAttribute("contenteditable", /.*/);
  await settled(page);
  await expect
    .poll(() => paragraph.evaluate((el) => el.innerHTML))
    .toMatch(/^Above<br[^>]*>Below$/);
  await page.getByTestId("undo").click();
  await expect(paragraph).toHaveText(original);

  await paragraph.dblclick();
  await page.keyboard.type("Never kept");
  await page.getByTestId("edit-cancel").click();
  await expect(paragraph).not.toHaveAttribute("contenteditable", /.*/);
  await expect(paragraph).toHaveText(original);
  await expect(page.getByTestId("undo")).toBeDisabled();

  // One line by nature: no "New line" on a button.
  await canvas(page).locator("section").first().getByText("Book a demo").dblclick();
  await expect(page.getByTestId("edit-done")).toBeVisible();
  await expect(page.getByTestId("edit-break")).toHaveCount(0);
  await page.getByTestId("edit-cancel").click();
});

test("text: pasting keeps the words and drops the formatting", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const paragraph = canvas(page).locator("section").first().locator("p").first();
  await paragraph.dblclick();
  await paragraph.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/html", "<b style='color:red'>Bold</b> <script>1</script>words");
    data.setData("text/plain", "Bold words");
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await page.keyboard.press("Control+Enter");
  await expect(paragraph).toHaveText("Bold words");
  expect(await paragraph.evaluate((el) => el.children.length)).toBe(0);
});

test("library: save an element, drag the copy in, rename, delete", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const hero = frame.locator("section").first();
  const source = hero.getByText("Start free trial");

  // Give the element a rule that only applies on Mobile, and one for hover.
  await source.click();
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await addDeclaration(page, "letter-spacing", "3px");
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await state(page, ":hover").click();
  await addDeclaration(page, "outline-color", "rgb(1, 2, 3)");
  await state(page, "None").click();

  await page.getByTestId("tb-more").click();
  await page.getByRole("menuitem", { name: /library/i }).click();
  await expect(page.getByTestId("library-dialog")).toBeVisible();
  await page.getByTestId("library-name").fill("Trial button");
  await page.getByTestId("library-category").fill("Buttons");
  await page.getByTestId("library-save").click();
  await expect(page.getByTestId("library-dialog")).toHaveCount(0);
  await expect(page.getByTestId("toast").filter({ hasText: "Trial button" })).toBeVisible();

  // It is in "My library", under its category, and survives a reload.
  await page.getByRole("tab", { name: "My library" }).click();
  const tile = page.locator('[data-testid^="tile-mine-"]');
  await expect(tile).toHaveCount(1);
  await expect(tile).toContainText("Trial button");
  await expect(page.getByTestId("add-panel")).toContainText("Buttons");
  await page.reload();
  await expect(frame.locator("body[data-n]")).toBeVisible();
  await page.getByRole("tab", { name: "My library" }).click();
  await expect(tile).toHaveCount(1);

  // Drag it onto the page, next to the heading.
  const before = await nodeCount(page);
  const heading = hero.locator("h1");
  const box = (await heading.boundingBox())!;
  await drag(page, await centerOf(page.locator('[data-testid^="add-mine-"]')), {
    x: box.x + 40,
    y: box.y + box.height - 6,
  });
  await expect(hero.getByText("Start free trial")).toHaveCount(2);
  await settled(page);
  expect(await nodeCount(page)).toBe(before + 2);

  const copy = heading.locator("xpath=following-sibling::*[1]");
  await expect(copy).toHaveText("Start free trial");
  const original = hero.getByText("Start free trial").last();
  for (const property of ["background-color", "color", "border-radius", "padding-left"])
    expect(await computedStyle(copy, property)).toBe(await computedStyle(original, property));
  expect(await computedStyle(copy, "letter-spacing")).toBe("normal");

  // The hover rule came along.
  await copy.click();
  await state(page, ":hover").click();
  await expect.poll(() => computedStyle(copy, "outline-color")).toBe("rgb(1, 2, 3)");
  await state(page, "None").click();

  // And so did the Mobile one.
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await expect.poll(() => computedStyle(copy, "letter-spacing")).toBe("3px");
  await page.getByRole("radio", { name: /Desktop/ }).click();

  // One undo takes the whole inserted copy away.
  await page.getByTestId("undo").click();
  await expect(hero.getByText("Start free trial")).toHaveCount(1);

  // Rename and move it.
  await page.locator('[data-testid^="more-mine-"]').click();
  await page.getByRole("menuitem", { name: "Rename or move…" }).click();
  await page.getByTestId("library-name").fill("Call to action");
  await page.getByTestId("library-category").fill("Actions");
  await page.getByTestId("library-save").click();
  await expect(tile).toContainText("Call to action");
  await expect(page.getByTestId("add-panel")).toContainText("Actions");
  await expect(page.getByTestId("add-panel")).not.toContainText("Buttons");

  // Delete asks first.
  await page.locator('[data-testid^="more-mine-"]').click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(page.getByTestId("library-delete-dialog")).toBeVisible();
  await page.getByTestId("library-delete-confirm").click();
  await expect(tile).toHaveCount(0);
});

test("library: 'Add to library' is in the right-click menu, classes are explained", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  await frame.locator("header nav").getByText("Customers").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to library…" }).click();
  await expect(page.getByTestId("library-dialog")).toBeVisible();
  // The name is suggested and the form can be sent with the mouse alone.
  await expect(page.getByTestId("library-name")).not.toHaveValue("");
  await page.getByTestId("library-categories").locator("button").first().click();
  await expect(page.getByTestId("library-category")).not.toHaveValue("");
  await page.getByTestId("library-save").click();
  await page.getByRole("tab", { name: "My library" }).click();
  await expect(page.locator('[data-testid^="tile-mine-"]')).toHaveCount(1);
  // Click to add: it goes after the selection.
  await page.locator('[data-testid^="add-mine-"]').click();
  await expect(frame.locator("header nav a").filter({ hasText: "Customers" })).toHaveCount(2);
});

test("library: hide a built-in, show hidden, restore", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await expect(page.getByTestId("tile-link")).toBeVisible();
  await expect(page.getByTestId("add-hidden-bar")).toHaveCount(0);

  await page.getByTestId("tile-link").hover();
  await page.getByTestId("more-link").click();
  await page.getByRole("menuitem", { name: "Hide from this site" }).click();
  await expect(page.getByTestId("tile-link")).toHaveCount(0);
  await expect(page.getByTestId("add-show-hidden")).toContainText("1");

  // Hidden stays hidden after a reload.
  await page.reload();
  await expect(page.getByTestId("add-show-hidden")).toBeVisible();
  await expect(page.getByTestId("tile-link")).toHaveCount(0);

  await page.getByTestId("add-show-hidden").click();
  await expect(page.getByTestId("tile-link")).toBeVisible();
  await expect(page.getByTestId("tile-link")).toHaveAttribute("data-hidden", "true");
  await page.getByTestId("tile-link").hover();
  await page.getByTestId("more-link").click();
  await expect(page.getByRole("menuitem", { name: "Show again" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByTestId("add-restore").click();
  await expect(page.getByTestId("add-hidden-bar")).toHaveCount(0);
  await expect(page.getByTestId("tile-link")).toBeVisible();
  await expect(page.getByTestId("tile-link")).not.toHaveAttribute("data-hidden", "true");
});

test("undo and redo: buttons, right-click menu and palette; insert and duplicate are one step", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const undo = page.getByTestId("undo");
  const redo = page.getByTestId("redo");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  const start = await nodeCount(page);

  // Insert a whole section by clicking: many nodes and styles, one step.
  await page.getByRole("tab", { name: "Sections" }).click();
  await page.getByTestId("add-hero-split").click();
  await expect(frame.locator("h1")).toHaveCount(2);
  await settled(page);
  expect(await nodeCount(page)).toBeGreaterThan(start + 3);
  await undo.click();
  await expect(frame.locator("h1")).toHaveCount(1);
  await expect.poll(() => nodeCount(page)).toBe(start);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(frame.locator("h1")).toHaveCount(2);
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect.poll(() => nodeCount(page)).toBe(start);

  // Duplicate a section from the toolbar: one step too.
  // (Its own padding: a click there selects the section, not something in it.)
  await frame
    .locator("section")
    .first()
    .click({ position: { x: 10, y: 10 } });
  await expect(page.getByTestId("inspector")).toContainText("Section");
  await page.getByTestId("tb-duplicate").click();
  await expect(frame.locator("h1")).toHaveCount(2);
  await settled(page);
  await undo.click();
  await expect(frame.locator("h1")).toHaveCount(1);
  await expect.poll(() => nodeCount(page)).toBe(start);
  await expect(undo).toBeDisabled();

  // The right-click menu has both, enabled only when there is something to do.
  await redo.click();
  await expect(frame.locator("h1")).toHaveCount(2);
  await frame.locator("header nav").getByText("Customers").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /^Redo/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.getByRole("menuitem", { name: /^Undo/ }).click();
  await expect(frame.locator("h1")).toHaveCount(1);
  await frame.locator("header nav").getByText("Customers").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Redo/ }).click();
  await expect(frame.locator("h1")).toHaveCount(2);

  // And the palette.
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-input").fill("Undo");
  await page.getByRole("option", { name: /^Undo/ }).click();
  await expect(frame.locator("h1")).toHaveCount(1);
  await expect(undo).toBeDisabled();
});

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

test("floating toolbar stays off the selection and inside the stage at every breakpoint", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const toolbar = page.getByTestId("floating-toolbar");
  const stage = page.getByTestId("stage");

  const check = async (target: Locator, where: string) => {
    // The demo page hides its navigation on Mobile.
    if (!(await target.isVisible())) return;
    await target.scrollIntoViewIfNeeded();
    await target.click({ position: { x: 6, y: 6 } });
    await expect(toolbar).toBeVisible();
    // Placement follows a measured size: give it the frame it needs.
    await page.waitForTimeout(150);
    const bar = (await toolbar.boundingBox())!;
    const selection = (await target.boundingBox())!;
    const bounds = (await stage.boundingBox())!;
    const side = await toolbar.getAttribute("data-side");
    expect(side, where).toMatch(/^(docked|above|below|inside)$/);
    // "inside" is the last resort, for a selection that fills the stage top to bottom.
    if (side !== "inside")
      expect(overlap(bar, selection), `${where}: covers selection`).toBe(false);
    // The label sits on the selection's top-left corner, just above it.
    const label = { x: selection.x, y: selection.y - 18, width: 60, height: 18 };
    if (side === "above") expect(overlap(bar, label), `${where}: covers label`).toBe(false);
    expect(bar.x, where).toBeGreaterThanOrEqual(bounds.x - 0.5);
    expect(bar.y, where).toBeGreaterThanOrEqual(bounds.y - 0.5);
    expect(bar.x + bar.width, where).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5);
    expect(bar.y + bar.height, where).toBeLessThanOrEqual(bounds.y + bounds.height + 0.5);
  };

  for (const breakpoint of ["Desktop", "Tablet", "Mobile"]) {
    await page.getByRole("radio", { name: new RegExp(breakpoint) }).click();
    await page.waitForTimeout(300);
    // At the very top of the page there is no room above.
    await check(frame.locator("header nav a").first(), `${breakpoint} nav link`);
    await check(frame.locator("h1"), `${breakpoint} heading`);
    await check(frame.locator("section").first().locator("p").first(), `${breakpoint} paragraph`);
    await check(frame.locator("section").first(), `${breakpoint} section`);
    await check(frame.locator("section").last(), `${breakpoint} last section`);
  }

  // It follows the selection when the stage scrolls.
  await page.getByRole("radio", { name: /Desktop/ }).click();
  const heading = frame.locator("h1");
  await check(heading, "before scroll");
  const first = (await toolbar.boundingBox())!;
  await stage.hover();
  await page.mouse.wheel(0, 60);
  await expect.poll(async () => (await toolbar.boundingBox())?.y).not.toBe(first.y);
  const bar = (await toolbar.boundingBox())!;
  expect(overlap(bar, (await heading.boundingBox())!)).toBe(false);
});

test("state preview shows the hover style without hovering", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const button = frame.locator("section").first().getByText("Start free trial");
  await button.click();
  const resting = await computedStyle(button, "background-color");

  await state(page, ":hover").click();
  await addDeclaration(page, "background-color", "rgb(10, 200, 30)");
  // The pointer is over the Inspector, not the button.
  await expect.poll(() => computedStyle(button, "background-color")).toBe("rgb(10, 200, 30)");

  // Back to None: the page shows the element at rest again.
  await state(page, "None").click();
  await expect.poll(() => computedStyle(button, "background-color")).toBe(resting);

  // :active and :focus-visible are there too, and each previews its own rules.
  await state(page, ":active").click();
  await expect.poll(() => computedStyle(button, "background-color")).toBe(resting);
  await addDeclaration(page, "background-color", "rgb(200, 10, 30)");
  await expect.poll(() => computedStyle(button, "background-color")).toBe("rgb(200, 10, 30)");
  await expect(state(page, ":focus-visible")).toBeVisible();
  await state(page, ":hover").click();
  await expect.poll(() => computedStyle(button, "background-color")).toBe("rgb(10, 200, 30)");

  // Selecting something else ends the preview and resets the state.
  await frame.locator("h1").click({ position: { x: 6, y: 6 } });
  await expect.poll(() => computedStyle(button, "background-color")).toBe(resting);
  await expect(state(page, "None")).toBeChecked();
  await button.click();
  await expect(state(page, "None")).toBeChecked();
  // Off the button, so that a real hover is not what is being measured.
  await page.getByTestId("inspector").locator(".insp-title").hover();
  // (The demo button fades between colors, hence the wait.)
  await expect.poll(() => computedStyle(button, "background-color")).toBe(resting);
});

test("an Add-panel item dropped on the Layers tree lands where the line showed", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const frame = canvas(page);
  const row = page.getByTestId("layer-row").filter({ hasText: "Customers" }).first();
  const box = (await row.boundingBox())!;
  const from = await centerOf(page.getByTestId("add-link"));
  const to = { x: box.x + box.width / 2, y: box.y + box.height - 3 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 14 });
  await page.waitForTimeout(120);
  // The same indicator a layer drag shows.
  await expect(row).toHaveAttribute("data-drop", "after");
  await page.mouse.up();

  await expect(frame.locator("header nav a")).toHaveCount(5);
  const texts = await frame.locator("header nav a").allInnerTexts();
  const at = texts.indexOf("Customers");
  expect(at).toBeGreaterThanOrEqual(0);
  expect(texts[at + 1]).not.toBe(undefined);
  expect(["Product", "Customers", "Pricing", "Changelog"]).not.toContain(texts[at + 1]);
  await settled(page);

  // Onto the middle of a container row: inside it, at the end.
  const nav = page.getByTestId("layer-row").filter({ hasText: /^Nav/ }).first();
  const navBox = (await nav.boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(navBox.x + navBox.width / 2, navBox.y + navBox.height / 2, { steps: 14 });
  await expect(nav).toHaveAttribute("data-drop", "inside");
  await page.mouse.up();
  await expect(frame.locator("header nav a")).toHaveCount(6);
  expect(["Product", "Customers", "Pricing", "Changelog"]).not.toContain(
    (await frame.locator("header nav a").allInnerTexts())[5],
  );
  // The drag is over: no line is left behind.
  await expect(page.locator('[data-testid="layer-row"][data-drop]')).toHaveCount(0);
});

test("the demo says plainly that versions need an Engine", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await page.getByTestId("save-version").click();
  await expect(page.getByTestId("version-demo")).toBeVisible();
  await expect(page.getByTestId("version-save")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Versions" }).click();
  await expect(page.getByTestId("versions-demo")).toBeVisible();
  await expect(page.getByTestId("versions-publish")).toHaveCount(0);
});
