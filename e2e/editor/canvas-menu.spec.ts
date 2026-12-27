import { type Page, test } from "@playwright/test";
import {
  box,
  canvas,
  childIds,
  css,
  expect,
  menuItem,
  open,
  overlay,
  paste,
  selected,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

const FIXTURE = `
<div id="wrap" style="padding:24px;background:#f4f1ea">
  <p id="one" style="margin:0 0 8px">One</p>
  <p id="two" style="margin:0 0 8px">Two</p>
  <p id="three" style="margin:0 0 8px">Three</p>
  <a id="btn" href="/old" style="display:inline-block;padding:8px 16px;background:#222;color:#fff">Button</a>
  <img id="pic" alt="old" width="120" height="60" style="display:block;margin-top:8px;background:#ccd"
    src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">
</div>`;

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);
const texts = (page: Page) =>
  el(page, "wrap").evaluate((node) => [...node.children].map((child) => child.id));

async function fixture(page: Page): Promise<void> {
  await open(page, 21);
  await paste(page, FIXTURE);
  await expect(el(page, "pic")).toBeVisible();
  await page.keyboard.press("Escape");
}

async function menu(page: Page, id: string, item: string): Promise<void> {
  await el(page, id).click({ button: "right", position: { x: 4, y: 4 } });
  await menuItem(page, item).click();
  await page.waitForTimeout(150);
  await settled(page);
}

test("the right-click menu does everything with the mouse alone", async ({ page }) => {
  await fixture(page);
  await el(page, "two").click({ button: "right", position: { x: 4, y: 4 } });
  const items = page.getByRole("menuitem");
  for (const name of [
    "Cut",
    "Copy",
    "Paste",
    "Duplicate",
    "Delete",
    "Wrap in container",
    "Move up",
    "Move down",
    "Select parent",
    "Add to library",
  ])
    await expect(items.filter({ hasText: name }).first()).toBeVisible();
  await shot(page, "menu-open");
  await page.keyboard.press("Escape");

  await menu(page, "two", "Move up");
  expect((await texts(page)).slice(0, 3)).toEqual(["two", "one", "three"]);
  await menu(page, "two", "Move down");
  await menu(page, "two", "Move down");
  expect((await texts(page)).slice(0, 3)).toEqual(["one", "three", "two"]);

  await menu(page, "two", "Wrap in container");
  const wrapper = el(page, "two").locator("xpath=..");
  expect(await wrapper.getAttribute("id")).not.toBe("wrap");
  expect(await childIds(wrapper)).toHaveLength(1);
  // The wrapper is selected: unwrapping it puts the paragraph back in its place.
  await page.getByTestId("tb-more").click();
  await menuItem(page, "Unwrap").click();
  await page.waitForTimeout(150);
  await settled(page);
  expect((await texts(page)).slice(0, 3)).toEqual(["one", "three", "two"]);

  await menu(page, "two", "Select parent");
  await expect(selected(page)).toHaveAttribute(
    "data-id",
    (await el(page, "wrap").getAttribute("data-n")) ?? "",
  );

  await menu(page, "three", "Delete");
  await expect(el(page, "three")).toHaveCount(0);
  await undo(page);
  await expect(el(page, "three")).toHaveCount(1);
});

test("the floating toolbar has the common actions of each kind of element", async ({ page }) => {
  await fixture(page);
  const bar = page.getByTestId("floating-toolbar");

  // Text: size, weight, link.
  await el(page, "one").click();
  await expect(bar.getByTestId("tb-font-size")).toBeVisible();
  await expect(bar.getByLabel("Weight")).toBeVisible();
  await expect(bar.getByTestId("tb-link")).toBeVisible();
  await shot(page, "toolbar-text");

  // Button: text and link.
  await el(page, "btn").click();
  await expect(bar.getByTestId("tb-edit")).toBeVisible();
  await bar.getByTestId("tb-link").click();
  await page.getByTestId("tb-href").fill("/pricing");
  await page.getByTestId("tb-href").press("Enter");
  await settled(page);
  await expect(el(page, "btn")).toHaveAttribute("href", "/pricing");
  await page.keyboard.press("Escape");
  await shot(page, "toolbar-button");

  // Image: replace and alt text.
  await el(page, "pic").click();
  await bar.getByTestId("tb-image").click();
  await page.getByTestId("tb-alt").fill("A new description");
  await page.getByTestId("tb-alt").press("Enter");
  await settled(page);
  await expect(el(page, "pic")).toHaveAttribute("alt", "A new description");
  await page.getByTestId("tb-src").fill("https://example.com/new.png");
  await page.getByTestId("tb-src").press("Enter");
  await settled(page);
  await expect(el(page, "pic")).toHaveAttribute("src", "https://example.com/new.png");
  await page.keyboard.press("Escape");

  // Container: direction and add a child.
  const wrap = await box(el(page, "wrap"));
  await page.mouse.click(wrap.x + 4, wrap.y + 4);
  await bar.locator('[role=radiogroup][aria-label="Direction"] [data-value="row"]').click();
  await settled(page);
  expect(await css(el(page, "wrap"), "display")).toBe("flex");
  expect(await css(el(page, "wrap"), "flex-direction")).toBe("row");
  await shot(page, "toolbar-container");
  const count = (await texts(page)).length;
  await bar.getByTestId("tb-add-child").click();
  await expect(overlay(page, ".pending")).toBeVisible();
  await page.getByTestId("add-heading").click();
  await settled(page);
  expect(await texts(page)).toHaveLength(count + 1);

  // The rest of the menu is one click away.
  await page.mouse.click(wrap.x + 4, wrap.y + 4);
  await bar.getByTestId("tb-more").click();
  await expect(menuItem(page, "Wrap in container")).toBeVisible();
});

test("hover, parent chain and distances are drawn on the page", async ({ page }) => {
  await fixture(page);
  await el(page, "two").hover();
  await expect(overlay(page, ".hover")).toBeVisible();
  await expect(overlay(page, ".hover")).toContainText("Paragraph");
  await shot(page, "guides-hover");

  await el(page, "two").click();
  await expect(overlay(page, ".chain").first()).toBeVisible();

  // Held: the distances to the parent's edges.
  await expect(overlay(page, ".mlabel")).toHaveCount(0);
  await page.keyboard.down("Alt");
  await expect(overlay(page, ".mlabel").first()).toBeVisible();
  const labels = await overlay(page, ".mlabel").allTextContents();
  expect(labels).toContain("24");
  await shot(page, "guides-measure");
  await page.keyboard.up("Alt");
  await expect(overlay(page, ".mlabel")).toHaveCount(0);

  // Or switched on from the menu, with no key at all.
  await menu(page, "two", "Show distances");
  await el(page, "two").hover();
  await expect(overlay(page, ".mlabel").first()).toBeVisible();
});
