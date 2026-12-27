import { type Page, test } from "@playwright/test";
import {
  authored,
  box,
  canvas,
  center,
  css,
  dragHandle,
  dragTo,
  drop,
  expect,
  handle,
  open,
  overlay,
  paste,
  scaleOf,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

/** What someone building an ordinary page runs into first. */

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);
const near = (value: string | number, target: number, slack = 2) =>
  expect(Math.abs(Number.parseFloat(String(value)) - target)).toBeLessThanOrEqual(slack);

/** A section as the library makes them: the space above and below follows the window. */
const BAR = `<section id="s" style="box-sizing:border-box;padding:clamp(56px,8vw,104px) clamp(20px,5vw,40px);background:#000;color:#fff">
<h2 id="logo" style="margin:0;font-size:40px">Hello</h2><h2 id="home" style="margin:0;font-size:30px">Home</h2><h2 id="about" style="margin:0;font-size:30px">About us</h2></section>
<section id="next" style="padding:20px;background:#eee"><p id="p">The next section</p></section>`;

async function start(page: Page, html: string): Promise<void> {
  await open(page, 21, "free");
  await paste(page, html);
  await page.keyboard.press("Escape");
  await canvas(page)
    .locator("#s")
    .evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - 60));
  await page.waitForTimeout(150);
}

async function breakpoint(page: Page, id: string): Promise<void> {
  await page.locator(`[role=radiogroup][aria-label="Breakpoint"] [data-value="${id}"]`).click();
  await settled(page);
  await page.waitForTimeout(400);
}

/** Everything in the section is inside it, on the screen, and not on top of anything else. */
async function tidy(page: Page, ids: readonly string[]): Promise<void> {
  const section = await box(el(page, "s"));
  const boxes = await Promise.all(ids.map((id) => box(el(page, id))));
  for (const each of boxes) {
    expect(each.x).toBeGreaterThanOrEqual(section.x - 1);
    expect(each.y).toBeGreaterThanOrEqual(section.y - 1);
    expect(each.x + each.width).toBeLessThanOrEqual(section.x + section.width + 1);
    expect(each.y + each.height).toBeLessThanOrEqual(section.y + section.height + 1);
  }
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1))
      expect(
        a.x + a.width <= b.x + 1 ||
          b.x + b.width <= a.x + 1 ||
          a.y + a.height <= b.y + 1 ||
          b.y + b.height <= a.y + 1,
      ).toBe(true);
  });
  await expect(overlay(page, ".warn")).toHaveCount(0);
  expect((await box(el(page, "next"))).y).toBeGreaterThanOrEqual(section.y + section.height - 1);
}

test("a bar built by hand can be made low, and fits a tablet and a phone", async ({ page }) => {
  await start(page, BAR);
  const scale = await scaleOf(page);
  const section = await box(el(page, "s"));
  const spots: [string, number][] = [
    ["logo", 0.12],
    ["home", 0.45],
    ["about", 0.7],
  ];
  for (const [id, x] of spots) {
    const from = await center(el(page, id));
    // Grab the words, which start at the left of the heading's box.
    const left = (await box(el(page, id))).x;
    await dragTo(
      page,
      { x: left + 20 * scale, y: from.y },
      { x: section.x + section.width * x, y: section.y + 40 * scale },
    );
    await drop(page);
  }
  await tidy(page, ["logo", "home", "about"]);
  await shot(page, "bar-placed");

  // The section's bottom edge follows the pointer, up to what is in it.
  await el(page, "s").click({ position: { x: 300, y: 200 } });
  await expect(handle(page, "resize:s")).toBeVisible();
  const tall = (await box(el(page, "s"))).height / scale;
  await dragHandle(page, "resize:s", 0, -(tall - 90));
  await shot(page, "bar-low");
  near((await box(el(page, "s"))).height / scale, 90, 4);
  await tidy(page, ["logo", "home", "about"]);

  await breakpoint(page, "tablet");
  await shot(page, "bar-tablet");
  await tidy(page, ["logo", "home", "about"]);
  await breakpoint(page, "mobile");
  await shot(page, "bar-phone");
  await tidy(page, ["logo", "home", "about"]);
});

