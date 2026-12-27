import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, settled, usePlacement } from "./helpers.ts";

/** A form from the Add panel to a message in the inbox, on a real Engine. */

let site: EngineSite | undefined;
test.afterEach(() => {
  site?.stop();
  site = undefined;
});

/** Fill in the published form as a visitor, without a script on the page. */
async function send(visitor: Page, origin: string, name: string, message: string) {
  await visitor.goto(`${origin}/`);
  await visitor.getByLabel("Name").fill(name);
  await visitor.getByLabel("Email").fill(`${name.toLowerCase()}@example.com`);
  await visitor.getByLabel("Message").fill(message);
  await visitor.locator("form button").click();
}

test("a form works as soon as it is on the page, and its messages are read in the Studio", async ({
  page,
  browser,
}) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  test.setTimeout(90_000);
  await usePlacement(page, "layout");
  site = await startEngine();
  const { origin } = new URL(site.url);
  await page.goto(site.url);
  await expect(canvas(page).locator("main > h1")).toBeVisible({ timeout: 30_000 });

  await page.getByTestId("add-group-forms").click();
  await page.getByTestId("tile-form").click();
  await settled(page);
  await expect(page.getByTestId("form-section")).toBeVisible();
  await page.getByTestId("form-name").fill("Write to us");
  await page.getByTestId("form-name").press("Enter");
  await page.getByTestId("form-message").fill("Thanks, talk soon.");
  await page.getByTestId("form-message").press("Enter");
  await page.getByTestId("form-notify").fill("owner@example.com");
  await page.getByTestId("form-notify").press("Enter");
  await expect(page.getByTestId("form-section")).toContainText("no mail server set up");
  await page.getByTestId("form-section").screenshot({
    path: "e2e/editor/screenshots/form-section.png",
  });
  await settled(page);

  const context = await browser.newContext();
  const visitor = await context.newPage();
  await send(visitor, origin, "Ada", "Do you open on Sundays?");
  await expect(visitor.getByText("Thanks, talk soon.")).toBeVisible();
  await send(visitor, origin, "Grace", "I would like to book a table.\nFor four, please.");
  await expect(visitor.getByText("Thanks, talk soon.")).toBeVisible();

  await page.getByTestId("form-messages").click();
  const dialog = page.getByTestId("messages-dialog");
  const list = page.getByTestId("message-list");
  await expect(list.getByText("Ada", { exact: true })).toBeVisible();
  await expect(page.getByTestId("messages-all")).toContainText("2");
  await list.getByText("Grace", { exact: true }).click();
  await expect(page.getByTestId("message")).toContainText("For four, please.");
  await expect(page.getByTestId("message").getByText("Reply")).toHaveAttribute(
    "href",
    /^mailto:grace/,
  );
  await expect(page.getByTestId("messages-all")).toContainText("1");
  await dialog.screenshot({ path: "e2e/editor/screenshots/messages.png" });

  const download = page.waitForEvent("download");
  await page.getByTestId("messages-export").click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);

  await page.getByTestId("message-spam").click();
  await expect(list.getByText("Grace", { exact: true })).toHaveCount(0);
  await page.getByTestId("messages-spam").click();
  await list.getByText("Grace", { exact: true }).click();
  await page.getByTestId("message-delete").click();
  await page.getByTestId("message-delete-dialog").getByRole("button", { name: "Delete" }).click();
  await expect(list).toContainText("Nothing here yet.");
  await page.getByTestId("messages-all").click();
  await expect(list.getByText("Ada", { exact: true })).toBeVisible();
  await context.close();
});
