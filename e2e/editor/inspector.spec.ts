import { expect, type Locator, type Page, test } from "@playwright/test";
import { canvas, centerOf, computedStyle, openStudio, settled } from "./helpers.ts";

const DEMO_KEY = "cms.demo.document.v1";

/** Open a fresh demo and select the hero's heading. */
async function openOnHeading(page: Page): Promise<Locator> {
  await openStudio(page, { fresh: true });
  const heading = canvas(page).locator("h1").first();
  await heading.click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("inspector")).toContainText("Heading 1");
  return heading;
}

const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true }).click();

/** Press one button of a row of toggles, by the CSS value it sets. */
const toggle = (page: Page, property: string, value: string) =>
  page.getByTestId(`style-${property}`).locator(`[data-value="${value}"]`).click();

async function choose(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

const field = (page: Page, property: string) => page.getByTestId(`style-${property}`);

/**
 * The value a number box stands for. Beside a unit picker the box shows the number alone
 * and the picker says the unit, so the two are read together; a box with no picker holds
 * the whole value.
 */
async function expectValue(page: Page, property: string, value: string) {
  const unit = page.locator(`.ui-num:has([data-testid="style-${property}"]) .ui-num__unit`);
  await expect(async () => {
    const number = await field(page, property).inputValue();
    const suffix = (await unit.count()) > 0 ? (await unit.innerText()).trim() : "";
    expect(`${number}${suffix}`).toBe(value);
  }).toPass();
}

async function type(page: Page, testId: string, value: string) {
  const input = page.getByTestId(testId);
  await input.fill(value);
  await input.press("Enter");
}

/** A real mouse drag from the middle of `handle`, `dx` pixels sideways, held until `during` has run. */
async function scrub(page: Page, handle: Locator, dx: number, during?: () => Promise<void>) {
  const at = await centerOf(handle);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx / 2, at.y, { steps: 4 });
  await page.mouse.move(at.x + dx, at.y, { steps: 4 });
  await during?.();
  await page.mouse.up();
}

const open = async (page: Page, name: string) => {
  await page.getByTestId(`section-${name}`).scrollIntoViewIfNeeded();
  await page.getByTestId(`advanced-${name}`).click();
  await expect(page.getByTestId(`drawer-${name}`)).toBeVisible();
};

test("every section has a simple view and an advanced drawer, and names real CSS properties", async ({
  page,
}) => {
  await openOnHeading(page);
  for (const name of [
    "layout",
    "spacing",
    "size",
    "position",
    "typography",
    "background",
    "border",
    "effects",
  ]) {
    const section = page.getByTestId(`section-${name}`);
    await expect(section).toBeVisible();
    await expect(page.getByTestId(`drawer-${name}`)).toHaveCount(0);
    await open(page, name);
    await page.getByTestId(`advanced-${name}`).click();
    await expect(page.getByTestId(`drawer-${name}`)).toHaveCount(0);
  }
  await expect(page.getByTestId("section-settings")).toBeVisible();
  await expect(page.getByTestId("section-css")).toBeVisible();
  // The label of a control is the property it writes.
  for (const property of ["display", "width", "font-size", "background-color", "box-shadow"])
    await expect(
      page.locator(`.style-row[data-property="${property}"] .style-name`).last(),
    ).toHaveText(property);
  // A drawer that was opened stays open for the next element.
  await open(page, "size");
  await canvas(page).locator("p").first().click();
  await expect(page.getByTestId("drawer-size")).toBeVisible();
});

