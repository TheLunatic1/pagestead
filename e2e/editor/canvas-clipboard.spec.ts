import { type Page, test } from "@playwright/test";
import {
  box,
  canvas,
  childIds,
  css,
  expect,
  menuItem,
  open,
  paste,
  settled,
  shot,
  undo,
} from "./canvas-helpers.ts";

// The system clipboard is read back here and by the Studio's own Paste; a person is asked
// once by the browser, a test has to be allowed up front.
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const FIXTURE = `
<style>.tag{color:rgb(200,0,0);font-weight:700}</style>
<div id="card" style="padding:24px;background:rgb(220,230,245);border-radius:12px">
  <h3 class="tag" id="title">Title</h3>
  <p id="body" style="margin:0;color:rgb(10,90,40)">Body text</p>
</div>`;

const el = (page: Page, id: string) => canvas(page).locator(`#${id}`);
const body = (page: Page) => canvas(page).locator("body");

async function menu(page: Page, id: string, item: string): Promise<void> {
  await el(page, id)
    .first()
    .click({ button: "right", position: { x: 5, y: 5 } });
  await menuItem(page, item).click();
  await page.waitForTimeout(200);
  await settled(page);
}

/** Right-click the empty page below everything on it. */
async function rightClickBlank(page: Page): Promise<void> {
  const frame = await box(page.getByTestId("canvas-frame"));
  // At the left: the toolbar of something wide is docked in the middle.
  await page.mouse.click(frame.x + 30, frame.y + frame.height - 30, {
    button: "right",
  });
}

async function fixture(page: Page): Promise<void> {
  await open(page, 21);
  await paste(page, FIXTURE);
  await expect(el(page, "card")).toBeVisible();
}

/** The same look: local styles and classes came along. */
async function expectCopy(copy: import("@playwright/test").Locator): Promise<void> {
  expect(await css(copy, "background-color")).toBe("rgb(220, 230, 245)");
  expect(await css(copy, "padding-top")).toBe("24px");
  expect(await css(copy.locator("h3"), "color")).toBe("rgb(200, 0, 0)");
  expect(await css(copy.locator("h3"), "font-weight")).toBe("700");
  expect(await css(copy.locator("p"), "color")).toBe("rgb(10, 90, 40)");
  await expect(copy.locator("p")).toHaveText("Body text");
}

test("copy and paste from the menu keep local styles and classes, as one step", async ({
  page,
}) => {
  await fixture(page);
  const before = await childIds(body(page));
  await menu(page, "card", "Copy");
  await menu(page, "card", "Paste");
  const after = await childIds(body(page));
  expect(after).toHaveLength(before.length + 1);
  const cards = canvas(page).locator("[id=card]");
  await expect(cards).toHaveCount(2);
  await expectCopy(cards.nth(1));
  // The copy has ids of its own and the same class, not a second one.
  expect(await cards.nth(1).getAttribute("data-n")).not.toBe(
    await cards.nth(0).getAttribute("data-n"),
  );
  expect(await cards.nth(1).locator("h3").getAttribute("class")).toBe(
    await cards.nth(0).locator("h3").getAttribute("class"),
  );
  await shot(page, "clipboard-paste");
  await undo(page);
  expect(await childIds(body(page))).toEqual(before);
});

test("cut removes, paste brings back, duplicate copies in place", async ({ page }) => {
  await fixture(page);
  const before = await childIds(body(page));
  await menu(page, "card", "Cut");
  await expect(el(page, "card")).toHaveCount(0);
  // Nothing is selected now: the paste goes to the end of the page.
  await rightClickBlank(page);
  await menuItem(page, "Paste").click();
  await page.waitForTimeout(200);
  await settled(page);
  await expectCopy(el(page, "card"));

  await menu(page, "card", "Duplicate");
  await expect(canvas(page).locator("[id=card]")).toHaveCount(2);
  await expectCopy(canvas(page).locator("[id=card]").nth(1));
  await undo(page);
  await expect(canvas(page).locator("[id=card]")).toHaveCount(1);
  expect(await childIds(body(page))).toHaveLength(before.length);
});

test("the keyboard copies and pastes with the focus on the page", async ({ page }) => {
  await fixture(page);
  await el(page, "card").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.waitForTimeout(300);
  await settled(page);
  await expect(canvas(page).locator("[id=card]")).toHaveCount(2);
  await expectCopy(canvas(page).locator("[id=card]").nth(1));
  await page.keyboard.press("Control+x");
  await page.waitForTimeout(300);
  await settled(page);
  await expect(canvas(page).locator("[id=card]")).toHaveCount(1);
});

test("a copy travels to another page and, through the system clipboard, to another site", async ({
  page,
}) => {
  await fixture(page);
  await menu(page, "card", "Copy");

  // What is on the system clipboard: the payload, and HTML any other program can read.
  const html = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return item ? await (await item.getType("text/html")).text() : "";
  });
  expect(html).toContain("data-cms-clipboard");
  expect(html).toContain("Body text");

  // Another page of the same site.
  await page.getByTestId("new-page").click();
  await page.getByTestId("new-page-path").fill("/second");
  await page.getByTestId("new-page-title").fill("Second");
  await page.getByTestId("new-page-create").click();
  await settled(page);
  await expect(el(page, "card")).toHaveCount(0);
  await rightClickBlank(page);
  await menuItem(page, "Paste").click();
  await page.waitForTimeout(200);
  await settled(page);
  await expectCopy(el(page, "card"));

  // Another site: a fresh document that has neither the nodes nor the class.
  await open(page, 42);
  await expect(el(page, "card")).toHaveCount(0);
  await rightClickBlank(page);
  await menuItem(page, "Paste").click();
  await page.waitForTimeout(200);
  await settled(page);
  await expectCopy(el(page, "card"));
  await shot(page, "clipboard-other-site");
  await undo(page);
  await expect(el(page, "card")).toHaveCount(0);
});

test("pasted HTML becomes native nodes, sanitized, in one step", async ({ page }) => {
  await open(page, 21);
  const before = await childIds(body(page));
  await paste(
    page,
    `<section id="pasted" onclick="window.hacked=1" style="padding:10px">
       <script>window.hacked = 1</script>
       <h2>Pasted heading</h2>
       <a id="bad" href="javascript:window.hacked=1">link</a>
       <img id="pic" src="https://example.com/a.png" onerror="window.hacked=1" alt="a">
       <iframe src="https://example.com"></iframe>
       <p>Pasted text</p>
     </section>`,
  );
  const pasted = el(page, "pasted");
  await expect(pasted.locator("h2")).toHaveText("Pasted heading");
  await expect(pasted.locator("p")).toHaveText("Pasted text");
  await expect(pasted.locator("script")).toHaveCount(0);
  expect(await pasted.getAttribute("onclick")).toBeNull();
  expect(await el(page, "pic").getAttribute("onerror")).toBeNull();
  const href = (await el(page, "bad").getAttribute("href")) ?? "";
  expect(href.toLowerCase()).not.toContain("javascript:");
  // Every element is a node of the document, selectable on its own.
  expect(await pasted.locator("h2").getAttribute("data-n")).toBeTruthy();
  expect(await css(pasted, "padding-top")).toBe("10px");
  await undo(page);
  expect(await childIds(body(page))).toEqual(before);

  // Plain text becomes paragraphs.
  await paste(page, "", "First line\n\nSecond line");
  await expect(body(page).locator("> p")).toHaveText(["First line", "Second line"]);
  await undo(page);
  expect(await childIds(body(page))).toEqual(before);
});
