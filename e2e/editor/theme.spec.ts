import { expect, type Page, test } from "@playwright/test";
import { canvas, computedStyle, openStudio, settled } from "./helpers.ts";

/** A CSS variable as the canvas resolves it on the page root. */
function rootVar(page: Page, name: string): Promise<string> {
  return canvas(page)
    .locator("html")
    .evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop).trim(), `--${name}`);
}

async function openTheme(page: Page, preset = "fjord") {
  await openStudio(page, { fresh: true });
  await page.locator(".dv-tab", { hasText: "Theme" }).click();
  const panel = page.getByTestId("theme-panel");
  await panel.getByRole("tab", { name: "Presets" }).click();
  await page.getByTestId(`preset-${preset}`).click();
  await settled(page);
  await panel.getByRole("tab", { name: "Tokens" }).click();
  return panel;
}

async function menu(page: Page, token: string, item: string | RegExp) {
  await page.getByTestId(`token-menu-${token}`).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("a preset reaches the canvas and is one undo step", async ({ page }) => {
  await openStudio(page, { fresh: true });
  const before = await rootVar(page, "color-accent");
  await page.locator(".dv-tab", { hasText: "Theme" }).click();
  const panel = page.getByTestId("theme-panel");
  await panel.getByRole("tab", { name: "Presets" }).click();
  await page.getByTestId("preset-plum").click();
  await settled(page);
  const plum = await rootVar(page, "color-accent");
  expect(plum).not.toBe(before);
  expect(await rootVar(page, "radius-pill")).not.toBe("");

  await page.getByTestId("preset-fjord").click();
  await settled(page);
  expect(await rootVar(page, "color-accent")).not.toBe(plum);

  await page.getByTestId("undo").click();
  await settled(page);
  expect(await rootVar(page, "color-accent")).toBe(plum);
  await page.getByTestId("undo").click();
  await settled(page);
  expect(await rootVar(page, "color-accent")).toBe(before);
});

test("a color is edited per mode and the canvas previews each mode", async ({ page }) => {
  const panel = await openTheme(page);
  const light = page.getByTestId("token-value-color-bg");
  await light.fill("#ff0000");
  await light.press("Enter");
  const dark = page.getByTestId("token-dark-color-bg");
  await dark.fill("#00ff00");
  await dark.press("Enter");
  await settled(page);

  const html = canvas(page).locator("html");
  await panel.getByRole("radio", { name: "Light" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  expect(await rootVar(page, "color-bg")).toBe("#ff0000");

  await panel.getByRole("radio", { name: "Dark" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  expect(await rootVar(page, "color-bg")).toBe("#00ff00");
  expect(await computedStyle(html, "color-scheme")).toBe("dark");

  await panel.getByRole("radio", { name: "Auto" }).click();
  await expect(html).not.toHaveAttribute("data-theme", /.*/);
});

test("rename rewrites every use, and delete keeps the value where it was used", async ({
  page,
}) => {
  await openTheme(page);
  const accent = await rootVar(page, "color-accent");

  await menu(page, "color-accent", /Where it is used/);
  await expect(page.getByTestId("token-uses").locator("li").first()).toBeVisible();
  await page.keyboard.press("Escape");

  // Something on the page is painted with the token: find it, then follow it through.
  const painted = await canvas(page)
    .locator("body *")
    .evaluateAll((els) => {
      const probe = document.createElement("i");
      probe.style.color = "var(--color-accent)";
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      const hit = els.find((el) => {
        const style = getComputedStyle(el);
        return style.backgroundColor === want || style.color === want;
      });
      return hit?.getAttribute("data-n") ?? null;
    });
  expect(painted).not.toBeNull();
  const node = canvas(page).locator(`[data-n="${painted}"]`);
  const colors = async () =>
    `${await computedStyle(node, "color")} ${await computedStyle(node, "background-color")}`;
  const look = await colors();

  await menu(page, "color-accent", "Rename…");
  await page.getByTestId("token-rename-input").fill("color-brand");
  await page.getByTestId("token-rename-confirm").click();
  await settled(page);
  await expect(page.getByTestId("token-row-color-brand")).toBeVisible();
  expect(await rootVar(page, "color-accent")).toBe("");
  expect(await rootVar(page, "color-brand")).toBe(accent);
  expect(await colors()).toBe(look);

  await menu(page, "color-brand", "Delete…");
  await expect(page.getByTestId("token-delete-confirm")).toHaveText(
    "Keep the value there and delete",
  );
  await page.getByTestId("token-delete-confirm").click();
  await settled(page);
  await expect(page.getByTestId("token-row-color-brand")).toHaveCount(0);
  expect(await rootVar(page, "color-brand")).toBe("");
  expect(await colors()).toBe(look);

  // One undo for the delete, one for the rename.
  await page.getByTestId("undo").click();
  await settled(page);
  await expect(page.getByTestId("token-row-color-brand")).toBeVisible();
  await page.getByTestId("undo").click();
  await settled(page);
  await expect(page.getByTestId("token-row-color-accent")).toBeVisible();
});

test("a token goes back to its preset value", async ({ page }) => {
  await openTheme(page);
  const input = page.getByTestId("token-value-color-primary");
  const original = await input.inputValue();
  await input.fill("#123456");
  await input.press("Enter");
  await settled(page);
  expect(await rootVar(page, "color-primary")).toBe("#123456");
  await menu(page, "color-primary", /Reset to the Fjord preset/);
  await settled(page);
  await expect(input).toHaveValue(original);
});

test("tokens are created, reordered by dragging and filed in a group", async ({ page }) => {
  await openTheme(page);
  await page.getByTestId("token-add-kind:color").click();
  await page.getByTestId("token-new-name").fill("color-highlight");
  await page.getByTestId("token-new-value").fill("#fde047");
  await page.getByTestId("token-new-create").click();
  await settled(page);
  expect(await rootVar(page, "color-highlight")).toBe("#fde047");

  const names = () =>
    page
      .getByTestId("token-section-kind:color")
      .locator('[data-testid^="token-row-"]')
      .evaluateAll((rows) =>
        rows.map((row) => row.getAttribute("data-testid")?.slice("token-row-".length)),
      );
  expect((await names()).at(-1)).toBe("color-highlight");
  await page
    .getByTestId("token-grip-color-highlight")
    .dragTo(page.getByTestId("token-row-color-bg"));
  await settled(page);
  expect((await names())[0]).toBe("color-highlight");

  await menu(page, "color-highlight", "Move to group…");
  await page.getByTestId("token-group-input").fill("Brand");
  await page.getByTestId("token-group-confirm").click();
  await settled(page);
  await expect(
    page.getByTestId("token-section-group:Brand").getByTestId("token-row-color-highlight"),
  ).toBeVisible();
});

test("a base element style applies to every bare element and resets", async ({ page }) => {
  const panel = await openTheme(page);
  const heading = canvas(page).locator("h1").first();
  expect(await computedStyle(heading, "text-transform")).toBe("none");

  await panel.getByRole("tab", { name: "Elements" }).click();
  await page.getByTestId("base-tag").click();
  await page.getByRole("option", { name: "<h1>" }).click();
  await page.getByTestId("base-property").fill("text-transform");
  await page.getByTestId("base-value").fill("uppercase");
  await page.getByTestId("base-add").click();
  await settled(page);
  expect(await computedStyle(heading, "text-transform")).toBe("uppercase");

  await page.getByTestId("base-reset").click();
  await settled(page);
  expect(await computedStyle(heading, "text-transform")).toBe("none");
});

test("fonts say plainly that they need the Engine in the demo", async ({ page }) => {
  const panel = await openTheme(page);
  await panel.getByRole("tab", { name: "Fonts" }).click();
  await expect(page.getByTestId("fonts-no-engine")).toBeVisible();
});