test("layout: flex toggles, a grid track editor and child controls", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const hero = canvas(page).locator("section").first();
  await hero.click({ position: { x: 6, y: 6 } });
  await expect(page.getByTestId("inspector")).toHaveAttribute("data-node", /.+/);

  await toggle(page, "display", "flex");
  await expect.poll(() => computedStyle(hero, "display")).toBe("flex");
  await toggle(page, "flex-direction", "column");
  await toggle(page, "justify-content", "space-between");
  await toggle(page, "align-items", "center");
  await toggle(page, "flex-wrap", "wrap");
  await type(page, "style-gap", "24");
  await expect.poll(() => computedStyle(hero, "flex-direction")).toBe("column");
  expect(await computedStyle(hero, "justify-content")).toBe("space-between");
  expect(await computedStyle(hero, "align-items")).toBe("center");
  expect(await computedStyle(hero, "flex-wrap")).toBe("wrap");
  expect(await computedStyle(hero, "gap")).toBe("24px");

  // A child of a flex parent is offered what a flex item can say.
  const child = hero.locator("> *").first();
  await child.click({ position: { x: 4, y: 4 } });
  await type(page, "style-flex-grow", "2");
  await expect.poll(() => computedStyle(child, "flex-grow")).toBe("2");
  await toggle(page, "align-self", "end");
  await expect.poll(() => computedStyle(child, "align-self")).toBe("end");

  // Grid: tracks are added and sized one by one.
  await hero.click({ position: { x: 6, y: 6 } });
  await toggle(page, "display", "grid");
  await page.getByTestId("track-more-column").click();
  await page.getByTestId("track-more-column").click();
  await expect(page.getByTestId("track-count-column")).toHaveText("2");
  await expect(field(page, "grid-template-columns")).toHaveCount(0);
  await type(page, "track-column-0", "200px");
  await settled(page);
  await expect
    .poll(() => computedStyle(hero, "grid-template-columns").then((v) => v.split(" ").length))
    .toBe(2);
  expect((await computedStyle(hero, "grid-template-columns")).startsWith("200px ")).toBe(true);
  // One click on "remove" is one undo step.
  await page.getByTestId("track-less-column").click();
  await expect(page.getByTestId("track-count-column")).toHaveText("1");
  await undo(page);
  await expect(page.getByTestId("track-count-column")).toHaveText("2");

  // Its children get the grid item controls.
  await child.click({ position: { x: 4, y: 4 } });
  await type(page, "style-grid-column", "2");
  await expect.poll(() => computedStyle(child, "grid-column-start")).toBe("span 2");
});

test("size: units, keywords and scrubbing a label commit once", async ({ page }) => {
  const heading = await openOnHeading(page);
  await type(page, "style-width", "50%");
  await expectValue(page, "width", "50%");
  // The unit is said once: by the picker, not again in the box.
  await expect(field(page, "width")).toHaveValue("50");
  await expect(page.locator('.ui-num:has([data-testid="style-width"]) .ui-num__unit')).toHaveText(
    "%",
  );
  // A bare number keeps the unit the picker shows; a typed unit replaces it.
  await type(page, "style-width", "60");
  await expectValue(page, "width", "60%");
  await type(page, "style-width", "12px");
  await expectValue(page, "width", "12px");
  await expect(field(page, "width")).toHaveValue("12");
  await type(page, "style-width", "50%");
  await expectValue(page, "width", "50%");
  await expect(page.getByTestId("origin-width")).toHaveAttribute("data-origin", "local");

  // The unit picker changes the unit, and offers the keywords that are valid here.
  const unit = page.locator('.ui-num:has([data-testid="style-width"]) .ui-num__unit');
  await unit.click();
  await page.getByRole("option", { name: "vw", exact: true }).click();
  await expectValue(page, "width", "50vw");
  await unit.click();
  await page.getByRole("option", { name: "auto", exact: true }).click();
  await expect(field(page, "width")).toHaveValue("auto");

  // Scrub the label: the page follows while dragging, and it is one step to undo.
  await type(page, "style-height", "100");
  await settled(page);
  await scrub(page, page.getByTestId("scrub-height"), 40, async () => {
    await expect.poll(() => computedStyle(heading, "height")).toBe("140px");
    // Nothing is committed until the pointer is released.
    await expectValue(page, "height", "100px");
  });
  await expectValue(page, "height", "140px");
  await settled(page);
  await undo(page);
  await expectValue(page, "height", "100px");

  await choose(page, "style-aspect-ratio", "16 / 9");
  await expect.poll(() => computedStyle(heading, "aspect-ratio")).toBe("16 / 9");
  await toggle(page, "overflow", "hidden");
  await expect.poll(() => computedStyle(heading, "overflow-x")).toBe("hidden");

  // Something that is not CSS is refused and said so.
  await type(page, "style-max-width", "wide");
  await expect(page.getByText(/Not valid CSS/)).toBeVisible();
  await expect(page.getByTestId("origin-max-width")).toHaveAttribute("data-origin", "unset");
});

