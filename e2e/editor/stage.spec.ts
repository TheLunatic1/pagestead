import { expect, type Page, test } from "@playwright/test";
import { canvas, openStudio, settled } from "./helpers.ts";

const SHOTS = "e2e/editor/screenshots/shell";
const frameBox = async (page: Page) => (await page.getByTestId("canvas-frame").boundingBox())!;
const zoomOf = async (page: Page) =>
  Number(await page.getByTestId("stage").getAttribute("data-zoom"));
const innerWidth = (page: Page, testId = "canvas-frame", nth = 0) =>
  page
    .frameLocator(`[data-testid="${testId}"] >> nth=${nth}`)
    .locator("html")
    .evaluate(() => window.innerWidth);
const scrollOf = (page: Page) =>
  page.getByTestId("stage").evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));

test.beforeEach(async ({ page }) => {
  await openStudio(page, { fresh: true });
});

test("zoom: buttons, 100%, the wheel over the stage and over the page, and fit", async ({
  page,
}) => {
  const fitted = await frameBox(page);
  expect(await innerWidth(page)).toBe(1280);

  await page.getByTestId("zoom-100").click();
  await expect.poll(() => zoomOf(page)).toBe(1);
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  await expect(page.getByTestId("status-zoom")).toHaveText("100%");
  expect((await frameBox(page)).width).toBeCloseTo(1280, 0);

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => zoomOf(page)).toBe(1.25);
  // The page still believes its window is 1280 wide: zoom is a magnifier.
  expect(await innerWidth(page)).toBe(1280);

  // The wheel with Ctrl, pointer over the page itself: the frame reports it to the stage.
  const box = await frameBox(page);
  const at = { x: 700, y: box.y + 300 };
  await page.mouse.move(at.x, at.y);
  const before = await zoomOf(page);
  const under = await canvas(page)
    .locator("html")
    .evaluate((_, point) => document.elementFromPoint(point.x, point.y)?.getAttribute("data-n"), {
      x: (at.x - box.x) / before,
      y: (at.y - box.y) / before,
    });
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 300);
  await page.keyboard.up("Control");
  await expect.poll(() => zoomOf(page)).toBeLessThan(before);
  // What was under the pointer is still under it.
  const after = await frameBox(page);
  const zoom = await zoomOf(page);
  const still = await canvas(page)
    .locator("html")
    .evaluate((_, point) => document.elementFromPoint(point.x, point.y)?.getAttribute("data-n"), {
      x: (at.x - after.x) / zoom,
      y: (at.y - after.y) / zoom,
    });
  expect(still).toBe(under);

  // Over the stage's own background, outside any frame.
  await page.getByTestId("status-zoom").click();
  await page.getByRole("menuitem", { name: "25%", exact: true }).click();
  await expect.poll(() => zoomOf(page)).toBe(0.25);
  const stage = (await page.getByTestId("stage").boundingBox())!;
  await page.mouse.move(stage.x + 30, stage.y + 200);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(0.25);

  await page.getByTestId("zoom-fit").click();
  await expect.poll(async () => (await frameBox(page)).width).toBe(fitted.width);
});

