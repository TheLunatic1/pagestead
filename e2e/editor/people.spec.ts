import { readFileSync } from "node:fs";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

/**
 * Accounts from end to end on a real Engine: the first account, an invitation by link, and
 * what each role has on screen. Needs `vite build` of apps/editor and apps/canvas.
 */
const PASSWORD = "four words in a row";
let site: EngineSite;

// The second test signs in with the account the first one made.
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
});
test.afterAll(() => site?.stop());

const ready = async (page: Page) => {
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
};
const openPeople = async (page: Page) => {
  await page.getByTestId("account-menu").click();
  await page.getByRole("menuitem", { name: "People" }).click();
  await expect(page.getByTestId("people-dialog")).toBeVisible();
};

/** Invite somebody from the open dialog, and join with the link in a browser of their own. */
async function join(owner: Page, browser: Browser, role: string, email: string): Promise<Page> {
  await owner.getByTestId("people-email").fill(email);
  await owner.getByTestId("people-invite-role").click();
  await owner.getByRole("option", { name: role }).click();
  await owner.getByTestId("people-invite").click();
  await expect(owner.getByTestId("people-link")).toContainText(email);
  const link = await owner.getByTestId("people-link").locator("input").inputValue();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await page.getByLabel(/name/i).fill(`${role} Person`);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button").click();
  await expect(page).toHaveURL(/\/_studio\//);
  return page;
}

test("the owner makes an account, invites an editor, and the editor can only write", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.goto(site.url);
  await ready(page);
  await openPeople(page);
  await page.getByTestId("people-first-name").fill("Olive Owner");
  await page.getByTestId("people-first-email").fill("olive@example.com");
  await page.getByTestId("people-first-password").fill(PASSWORD);
  await page.getByTestId("people-first-create").click();
  await expect(page.getByTestId("person-olive@example.com")).toContainText("Olive Owner");

  const editor = await join(page, browser, "Editor", "ed@example.com");
  await ready(editor);
  // The link has done its work.
  await expect(page.getByTestId("people-link")).toHaveCount(0, { timeout: 15_000 });
  await expect(editor.getByTestId("content-inspector")).toBeVisible();
  for (const gone of ["new-page", "open-settings", "open-new-site", "layers-panel", "inspector"])
    await expect(editor.getByTestId(gone)).toHaveCount(0);

  // Dragging moves nothing, and the keys that delete say why they do not.
  const heading = canvas(editor).locator("h1").first();
  const before = (await heading.boundingBox())!;
  const middle = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await editor.mouse.move(middle.x, middle.y);
  await editor.mouse.down();
  await editor.mouse.move(middle.x + 80, middle.y + 90, { steps: 8 });
  await editor.mouse.up();
  await editor.keyboard.press("Delete");
  await expect(editor.getByText("Your role cannot do this")).toBeVisible();
  expect(await heading.boundingBox()).toEqual(before);

  // Words, with a line break, which is a change of structure under the hood.
  await heading.dblclick();
  await editor.keyboard.press("Control+A");
  await editor.keyboard.type("Written by Ed");
  await editor.getByTestId("edit-done").click();
  const file = path.join(site.dir, "pages", "index.page.html");
  await expect.poll(() => readFileSync(file, "utf8")).toContain("Written by Ed");
  // The owner sees it at once.
  await expect(canvas(page).locator("h1").first()).toHaveText("Written by Ed");
  await editor.screenshot({ path: "e2e/editor/screenshots/people/editor.png" });

  // A new role counts at once: the open Studio starts again with it.
  await page.getByTestId("person-role-ed@example.com").click();
  await page.getByRole("option", { name: "Designer" }).click();
  await expect(editor.getByTestId("layers-panel")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "e2e/editor/screenshots/people/people.png" });

  // And without an account there is only the sign-in page.
  await page.getByTestId("person-ed@example.com").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await page.getByTestId("person-remove-confirm").click();
  await expect(editor).toHaveURL(/\/_auth\/login/, { timeout: 30_000 });

  const viewer = await join(page, browser, "Viewer", "vi@example.com");
  await ready(viewer);
  await canvas(viewer).locator("h1").first().dblclick();
  await expect(viewer.getByTestId("edit-done")).toHaveCount(0);
  await expect(viewer.getByTestId("save-version")).toHaveCount(0);
});

test("signing out leads to the sign-in page, and the account gets back in", async ({ page }) => {
  await page.goto(new URL("/_studio/", site.url).href);
  await expect(page).toHaveURL(/\/_auth\/login/);
  await page.getByLabel(/email/i).fill("olive@example.com");
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole("button").click();
  await ready(page);
  await page.getByTestId("account-menu").click();
  await expect(page.getByText("Olive Owner · Owner")).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/_auth\/login/);
});