test("spacing: linked sides move together as one step", async ({ page }) => {
  const heading = await openOnHeading(page);
  await page.getByTestId("link-padding").click();
  const handle = page.locator('.ui-num:has([data-testid="style-padding-top"]) .ui-num__handle');
  await scrub(page, handle, 16, async () => {
    await expect.poll(() => computedStyle(heading, "padding-left")).toBe("16px");
  });
  for (const side of ["top", "right", "bottom", "left"])
    await expectValue(page, `padding-${side}`, "16px");
  await settled(page);
  await undo(page);
  for (const side of ["top", "right", "bottom", "left"])
    await expect(field(page, `padding-${side}`)).toHaveValue("");

  // Unlinked again, one side is one side.
  await page.getByTestId("link-padding").click();
  await type(page, "style-padding-left", "8");
  await expectValue(page, "padding-left", "8px");
  await expect(field(page, "padding-top")).toHaveValue("");

  await open(page, "spacing");
  await page.getByTestId("spacing-center").click();
  await expect(field(page, "margin-left")).toHaveValue("auto");
  await expect(field(page, "margin-right")).toHaveValue("auto");
});

test("position: type, offsets and stacking order", async ({ page }) => {
  const heading = await openOnHeading(page);
  await expect(field(page, "top")).toHaveCount(0);
  await toggle(page, "position", "relative");
  await expect.poll(() => computedStyle(heading, "position")).toBe("relative");
  await type(page, "style-top", "12");
  await type(page, "style-z-index", "5");
  await expect.poll(() => computedStyle(heading, "top")).toBe("12px");
  expect(await computedStyle(heading, "z-index")).toBe("5");
  await open(page, "position");
  await page.getByTestId("pin-fill").click();
  for (const side of ["top", "right", "bottom", "left"])
    await expect(field(page, side)).toHaveValue("0");
  await undo(page);
  await expectValue(page, "top", "12px");
  await expect(field(page, "left")).toHaveValue("");
  await toggle(page, "position", "sticky");
  await expect.poll(() => computedStyle(heading, "position")).toBe("sticky");
});

test("typography: family, weight, spacing, alignment, case and decoration", async ({ page }) => {
  const heading = await openOnHeading(page);
  await page.getByTestId("style-font-family").click();
  await page.getByTestId("font-pick-search").fill("serif");
  await page.getByTestId("font-choice").last().click();
  await expect.poll(() => computedStyle(heading, "font-family")).toContain("serif");
  await choose(page, "style-font-weight", "300");
  await type(page, "style-line-height", "1.4");
  await type(page, "style-letter-spacing", "0.05");
  await toggle(page, "text-align", "right");
  await toggle(page, "text-transform", "uppercase");
  await toggle(page, "text-decoration-line", "underline");
  await expect.poll(() => computedStyle(heading, "text-decoration-line")).toBe("underline");
  expect(await computedStyle(heading, "font-weight")).toBe("300");
  expect(await computedStyle(heading, "text-align")).toBe("right");
  expect(await computedStyle(heading, "text-transform")).toBe("uppercase");
  await expectValue(page, "letter-spacing", "0.05em");
  await open(page, "typography");
  await toggle(page, "font-style", "italic");
  await expect.poll(() => computedStyle(heading, "font-style")).toBe("italic");
});