test("pan: scrollbars, the hand tool, Space and the middle button", async ({ page }) => {
  await page.getByTestId("status-zoom").click();
  await page.getByRole("menuitem", { name: "200%", exact: true }).click();
  await expect.poll(() => zoomOf(page)).toBe(2);
  const stage = page.getByTestId("stage");
  // Zoomed in, the stage overflows both ways and scrolls like any other pane.
  const room = await stage.evaluate((el) => ({
    x: el.scrollWidth - el.clientWidth,
    y: el.scrollHeight - el.clientHeight,
  }));
  expect(room.x).toBeGreaterThan(500);
  expect(room.y).toBeGreaterThan(300);
  await stage.evaluate((el) => el.scrollTo(400, 300));
  expect(await scrollOf(page)).toEqual({ left: 400, top: 300 });

  const box = (await stage.boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // The hand tool, by mouse alone.
  await page.getByTestId("stage-hand").click();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x - 120, middle.y - 80, { steps: 5 });
  await page.mouse.up();
  expect(await scrollOf(page)).toEqual({ left: 520, top: 380 });
  // A drag with the hand never selects or moves anything on the page.
  await expect(page.getByTestId("floating-toolbar")).toHaveCount(0);
  await page.getByTestId("stage-hand").click();
  await expect(page.getByTestId("stage-pan")).toHaveCount(0);

  // Space held, with the keyboard in the page (after a click in it).
  await canvas(page).locator("h1").first().click();
  await page.keyboard.down("Space");
  await expect(page.getByTestId("stage-pan")).toBeVisible();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 100, middle.y + 50, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(page.getByTestId("stage-pan")).toHaveCount(0);
  expect(await scrollOf(page)).toEqual({ left: 420, top: 330 });

  // The middle button, pressed on the page inside the frame.
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(middle.x - 60, middle.y - 40, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(() => scrollOf(page)).toEqual({ left: 480, top: 370 });
});

test("frame width: the breakpoint's own, dragged free, typed, and reset", async ({ page }) => {
  const width = page.getByTestId("frame-width");
  await expect(width).toHaveValue("1280");
  await page.getByRole("radio", { name: /Tablet/ }).click();
  await expect(width).toHaveValue("768");
  expect(await innerWidth(page)).toBe(768);
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await expect(width).toHaveValue("1280");

  // Drag the right edge inwards: any width, with the readout following.
  const box = await frameBox(page);
  const grip = { x: box.x + box.width - 4, y: box.y + box.height / 2 };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x - 100, grip.y, { steps: 6 });
  const dragged = Number(await width.inputValue());
  expect(dragged).toBeLessThan(1280);
  expect(dragged).toBeGreaterThan(1000);
  expect(await innerWidth(page)).toBe(dragged);
  // The edge is where the pointer is.
  const edge = await frameBox(page);
  expect(Math.abs(edge.x + edge.width - 4 - (grip.x - 100))).toBeLessThan(3);
  // Narrow enough to be a tablet: styles now go to that breakpoint.
  await page.mouse.move(grip.x - 180, grip.y, { steps: 6 });
  const narrow = Number(await width.inputValue());
  expect(narrow).toBeLessThanOrEqual(991);
  expect(narrow).toBeGreaterThan(767);
  await expect(page.getByTestId("status-breakpoint")).toHaveText("Tablet");
  // Past two breakpoints in one move.
  await page.mouse.move(grip.x - 280, grip.y, { steps: 2 });
  await page.mouse.up();
  expect(Number(await width.inputValue())).toBeLessThanOrEqual(767);
  await expect(page.getByTestId("status-breakpoint")).toHaveText("Mobile");
  await page.screenshot({ path: `${SHOTS}/stage-free-width.png` });

  await width.fill("500");
  await width.press("Enter");
  expect(await innerWidth(page)).toBe(500);
  await expect(page.getByTestId("status-breakpoint")).toHaveText("Mobile");
  await page.getByTestId("frame-width-reset").click();
  await expect(width).toHaveValue("390");
  await expect(page.getByTestId("frame-width-reset")).toHaveCount(0);
});

