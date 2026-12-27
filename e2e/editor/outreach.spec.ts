import { expect, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

let site: EngineSite;
test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});
test.afterEach(() => site?.stop());

test("an automation is made from a recipe, changed, turned off and removed", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-automations").click();
  const dialog = page.getByTestId("automations-dialog");
  await expect(dialog).toContainText("They run on the server of the public site");
  await dialog.getByTestId("auto-recipe-answer").click();
  await dialog.getByTestId("auto-subject").locator("visible=true").fill("Thanks!");
  await dialog.getByRole("button", { name: "Wait" }).click();
  await dialog.getByRole("button", { name: "Only in some cases" }).click();
  await page.screenshot({ path: "test-results/canvas-shots/automation.png" });
  await dialog.getByTestId("auto-save").click();
  const row = dialog.getByTestId("automation");
  await expect(row).toContainText("Send an email, Wait");
  await row.getByRole("checkbox").uncheck();
  await row.getByRole("button").click();
  await expect(dialog.getByTestId("auto-subject").locator("visible=true")).toHaveValue("Thanks!");
  await dialog.getByRole("button", { name: "Delete automation" }).click();
  await expect(row).toHaveCount(0);
});

test("a letter is written, seen, tried and sent", async ({ page }) => {
  const calls: string[] = [];
  const issues: Record<string, unknown>[] = [];
  await page.route("**/_api/newsletter**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push(`${request.method()} ${path.split("/").at(-1)}`);
    if (path.endsWith("/preview"))
      return route.fulfill({ json: { html: `<h1>${request.postDataJSON().subject}</h1>` } });
    if (path.endsWith("/send"))
      issues.push({
        id: "a",
        subject: "Spring",
        text: "x",
        status: "sent",
        at: "2026-01-01T00:00:00Z",
        sent: 12,
        failed: 1,
        total: 13,
      });
    return route.fulfill({
      json: { on: true, canSend: true, counts: { asked: 2, active: 13, left: 1 }, issues },
    });
  });
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-newsletter").click();
  const dialog = page.getByTestId("newsletter-dialog");
  await dialog.getByTestId("news-new").click();
  await dialog.getByTestId("news-subject").locator("visible=true").fill("Spring");
  await dialog.getByTestId("news-text").fill("# Hello");
  await expect(dialog.frameLocator("iframe").locator("h1")).toHaveText("Spring");
  await page.screenshot({ path: "test-results/canvas-shots/newsletter.png" });
  await dialog.getByTestId("news-send").click();
  await page.getByTestId("news-send-dialog").getByRole("button", { name: "Send to 13" }).click();
  await expect(dialog).toContainText("Sent to 12 · 1 could not be delivered");
  expect(calls).toContain("POST send");
});