test("backgrounds: color, gradient stops, images and several layers", async ({ page }) => {
  const heading = await openOnHeading(page);
  await type(page, "style-background-color", "#102030");
  await expect.poll(() => computedStyle(heading, "background-color")).toBe("rgb(16, 32, 48)");

  await page.getByTestId("layer-add-linear").click();
  await expect.poll(() => computedStyle(heading, "background-image")).toContain("linear-gradient");
  await expect(page.getByTestId("layer-0")).toBeVisible();

  // Drag the first stop: the page follows, and the release is one step.
  const stop = page.getByTestId("gradient-stop-0");
  const bar = (await page.getByTestId("gradient-stops").boundingBox())!;
  const from = await centerOf(stop);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.3, from.y, { steps: 6 });
  await expect.poll(() => computedStyle(heading, "background-image")).toMatch(/3\d(\.\d+)?%/);
  await expect(page.getByTestId("gradient-position-0")).toHaveValue("0%");
  await page.mouse.up();
  await expect(page.getByTestId("gradient-position-0")).toHaveValue(/^(29|30|31)(\.\d)?%$/);
  await settled(page);
  await undo(page);
  await expect(page.getByTestId("gradient-position-0")).toHaveValue("0%");

  // A click on the line adds a stop; its color and the angle are fields.
  await page.mouse.click(bar.x + bar.width * 0.6, bar.y + bar.height / 2);
  await expect(page.getByTestId("gradient-row-2")).toBeVisible();
  await type(page, "gradient-color-1", "#00ff00");
  await type(page, "gradient-angle", "90");
  await expect
    .poll(() => computedStyle(heading, "background-image"))
    .toMatch(/^linear-gradient\(90deg, .*rgb\(0, 255, 0\)/);
  await page.getByTestId("layer-0").getByRole("radio", { name: "Radial" }).click();
  await expect.poll(() => computedStyle(heading, "background-image")).toContain("radial-gradient");

  // A second layer: an image by address, on top.
  await page.getByTestId("layer-add-image").click();
  await type(page, "layer-url-draft", "https://example.com/a b.png");
  await expect(page.getByTestId("layer-1")).toBeVisible();
  await expect
    .poll(() => computedStyle(heading, "background-image"))
    .toMatch(/^url\("https:\/\/example\.com\/a(%20| )b\.png"\), radial-gradient/);
  expect(await computedStyle(heading, "background-size")).toBe("cover, auto");
  await choose(page, "layer-size-0", "contain");
  await expect.poll(() => computedStyle(heading, "background-size")).toBe("contain, auto");
  await choose(page, "layer-repeat-0", "repeat-x");
  await expect.poll(() => computedStyle(heading, "background-repeat")).toBe("repeat-x, repeat");

  await page.getByTestId("layer-remove-0").click();
  await expect(page.getByTestId("layer-1")).toHaveCount(0);
  await expect.poll(() => computedStyle(heading, "background-image")).toMatch(/^radial-gradient/);
  await page.getByTestId("reset-background-image").click();
  await expect(page.getByTestId("layers-empty")).toBeVisible();
  await expect.poll(() => computedStyle(heading, "background-image")).toBe("none");
});

test("borders: all sides, one side, and a radius per corner", async ({ page }) => {
  const heading = await openOnHeading(page);
  await type(page, "style-border-width", "4");
  await choose(page, "style-border-style", "solid");
  await type(page, "style-border-color", "#ff0000");
  await expect.poll(() => computedStyle(heading, "border-left-width")).toBe("4px");
  expect(await computedStyle(heading, "border-top-color")).toBe("rgb(255, 0, 0)");

  // One side changes; the other three keep the width they had.
  await page.getByTestId("border-sides").getByRole("radio", { name: "Top" }).click();
  await expectValue(page, "border-top-width", "4px");
  await type(page, "style-border-top-width", "9");
  await expect.poll(() => computedStyle(heading, "border-top-width")).toBe("9px");
  expect(await computedStyle(heading, "border-right-width")).toBe("4px");
  expect(await computedStyle(heading, "border-bottom-width")).toBe("4px");
  await page.getByTestId("border-sides").getByRole("radio", { name: "All sides" }).click();
  await expect(field(page, "border-width")).toHaveAttribute("placeholder", "Mixed");

  await type(page, "style-border-radius", "12");
  await expect.poll(() => computedStyle(heading, "border-top-left-radius")).toBe("12px");
  await page.getByTestId("link-radius").click();
  await expectValue(page, "border-top-right-radius", "12px");
  await type(page, "style-border-top-right-radius", "30");
  await expect.poll(() => computedStyle(heading, "border-top-right-radius")).toBe("30px");
  expect(await computedStyle(heading, "border-bottom-left-radius")).toBe("12px");
});

