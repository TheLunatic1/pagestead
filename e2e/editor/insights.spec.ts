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

test("visitors are shown as numbers, a chart and lists", async ({ page }) => {
  await page.getByTestId("open-insights").click();
  // On the computer it is built on, nobody is a visitor.
  await expect(page.getByTestId("insights")).toContainText(
    "Visitors are counted where the site is public",
  );
  await page.keyboard.press("Escape");
  await page.route("**/_api/stats?*", (route) => {
    const count = Number(new URL(route.request().url()).searchParams.get("days"));
    const days = Array.from({ length: count }, (_, i) => ({
      day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      visitors: Math.round(40 + 30 * Math.sin(i / 3) + (i % 5) * 4),
      views: 180,
    }));
    const pages = ["/", "/about", "/menu", "/blog", "/blog/opening", "/contact", "/jobs"];
    return route.fulfill({
      json: {
        on: true,
        days,
        pages: pages.map((name, i) => ({ name, count: 900 - i * 120 })),
        sources: [
          { name: "direct", count: 420 },
          { name: "search.example", count: 310 },
        ],
        devices: [
          { name: "phone", count: 640 },
          { name: "computer", count: 400 },
        ],
        missing: [{ name: "/old-page", count: 7 }],
        forms: [{ name: "Contact", count: 12 }],
      },
    });
  });
  await page.getByTestId("open-insights").click();
  const chart = page.getByTestId("insights-chart");
  await expect(chart.locator(".ins-bar")).toHaveCount(30);
  await chart.locator(".ins-canvas").hover();
  await expect(chart.locator(".ins-tip")).toContainText("Pages seen");
  await page.screenshot({ path: "test-results/canvas-shots/insights.png" });
  await page.getByTestId("insights-range").click();
  await page.getByRole("option", { name: "Last 365 days" }).click();
  await expect(chart.locator(".ins-bar")).toHaveCount(365);
});

test("the check-up says what is wrong and leads there", async ({ page }) => {
  await page.getByTestId("open-insights").click();
  await page.getByRole("tab", { name: "Check-up" }).click();
  await expect(page.getByTestId("check-summary")).toContainText("to improve");
  await page.screenshot({ path: "test-results/canvas-shots/checkup.png" });
  await page.getByRole("button", { name: "No description for search engines" }).click();
  await expect(page.getByTestId("insights")).toHaveCount(0);
});
