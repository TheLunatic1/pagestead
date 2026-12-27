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

test("a page and an element are kept for a group of members", async ({ page }) => {
  await page.route("**/_api/members?*", (route) =>
    route.fulfill({
      json: {
        on: true,
        mail: false,
        total: 2,
        waiting: 1,
        members: [
          {
            id: "a",
            name: "Ada Lovelace",
            email: "ada@example.com",
            status: "waiting",
            confirmed: false,
            groups: [],
            createdAt: "2026-01-01T00:00:00Z",
            seenAt: null,
          },
          {
            id: "b",
            name: "Grace Hopper",
            email: "grace@example.com",
            status: "active",
            confirmed: true,
            groups: ["Gold"],
            createdAt: "2026-01-01T00:00:00Z",
            seenAt: null,
          },
        ],
      },
    }),
  );
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-members").click();
  const dialog = page.getByTestId("members-dialog");
  await dialog.getByTestId("members-group").fill("Gold");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".mem-rules .mem-chip")).toHaveText("Gold");
  await expect(dialog.getByTestId("member")).toHaveCount(2);
  await page.screenshot({ path: "test-results/canvas-shots/members.png" });
  await page.keyboard.press("Escape");

  await page.getByTestId("add-group-members").click();
  await page.screenshot({ path: "test-results/canvas-shots/members-add.png" });
  await canvas(page).locator("h1").first().click();
  await page.getByTestId("show-to").click();
  await page.getByRole("option", { name: "Members in “Gold”" }).click();
  await expect(canvas(page).locator("h1").first()).toHaveAttribute("data-show", "group:Gold");
  // Who is not signed in gets the page without it.
  await expect
    .poll(async () => (await page.request.get(new URL("/", site.url).href)).text())
    .not.toContain("<h1");
});