test("effects: opacity, shadows, transform, transition, filters, cursor and blend mode", async ({
  page,
}) => {
  const heading = await openOnHeading(page);
  await page.getByTestId("section-effects").scrollIntoViewIfNeeded();

  // The slider writes live and commits once on release.
  const slider = page.getByTestId("slider-opacity");
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await expect.poll(async () => Number(await computedStyle(heading, "opacity"))).toBeLessThan(0.7);
  await expect(field(page, "opacity")).toHaveValue("");
  await page.mouse.up();
  await expect(field(page, "opacity")).toHaveValue(/^0\.\d+$/);
  await settled(page);
  await undo(page);
  await expect(field(page, "opacity")).toHaveValue("");

  await page.getByTestId("shadow-add").click();
  await expect.poll(() => computedStyle(heading, "box-shadow")).toContain("12px");
  await type(page, "shadow-blur-0", "30");
  await page.getByTestId("shadow-inset-0").click();
  await expect.poll(() => computedStyle(heading, "box-shadow")).toMatch(/30px 0px inset$/);
  await page.getByTestId("shadow-add").click();
  await expect(page.getByTestId("shadow-1")).toBeVisible();
  await page.getByTestId("shadow-remove-0").click();
  await expect(page.getByTestId("shadow-1")).toHaveCount(0);

  await type(page, "transform-rotate", "90");
  await type(page, "transform-x", "10");
  await expect(page.getByTestId("css-value-transform")).toHaveValue(
    "translate(10px, 0px) rotate(90deg)",
  );
  await type(page, "transform-scaleX", "2");
  await expect(page.getByTestId("transform-scaleY")).toHaveValue("2");

  await page.getByTestId("transition-add").click();
  await choose(page, "transition-property-0", "opacity");
  await type(page, "transition-duration-0", "350");
  await choose(page, "transition-easing-0", "ease-in-out");
  await expect.poll(() => computedStyle(heading, "transition-duration")).toBe("0.35s");
  expect(await computedStyle(heading, "transition-property")).toBe("opacity");
  expect(await computedStyle(heading, "transition-timing-function")).toBe("ease-in-out");

  await open(page, "effects");
  await choose(page, "filter-add", "blur");
  await choose(page, "filter-add", "brightness");
  await type(page, "filter-value-0", "6");
  await expect.poll(() => computedStyle(heading, "filter")).toBe("blur(6px) brightness(1.1)");
  await page.getByTestId("filter-remove-1").click();
  await expect.poll(() => computedStyle(heading, "filter")).toBe("blur(6px)");
  await choose(page, "backdrop-filter-add", "saturate");
  await expect.poll(() => computedStyle(heading, "backdrop-filter")).toBe("saturate(1.2)");
  await choose(page, "style-cursor", "pointer");
  await choose(page, "style-mix-blend-mode", "multiply");
  await expect.poll(() => computedStyle(heading, "mix-blend-mode")).toBe("multiply");
  expect(await computedStyle(heading, "cursor")).toBe("pointer");
});

test("color picker: notations, a live drag that commits once, and site color tokens", async ({
  page,
}) => {
  await openOnHeading(page);
  await type(page, "style-color", "#ff0000");
  await settled(page);
  // A color token, as the Theme panel would have made it. The demo saves a moment after a change.
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key) !== null, DEMO_KEY))
    .toBe(true);
  await page.evaluate((key) => {
    const doc = JSON.parse(localStorage.getItem(key) ?? "{}");
    doc.tokens.brand = { id: "brand", kind: "color", name: "brand", value: "#3355ff", modes: {} };
    localStorage.setItem(key, JSON.stringify(doc));
  }, DEMO_KEY);
  await openStudio(page);
  const heading = canvas(page).locator("h1").first();
  await heading.click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("inspector")).toContainText("Heading 1");
  await expect(field(page, "color")).toHaveValue("#ff0000");
  await page.locator('.ui-color:has([data-testid="style-color"]) .ui-color__swatch').click();
  const picker = page.getByTestId("color-picker");
  await expect(picker).toBeVisible();
  await expect(page.getByTestId("color-hex")).toHaveValue("#ff0000");
  // It grows as it opens, and is measured below.
  await picker.evaluate((element) =>
    Promise.allSettled(
      [...document.getAnimations()]
        .filter(({ effect }) => {
          const target = effect instanceof KeyframeEffect ? effect.target : null;
          return target?.contains(element) || element.contains(target);
        })
        .map(({ finished }) => finished),
    ),
  );

  // Dragging the hue: the page follows, the document changes once on release.
  const hue = (await page.getByTestId("color-hue").boundingBox())!;
  await page.mouse.move(hue.x + 2, hue.y + hue.height / 2);
  await page.mouse.down();
  await page.mouse.move(hue.x + hue.width / 3, hue.y + hue.height / 2, { steps: 5 });
  await expect.poll(() => computedStyle(heading, "color")).toMatch(/^rgb\([0-9], 255, [0-9]\)$/);
  await expect(field(page, "color")).toHaveValue(/^#0[0-9a-f]ff0[0-9a-f]$/);
  await page.mouse.up();
  await expect(field(page, "color")).toHaveValue(/^#0[0-9a-f]ff0[0-9a-f]$/);
  await settled(page);
  await undo(page);
  await expect(field(page, "color")).toHaveValue("#ff0000");

  // The notation is kept in the value: hex, rgb, hsl, OKLCH.
  // The click on Undo was outside the picker; let it finish closing before asking for it again.
  await page.waitForTimeout(400);
  if (!(await picker.isVisible()))
    await page.locator('.ui-color:has([data-testid="style-color"]) .ui-color__swatch').click();
  await expect(picker).toBeVisible();
  await choose(page, "color-format", "RGB");
  await expect(field(page, "color")).toHaveValue("rgb(255 0 0)");
  await choose(page, "color-format", "HSL");
  await expect(field(page, "color")).toHaveValue("hsl(0 100% 50%)");
  await choose(page, "color-format", "OKLCH");
  await expect(field(page, "color")).toHaveValue(/^oklch\(62\.8% 0\.257\d 29\.2\d?\)$/);
  await type(page, "color-channel-2", "150");
  await expect(field(page, "color")).toHaveValue(/^oklch\(.* 1(49|50)(\.\d+)?\)$/);
  await type(page, "color-alpha-input", "50");
  await expect(field(page, "color")).toHaveValue(/ \/ 0\.5\)$/);
  expect(await computedStyle(heading, "color")).toMatch(/0\.5\)$/);

  // A site color is stored as a reference to its token.
  await picker.locator('[data-token="brand"]').click();
  await expect(field(page, "color")).toHaveValue("var(--brand)");
  await expect(picker.locator('[data-token="brand"]')).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => computedStyle(heading, "color")).toBe("rgb(51, 85, 255)");
});

