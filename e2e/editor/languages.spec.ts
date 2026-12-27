import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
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

test("a site is translated in the Studio", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-languages").click();
  const dialog = page.getByTestId("languages-dialog");
  await dialog.getByTestId("lang-add").click();
  await page.getByRole("option", { name: "Français (fr)" }).click();
  const row = dialog.getByTestId("lang-row").first();
  await expect(row).toBeVisible();
  const text = (await row.locator("p").innerText()).trim();
  await row.getByRole("textbox").fill("Bonjour");
  await dialog.getByTestId("lang-missing").focus();
  await expect(dialog.getByRole("tab", { name: /Français 1 of/ })).toBeVisible();
  await page.screenshot({ path: "test-results/canvas-shots/languages.png" });
  await dialog.getByTestId("lang-missing").check();
  await expect(dialog.getByTestId("lang-row").locator("p", { hasText: text })).not.toHaveText([
    text,
  ]);
  const link = dialog.getByRole("link", { name: "Open /fr" });
  await expect(link).toHaveAttribute("href", "/fr");
  const shown = await page.request.get(new URL("/fr", site.url).href);
  expect(await shown.text()).toContain("Bonjour");
});

test("the question about cookies holds a video back until it is answered", async ({
  page,
  context,
}) => {
  await context.route("https://video.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>The film</h1>" }),
  );
  await page.getByTestId("open-settings").click();
  await page.getByTestId("consent-on").check();
  await expect(page.getByTestId("consent-text")).toBeVisible();
  await page.getByTestId("consent-on").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/canvas-shots/consent-settings.png" });
  await page.getByTestId("settings-done").click();
  const file = path.join(site.dir, "pages", "index.page.html");
  const html = readFileSync(file, "utf8");
  writeFileSync(
    file,
    html.replace("</main>", '<iframe src="https://video.example/1" title="Film"></iframe></main>'),
  );
  await expect(canvas(page).locator("iframe")).toHaveCount(1);

  await page.goto(new URL("/", site.url).href);
  const question = page.locator(".cms-consent");
  await expect(question).toBeVisible();
  const film = page.frameLocator('iframe[title="Film"]');
  await expect(film.locator("body")).toContainText("cookies");
  await page.screenshot({ path: "test-results/canvas-shots/consent.png" });
  await question.getByRole("button", { name: "Accept" }).click();
  await expect(film.locator("h1")).toHaveText("The film");
  await expect(question).toHaveCount(0);
});