test("a section of ordinary content gives up its own space when it is made lower", async ({
  page,
}) => {
  await start(
    page,
    `<section id="s" style="padding:80px 20px;background:#eef"><p id="t" style="margin:0;height:60px">Text</p></section><section id="next"><p>After</p></section>`,
  );
  const scale = await scaleOf(page);
  await el(page, "s").click({ position: { x: 6, y: 6 } });
  // Nothing to drag at the sides: a section runs across the page.
  await expect(handle(page, "resize:s")).toBeVisible();
  await expect(handle(page, "resize:e")).toHaveCount(0);
  const before = await box(el(page, "t"));
  await dragHandle(page, "resize:s", 0, -50);
  near((await box(el(page, "s"))).height / scale, 170);
  near((await box(el(page, "t"))).y, before.y);
  expect(await authored(el(page, "s"), "padding-bottom")).toBe("30px");
  await undo(page);
  near((await box(el(page, "s"))).height / scale, 220);
  await dragHandle(page, "resize:s", 0, 60);
  near((await box(el(page, "s"))).height / scale, 280);
  expect(await authored(el(page, "s"), "height")).toBe("");
  // More in it than that, and it grows.
  await el(page, "t").evaluate((node) => {
    node.style.height = "500px";
  });
  expect((await box(el(page, "s"))).height / scale).toBeGreaterThan(600);
});

test("the edge between two sections is dragged without selecting first", async ({ page }) => {
  await start(
    page,
    `<section id="s" style="min-height:200px;background:#eef"><p id="t">Text</p></section><section id="next" style="min-height:120px;background:#fee"><p>After</p></section>`,
  );
  const scale = await scaleOf(page);
  const section = await box(el(page, "s"));
  const edge = { x: section.x + section.width * 0.25, y: section.y + section.height };
  await page.mouse.move(edge.x, edge.y - 4);
  await page.mouse.move(edge.x, edge.y);
  await expect(overlay(page, ".edge")).toHaveCount(1);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y - 40 * scale, { steps: 4 });
  await page.mouse.move(edge.x, edge.y - 80 * scale, { steps: 4 });
  await drop(page);
  near((await box(el(page, "s"))).height / scale, 120, 3);
});

const PICTURE = `<section id="s" style="padding:40px;min-height:360px;background:#fff"><img id="i" alt="" style="width:240px;height:160px;object-fit:cover;background:#8ac" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 2'%3E%3Crect width='3' height='2' fill='%2388aacc'/%3E%3C/svg%3E"></section>`;

test("the corners of a picture are rounded by dragging a dot in it", async ({ page }) => {
  await start(page, PICTURE);
  await el(page, "i").click();
  await expect(overlay(page, ".sp.radius")).toHaveCount(4);
  await expect(overlay(page, ".sp.padding")).toHaveCount(0);
  await shot(page, "radius-dots");
  await dragHandle(page, "radius:tl", 30, 30);
  near(await css(el(page, "i"), "border-top-left-radius"), 30, 3);
  near(await css(el(page, "i"), "border-bottom-right-radius"), 30, 3);
});

test("the toolbar has the shape of a picture", async ({ page }) => {
  await start(page, PICTURE);
  await el(page, "i").click();
  await page.getByTestId("tb-shape").click();
  await shot(page, "shape-menu");
  await page.getByTestId("shape-pill").click();
  await expect.poll(() => css(el(page, "i"), "border-top-left-radius")).toBe("9999px");
  await page.getByTestId("shape-circle").click();
  await expect.poll(() => css(el(page, "i"), "border-top-left-radius")).toBe("50%");
  const round = await box(el(page, "i"));
  near(round.width, round.height);
  await page.getByTestId("shape-square").click();
  await expect.poll(() => css(el(page, "i"), "border-top-left-radius")).toBe("0px");
});