test("side by side: every breakpoint a true viewport, selection and edits in every frame", async ({
  page,
}) => {
  await page.getByRole("radio", { name: "All breakpoints side by side" }).click();
  await expect(page.locator("iframe.stage-iframe")).toHaveCount(3);
  const desktop = page.frameLocator('iframe.stage-iframe[data-breakpoint="base"]');
  const tablet = page.frameLocator('iframe.stage-iframe[data-breakpoint="tablet"]');
  const mobile = page.frameLocator('iframe.stage-iframe[data-breakpoint="mobile"]');
  for (const frame of [desktop, tablet, mobile])
    await expect(frame.locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  const widthIn = (frame: typeof desktop) =>
    frame.locator("html").evaluate(() => window.innerWidth);
  expect(await widthIn(desktop)).toBe(1280);
  expect(await widthIn(tablet)).toBe(768);
  expect(await widthIn(mobile)).toBe(390);
  // Media queries are true in each: the demo page hides its navigation links on a phone.
  await expect(desktop.locator("nav a").first()).toBeVisible();
  await expect(mobile.locator("nav a").first()).toBeHidden();
  await expect(page.getByTestId("canvas-frame")).toHaveAttribute("data-breakpoint", "base");
  await page.screenshot({ path: `${SHOTS}/stage-side-by-side.png` });

  // A click in another frame makes it the active one, and selects there and everywhere.
  await tablet.locator("h1").first().click();
  await expect(page.getByTestId("canvas-frame")).toHaveAttribute("data-breakpoint", "tablet");
  await expect(page.getByTestId("status-breakpoint")).toHaveText("Tablet");
  await expect(page.getByTestId("floating-toolbar")).toBeVisible();
  const id = await tablet.locator("h1").first().getAttribute("data-n");
  expect(await page.getByTestId("breadcrumb").getByTestId("crumb").count()).toBeGreaterThan(1);

  // An edit lands in every frame at once: a style at this breakpoint only shows where it applies.
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-input").fill("style.set");
  await page.getByTestId("palette-command-style.set").click();
  await page.getByTestId("palette-field-declarations").fill('{ "color": "rgb(1, 2, 3)" }');
  await page.getByTestId("palette-run").click();
  await settled(page);
  const color = (frame: typeof desktop) =>
    frame.locator(`[data-n="${id}"]`).evaluate((el) => getComputedStyle(el).color);
  await expect.poll(() => color(tablet)).toBe("rgb(1, 2, 3)");
  await expect.poll(() => color(mobile)).toBe("rgb(1, 2, 3)");
  expect(await color(desktop)).not.toBe("rgb(1, 2, 3)");

  // Removing it is seen by all three, and so is undo.
  await page.keyboard.press("Delete");
  for (const frame of [desktop, tablet, mobile])
    await expect(frame.locator(`[data-n="${id}"]`)).toHaveCount(0);
  await page.getByTestId("undo").click();
  for (const frame of [desktop, tablet, mobile])
    await expect(frame.locator(`[data-n="${id}"]`)).toHaveCount(1);

  // The label of a frame activates it too; the frames keep their own widths.
  await page.getByTestId("frame-label-mobile").click();
  await expect(page.getByTestId("canvas-frame")).toHaveAttribute("data-breakpoint", "mobile");
  expect(await widthIn(tablet)).toBe(768);

  // Back to one frame.
  await page.getByRole("radio", { name: "One frame" }).click();
  await expect(page.locator("iframe.stage-iframe")).toHaveCount(1);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible();
  expect(await innerWidth(page)).toBe(390);
});

test("side by side: a breakpoint chosen in the status bar is scrolled into the stage", async ({
  page,
}) => {
  await page.getByRole("radio", { name: "All breakpoints side by side" }).click();
  const mobile = page.locator('iframe.stage-iframe[data-breakpoint="mobile"]');
  await expect(mobile).toBeAttached();
  await page.getByTestId("zoom-100").click();
  const stage = page.getByTestId("stage");
  await stage.evaluate((el) => el.scrollTo(0, 0));
  const shown = async () => {
    const view = (await stage.boundingBox())!;
    const frame = (await mobile.boundingBox())!;
    return frame.x >= view.x && frame.x + frame.width <= view.x + view.width;
  };
  await expect.poll(shown).toBe(false);
  await page.getByTestId("status-breakpoint").click();
  await page
    .getByRole("menuitemradio", { name: /Mobile/ })
    .or(page.getByRole("menuitem", { name: /Mobile/ }))
    .first()
    .click();
  await expect(mobile).toHaveAttribute("data-testid", "canvas-frame");
  await expect.poll(shown).toBe(true);
  // A frame that already shows is not moved by being made active.
  const left = (await mobile.boundingBox())!.x;
  await page.getByTestId("frame-label-mobile").click();
  expect((await mobile.boundingBox())!.x).toBe(left);
});

test("side by side: a frame scrolled out of the stage is paused and catches up when it returns", async ({
  page,
}) => {
  await page.getByRole("radio", { name: "All breakpoints side by side" }).click();
  const mobile = page.frameLocator('iframe.stage-iframe[data-breakpoint="mobile"]');
  await expect(mobile.locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("zoom-100").click();
  const stage = page.getByTestId("stage");
  await stage.evaluate((el) => el.scrollTo(0, 0));
  // At 100% the phone frame is far off to the right.
  await expect
    .poll(() =>
      page
        .locator('iframe.stage-iframe[data-breakpoint="mobile"]')
        .evaluate((el) => el.getBoundingClientRect().left > window.innerWidth),
    )
    .toBe(true);
  const headings = await mobile.locator("h1").count();
  await page.waitForTimeout(300);
  await canvas(page).locator("h1").first().click();
  await page.keyboard.press("Delete");
  await settled(page);
  await expect(canvas(page).locator("h1")).toHaveCount(headings - 1);
  // The paused frame was not told.
  await page.waitForTimeout(300);
  expect(await mobile.locator("h1").count()).toBe(headings);
  await stage.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
  await expect(mobile.locator("h1")).toHaveCount(headings - 1);
});

test("breakpoints: add, rename, change width and remove from the stage bar", async ({ page }) => {
  await page.getByTestId("breakpoints-open").click();
  const pop = page.getByTestId("breakpoints-popover");
  await pop.getByTestId("bp-add-label").fill("Small laptop");
  await pop.getByTestId("bp-add-width").fill("1100");
  await pop.getByTestId("bp-add").click();
  await expect(pop.getByTestId("bp-row-small-laptop")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/breakpoints.png` });

  await pop.getByTestId("bp-label-small-laptop").fill("Laptop");
  await pop.getByTestId("bp-label-small-laptop").press("Enter");
  await pop.getByTestId("bp-width-small-laptop").fill("1199");
  await pop.getByTestId("bp-width-small-laptop").press("Enter");
  await page.keyboard.press("Escape");
  await settled(page);
  const laptop = page.getByRole("radio", { name: /Laptop/ });
  await expect(laptop).toBeVisible();
  await laptop.click();
  // The frame takes a width inside the new breakpoint's range.
  const width = Number(await page.getByTestId("frame-width").inputValue());
  expect(width).toBeGreaterThan(991);
  expect(width).toBeLessThanOrEqual(1199);

  // Style something at Mobile, then remove Mobile and keep its styles at Tablet.
  await page.getByRole("radio", { name: /Mobile/ }).click();
  const heading = canvas(page).locator("h1").first();
  await heading.click();
  const id = await heading.getAttribute("data-n");
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-input").fill("style.set");
  await page.getByTestId("palette-command-style.set").click();
  await page.getByTestId("palette-field-declarations").fill('{ "outline-color": "rgb(9, 8, 7)" }');
  await page.getByTestId("palette-run").click();
  await settled(page);

  await page.getByTestId("breakpoints-open").click();
  await pop.getByTestId("bp-remove-mobile").click();
  await expect(pop.getByTestId("bp-confirm-mobile")).toContainText("style values are set");
  await pop.getByTestId("bp-remove-move").click();
  await expect(pop.getByTestId("bp-row-mobile")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await settled(page);
  await expect(page.getByRole("radio", { name: /Mobile/ })).toHaveCount(0);
  // The Studio fell back to a breakpoint that exists.
  await expect(page.getByTestId("status-breakpoint")).not.toHaveText("Mobile");
  await page.getByRole("radio", { name: /Tablet/ }).click();
  await expect
    .poll(() =>
      canvas(page)
        .locator(`[data-n="${id}"]`)
        .evaluate((el) => getComputedStyle(el).outlineColor),
    )
    .toBe("rgb(9, 8, 7)");

  // One undo brings the breakpoint and its styles back.
  await page.getByTestId("undo").click();
  await expect(page.getByRole("radio", { name: /Mobile/ })).toBeVisible();
});

test("shell: View menu, saved layout, themes, shortcut sheet, breadcrumb, palette", async ({
  page,
}) => {
  // Close a panel by its tab, bring it back from the View menu.
  await expect(page.getByTestId("layers-panel")).toBeVisible();
  await page.getByTestId("view-menu").click();
  await page.screenshot({ path: `${SHOTS}/view-menu.png` });
  await page.getByRole("menuitem", { name: "Layers" }).click();
  await expect(page.getByTestId("layers-panel")).toHaveCount(0);
  // The layout is kept: after a reload the panel is still closed.
  await page.waitForTimeout(200);
  await page.reload();
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("layers-panel")).toHaveCount(0);
  await page.getByTestId("view-menu").click();
  await page.getByRole("menuitem", { name: "Layers" }).click();
  await expect(page.getByTestId("layers-panel")).toBeVisible();
  // Every panel can be opened from the menu, and the layout can be reset.
  for (const name of ["Pages", "Versions", "Add", "Inspector"]) {
    await page.getByTestId("view-menu").click();
    await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.getByTestId("view-menu").click();
  await page.getByRole("menuitem", { name: "Reset panel layout" }).click();
  await expect(page.getByTestId("layers-panel")).toBeVisible();
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });

  // Light and dark, remembered.
  const theme = () => page.evaluate(() => document.documentElement.dataset.studioTheme);
  expect(await theme()).toBe("dark");
  await page.getByTestId("theme-toggle").click();
  expect(await theme()).toBe("light");
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/theme-light.png` });
  await page.reload();
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  expect(await theme()).toBe("light");
  await page.getByTestId("theme-toggle").click();
  expect(await theme()).toBe("dark");

  // The shortcut sheet, by mouse and by "?".
  await page.getByTestId("shortcuts-open").click();
  await expect(page.getByTestId("shortcuts")).toContainText("Undo");
  await page.screenshot({ path: `${SHOTS}/shortcuts.png` });
  await page.getByTestId("shortcuts-close").click();
  await expect(page.getByTestId("shortcuts")).toHaveCount(0);

  // The status bar: path of the selection, each part selects that ancestor.
  await canvas(page).locator("h1").first().click();
  const crumbs = page.getByTestId("breadcrumb").getByTestId("crumb");
  const depth = await crumbs.count();
  expect(depth).toBeGreaterThan(2);
  await expect(crumbs.last()).toHaveAttribute("aria-current", "true");
  await crumbs.nth(depth - 2).click();
  await expect(crumbs).toHaveCount(depth - 1);
  await expect(page.getByTestId("status-sync")).toHaveText(/saved in this browser/i);
  await page.screenshot({ path: `${SHOTS}/statusbar.png` });

  // New commands are in the palette with a form, filled in for the open page.
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-input").fill("page.update");
  await page.getByTestId("palette-command-page.update").click();
  await expect(page.getByTestId("palette-field-id")).not.toHaveValue("");
  await page.getByTestId("palette-field-title").fill("From the palette");
  await page.getByTestId("palette-run").click();
  await settled(page);
  await expect(page.getByTestId("page-select")).toContainText("From the palette");
  for (const name of ["page.remove", "page.duplicate", "page.arrange", "breakpoint.add"]) {
    await page.getByTestId("open-palette").click();
    await page.getByTestId("palette-input").fill(name);
    await expect(page.getByTestId(`palette-command-${name}`)).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("preview: the published page over the Studio, at device widths", async ({ page }) => {
  await page.getByTestId("preview-open").click();
  const preview = page.getByTestId("preview");
  await expect(preview).toBeVisible();
  await expect(page.getByTestId("preview-mode")).toHaveText(/rendered here/i);
  const frame = page.frameLocator('[data-testid="preview-frame"]');
  await expect(frame.locator("h1").first()).toBeVisible();
  // Published markup: no editing hooks, nothing of the canvas.
  expect(await frame.locator("[data-n]").count()).toBe(0);
  const width = () => frame.locator("html").evaluate(() => document.documentElement.clientWidth);
  expect(await width()).toBe(1600);
  await preview.getByRole("radio", { name: /Phone/ }).click();
  await expect.poll(width).toBe(390);
  await expect(frame.locator("nav a").first()).toBeHidden();
  await page.screenshot({ path: `${SHOTS}/preview-phone.png` });
  await preview.getByRole("radio", { name: /Tablet/ }).click();
  await expect.poll(width).toBe(768);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
});

test("revealing an element far down scrolls the page, never the frame out of its box", async ({
  page,
}) => {
  // Below 100% the frame is laid out larger than the box that clips it; a script scrolling
  // that box used to slide the page up and leave the lower part blank.
  await openStudio(page, { query: "?stress=420" });
  await page.getByTestId("zoom-fit").click();
  const frame = page.locator(".stage-frame").first();
  const rows = page.getByTestId("layers-panel").getByTestId("layer-row");
  // The tree draws only the rows in view: go to its end for the last element of the page.
  await rows.first().evaluate((row) => {
    let box: HTMLElement | null = row.parentElement;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    box?.scrollTo(0, box.scrollHeight);
  });
  await page.waitForTimeout(200);
  await rows.last().click();
  const inner = page.frames().find((candidate) => candidate.url().includes("/_canvas/"))!;
  await expect.poll(() => inner.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(await frame.evaluate((element) => element.scrollTop)).toBe(0);
  const box = (await frame.boundingBox())!;
  const iframe = (await page.getByTestId("canvas-frame").boundingBox())!;
  expect(Math.abs(iframe.y - box.y)).toBeLessThan(1);
});