test("states and breakpoints: where a value comes from, and reset", async ({ page }) => {
  const heading = await openOnHeading(page);
  await type(page, "style-color", "#ff0000");
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "local");
  await expect(page.getByTestId("origin-color")).toHaveAttribute("title", /Set here \(Desktop\)/);

  await page.getByRole("radio", { name: /Mobile/ }).click();
  await expect(page.getByTestId("inspector-breakpoint")).toHaveText("Mobile");
  await heading.click();
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "inherited");
  await expect(page.getByTestId("origin-color")).toHaveAttribute("title", /Inherited from Desktop/);
  await expect(page.getByTestId("reset-color")).toBeDisabled();
  await type(page, "style-color", "#0000ff");
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "local");
  await expect.poll(() => computedStyle(heading, "color")).toBe("rgb(0, 0, 255)");
  await page.getByTestId("reset-color").click();
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "inherited");
  await expect(field(page, "color")).toHaveValue("#ff0000");
  await expect.poll(() => computedStyle(heading, "color")).toBe("rgb(255, 0, 0)");

  // A state has its own values, and scrubbing in a state still shows on the page.
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await heading.click({ position: { x: 8, y: 8 } });
  await page.getByRole("radio", { name: ":hover", exact: true }).click();
  await expect(page.getByTestId("origin-color")).toHaveAttribute("data-origin", "unset");
  await type(page, "style-color", "#00ff00");
  await expect.poll(() => computedStyle(heading, "color")).toBe("rgb(0, 255, 0)");
  await scrub(page, page.getByTestId("scrub-font-size"), 30, async () => {
    const before = 0;
    await expect
      .poll(async () => Number.parseFloat(await computedStyle(heading, "font-size")))
      .toBeGreaterThan(before);
    await expect(page.getByTestId("origin-font-size")).toHaveAttribute("data-origin", "unset");
  });
  await expect(page.getByTestId("origin-font-size")).toHaveAttribute("data-origin", "local");
  const hovered = await field(page, "font-size").inputValue();
  await page.getByRole("radio", { name: "None", exact: true }).click();
  await expect(field(page, "color")).toHaveValue("#ff0000");
  await expect.poll(() => computedStyle(heading, "color")).toBe("rgb(255, 0, 0)");
  await expect(field(page, "font-size")).not.toHaveValue(hovered);
});