test("a color dragged in the toolbar is kept, and the Inspector shows the same", async ({
  page,
}) => {
  await start(page, BAR);
  await el(page, "s").click({ position: { x: 6, y: 6 } });
  await page.getByTestId("tb-fill").locator(".ui-color__swatch").click();
  const area = page.locator(".ui-picker__area");
  await expect(area).toBeVisible();
  await page.waitForTimeout(250);
  const at = await box(area);
  await page.mouse.move(at.x + 5, at.y + at.height - 5);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width * 0.5, at.y + at.height * 0.4, { steps: 5 });
  // Still being dragged: the picker is there and the Inspector already follows.
  await expect(area).toBeVisible();
  const field = page.getByTestId("color-fill");
  const live = await field.inputValue();
  expect(live).not.toMatch(/^(#000|rgb\(0 0 0)/);
  await page.mouse.move(at.x + at.width * 0.8, at.y + at.height * 0.2, { steps: 5 });
  await page.mouse.up();
  await settled(page);
  const kept = await field.inputValue();
  const [r, g, b] = [1, 3, 5].map((from) => Number.parseInt(kept.slice(from, from + 2), 16));
  expect(await css(el(page, "s"), "background-color")).toBe(`rgb(${r}, ${g}, ${b})`);
  expect(kept).not.toBe(live);
  await undo(page);
  await expect.poll(() => css(el(page, "s"), "background-color")).toBe("rgb(0, 0, 0)");
});

test("the font of a text is picked in the toolbar", async ({ page }) => {
  await start(page, BAR);
  await el(page, "logo").click({ position: { x: 10, y: 10 } });
  await page.getByTestId("tb-font").click();
  await page.getByTestId("font-pick-search").fill("mono");
  await shot(page, "font-picker");
  await page.getByTestId("font-choice").last().click();
  await expect.poll(() => css(el(page, "logo"), "font-family")).toContain("monospace");
  await expect(page.getByTestId("tb-font")).toContainText("ui-monospace");
});

test("the toolbar of the page is not on top of the Content screen", async ({ page }) => {
  await start(page, BAR);
  await el(page, "logo").click({ position: { x: 10, y: 10 } });
  await expect(page.getByTestId("floating-toolbar")).toBeVisible();
  await page.locator('[data-value="content"]').click();
  await expect(page.getByTestId("floating-toolbar")).toHaveCount(0);
});

/** The elements can be seen, and no two of them are on top of one another. */
async function apart(page: Page, targets: readonly ReturnType<typeof el>[]) {
  const boxes = await Promise.all(targets.map(box));
  const frame = await box(page.getByTestId("canvas-frame"));
  for (const [i, one] of boxes.entries()) {
    expect(one.x).toBeGreaterThanOrEqual(frame.x);
    expect(one.x + one.width).toBeLessThanOrEqual(frame.x + frame.width);
    for (const other of boxes.slice(i + 1))
      expect(
        one.x + one.width <= other.x + 1 ||
          other.x + other.width <= one.x + 1 ||
          one.y + one.height <= other.y + 1 ||
          other.y + other.height <= one.y + 1,
      ).toBe(true);
  }
  return boxes;
}

test("things side by side do not run into each other on a tablet, and stay a row on a phone", async ({
  page,
}) => {
  await start(page, BAR);
  const at = await box(el(page, "s"));
  const place = async (id: string, x: number) => {
    await dragTo(page, await center(el(page, id)), { x: at.x + x, y: at.y + 60 });
    await drop(page);
    await settled(page);
  };
  await place("logo", 90);
  await place("home", 260);
  await place("about", 350);
  const all = ["logo", "home", "about"].map((id) => el(page, id));
  await apart(page, all);
  await breakpoint(page, "tablet");
  await apart(page, all);
  await breakpoint(page, "mobile");
  const [logo, home] = await apart(page, all);
  expect(home!.x).toBeGreaterThan(logo!.x + logo!.width);
});

test("a copy and an aligned thing keep clear of the others on smaller screens too", async ({
  page,
}) => {
  await start(page, BAR);
  const at = await box(el(page, "s"));
  const place = async (id: string, x: number) => {
    await dragTo(page, await center(el(page, id)), { x: at.x + x, y: at.y + 60 });
    await drop(page);
    await settled(page);
  };
  await place("logo", 90);
  await place("home", 230);
  await place("about", 700);
  // Alt-drag makes a copy, close beside the original.
  const copies = canvas(page).locator("#s > h2", { hasText: "Home" });
  await page.keyboard.down("Alt");
  await dragTo(page, await center(el(page, "home")), { x: at.x + 330, y: at.y + 60 });
  await drop(page);
  await page.keyboard.up("Alt");
  await shot(page, "copy-desktop");
  await expect(copies).toHaveCount(2);
  await el(page, "about").click({ position: { x: 10, y: 10 } });
  await page.getByTestId("tb-align").click();
  await page.getByTestId("align-x-end").click();
  await settled(page);
  await page.keyboard.press("Escape");
  const all = [el(page, "logo"), copies.nth(0), copies.nth(1), el(page, "about")];
  await apart(page, all);
  await breakpoint(page, "tablet");
  await shot(page, "copy-tablet");
  await apart(page, all);
  await breakpoint(page, "mobile");
  await apart(page, all);
});

test("the toolbar of a section is not on top of the next one", async ({ page }) => {
  await start(page, BAR);
  await canvas(page)
    .locator("#s")
    .evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY));
  await el(page, "s").click({ position: { x: 300, y: 6 } });
  const bar = page.getByTestId("floating-toolbar");
  await expect(bar).toHaveAttribute("data-side", "docked");
  await page.waitForTimeout(150);
  await apart(page, [bar, el(page, "s"), el(page, "next")]);
  await shot(page, "toolbar-docked");
});