test("style target: a class is added, styled for every user of it, and taken off", async ({
  page,
}) => {
  const heading = await openOnHeading(page);
  const paragraph = canvas(page).locator("p").first();

  // Create a class from the chip input; it becomes what is being styled.
  await page.getByTestId("class-add").click();
  await page.getByTestId("class-name").fill("loud");
  await page.getByTestId("class-create").click();
  await expect(page.getByTestId("target-class-loud")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("target-note")).toBeVisible();
  await type(page, "style-letter-spacing", "0.2");
  await expect.poll(() => computedStyle(heading, "letter-spacing")).not.toBe("normal");
  await expect(page.getByTestId("origin-letter-spacing")).toHaveAttribute(
    "title",
    /Set on class \.loud/,
  );
  await settled(page);

  // Another element takes the existing class and gets its style.
  const before = await computedStyle(paragraph, "letter-spacing");
  await paragraph.click();
  await expect(page.getByTestId("target-element")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("class-add").click();
  await page.getByTestId("class-option").filter({ hasText: ".loud" }).click();
  await expect.poll(() => computedStyle(paragraph, "letter-spacing")).not.toBe(before);
  // Styling the element: the value is shown as coming from the class.
  await expect(page.getByTestId("origin-letter-spacing")).toHaveAttribute("data-origin", "class");
  await expect(page.getByTestId("origin-letter-spacing")).toHaveAttribute(
    "title",
    /From class \.loud/,
  );

  // Editing the class from here restyles the heading too, in one step.
  await page.getByTestId("target-class-loud").click();
  await type(page, "style-opacity", "0.5");
  await expect.poll(() => computedStyle(heading, "opacity")).toBe("0.5");
  expect(await computedStyle(paragraph, "opacity")).toBe("0.5");
  await settled(page);
  await undo(page);
  await expect.poll(() => computedStyle(heading, "opacity")).toBe("1");

  // The element's own style wins over the class, and the class view says so.
  await page.getByTestId("target-element").click();
  await type(page, "style-letter-spacing", "0");
  await page.getByTestId("target-class-loud").click();
  await expect(page.locator('.style-row[data-property="letter-spacing"]')).toHaveAttribute(
    "data-overridden",
    "element",
  );

  // Take the class off: the paragraph loses it, the heading keeps it.
  await page.getByTestId("class-remove-loud").click();
  await expect(page.getByTestId("target-class-loud")).toHaveCount(0);
  await expect(page.getByTestId("target-element")).toHaveAttribute("aria-pressed", "true");
  await heading.click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("target-class-loud")).toBeVisible();
});

test("CSS panel: text and controls stay in step, and invalid text is never written", async ({
  page,
}) => {
  const heading = await openOnHeading(page);
  await type(page, "style-color", "#ff0000");
  await page.getByTestId("section-css").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("css-value-color")).toHaveValue("#ff0000");
  await page.getByTestId("section-css").getByRole("radio", { name: "Text" }).click();
  const text = page.getByTestId("css-text");
  await expect(text).toHaveValue(/(^|\n)color: #ff0000;(\n|$)/);
  const original = await text.inputValue();

  // Text to controls: one Apply is one step, however many lines changed.
  await text.fill("color: #0000ff;\nletter-spacing: 2px;\nopacity: 0.5;");
  await page.getByTestId("css-apply").click();
  await expect(field(page, "color")).toHaveValue("#0000ff");
  await expectValue(page, "letter-spacing", "2px");
  await expect(field(page, "opacity")).toHaveValue("0.5");
  await expect.poll(() => computedStyle(heading, "letter-spacing")).toBe("2px");
  await settled(page);
  await undo(page);
  await expect(text).toHaveValue(original);
  await expect(field(page, "opacity")).toHaveValue("");

  // Controls to text.
  await type(page, "style-font-size", "40");
  await expect(text).toHaveValue(/(^|\n)font-size: 40px;(\n|$)/);
  const edited = await text.inputValue();

  // Invalid text: named, not applied, and the document is untouched.
  await text.fill("color: #ff0000;\nfont-size 40px;\nwidth: wide;\npadding: 4px }");
  const problems = page.getByTestId("css-text-problems");
  await expect(problems).toContainText("Line 2");
  await expect(problems).toContainText("Line 3");
  await expect(problems).toContainText("Line 4");
  await expect(page.getByTestId("css-apply")).toBeDisabled();
  await text.press("Control+Enter");
  await expectValue(page, "font-size", "40px");
  expect(await computedStyle(heading, "font-size")).toBe("40px");
  await page.getByTestId("css-revert").click();
  await expect(text).toHaveValue(edited);

  // Removing a line removes the declaration.
  await text.fill("font-size: 40px;");
  await text.press("Control+Enter");
  await expect(field(page, "color")).toHaveValue("");

  // The list refuses what is not CSS, too.
  await page.getByTestId("section-css").getByRole("radio", { name: "List" }).click();
  await page.getByTestId("css-new-property").fill("no-such-property");
  await page.getByTestId("css-new-value").fill("red");
  await page.getByTestId("css-add").click();
  await expect(page.getByTestId("css-problem")).toBeVisible();
  await expect(page.getByTestId("css-row")).toHaveCount(1);
  await expect(page.getByTestId("css-row")).toHaveAttribute("data-property", "font-size");
});

test("element settings: tag, attributes by element type, and custom attributes", async ({
  page,
}) => {
  await openOnHeading(page);
  const frame = canvas(page);
  await page.getByTestId("section-settings").scrollIntoViewIfNeeded();
  const before = await frame.locator("h1").count();
  await choose(page, "setting-tag", "<h2>");
  await expect(frame.locator("h1")).toHaveCount(before - 1);
  await expect(page.getByTestId("inspector")).toContainText("<h2>");
  await undo(page);
  await expect(frame.locator("h1")).toHaveCount(before);

  await type(page, "attr-id", "intro");
  await expect(frame.locator("h1#intro")).toHaveCount(1);
  await page.getByTestId("attr-new-name").fill("data-track");
  await page.getByTestId("attr-new-value").fill("hero");
  await page.getByTestId("attr-add").click();
  await expect(frame.locator('h1[data-track="hero"]')).toHaveCount(1);
  await expect(page.getByTestId("attr-custom-row")).toHaveCount(1);
  // An event handler is refused, with the reason.
  await page.getByTestId("attr-new-name").fill("onclick");
  await page.getByTestId("attr-new-value").fill("alert(1)");
  await page.getByTestId("attr-add").click();
  await expect(page.getByTestId("attr-problem")).toContainText("event handlers");
  await expect(page.getByTestId("attr-custom-row")).toHaveCount(1);
  await page.getByTestId("attr-remove-data-track").click();
  await expect(frame.locator("h1[data-track]")).toHaveCount(0);

  // A link shows its address and target.
  const link = frame.locator("a").first();
  await link.click();
  await expect(page.getByTestId("inspector")).toContainText("<a>");
  await type(page, "attr-href", "/pricing");
  await choose(page, "attr-target", "_blank");
  await expect(link).toHaveAttribute("href", "/pricing");
  await expect(link).toHaveAttribute("target", "_blank");
  await page.getByTestId("attr-remove-target").click();
  await expect(link).not.toHaveAttribute("target", /.*/);
});

test("several elements: mixed values, and one edit for all as one step", async ({ page }) => {
  await openOnHeading(page);
  const frame = canvas(page);
  const heading = frame.locator("h1").first();
  await type(page, "style-opacity", "0.5");
  await settled(page);

  // Add the paragraph beside it to the selection, in the layers.
  const inspected = await page.getByTestId("inspector").getAttribute("data-node");
  const other = await frame.locator("p").first().getAttribute("data-n");
  await page
    .getByTestId("layers-panel")
    .locator(`[data-testid="layer-row"][data-node="${other}"]`)
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByTestId("inspector-multi")).toBeVisible();
  await expect(page.getByTestId("inspector")).toHaveAttribute("data-node", inspected!);
  await expect(field(page, "opacity")).toHaveAttribute("placeholder", "Mixed");
  await expect(field(page, "opacity")).toHaveValue("");

  await type(page, "style-opacity", "0.8");
  await expect(field(page, "opacity")).toHaveValue("0.8");
  await expect.poll(() => computedStyle(heading, "opacity")).toBe("0.8");
  const faded = await frame
    .locator("[data-n]")
    .evaluateAll((all) => all.filter((el) => getComputedStyle(el).opacity === "0.8").length);
  expect(faded).toBe(2);
  await settled(page);
  await undo(page);
  await expect(field(page, "opacity")).toHaveAttribute("placeholder", "Mixed");
  await expect.poll(() => computedStyle(heading, "opacity")).toBe("0.5");
});
