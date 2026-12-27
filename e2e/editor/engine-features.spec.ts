import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, settled } from "./helpers.ts";

/**
 * Parts of the Studio that only exist with an Engine behind it: the preview served by
 * the site runtime, and fonts, which the Engine downloads or stores into the site.
 */
const root = path.resolve(import.meta.dirname, "../..");
let site: EngineSite | undefined;

test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});
test.afterEach(() => {
  site?.stop();
  site = undefined;
});

/** Every page, stylesheet and script of a static build, joined: what a visitor's browser could be told to load. */
function buildSite(dir: string): { out: string; text: string } {
  const out = path.join(path.dirname(dir), "out");
  // Through a shell: on Windows bun is a shim that only a shell can start.
  execSync(`bun apps/engine/src/main.ts build "${dir}" --target static --out "${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  const texts: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(html|css|js)$/.test(entry.name)) texts.push(readFileSync(file, "utf8"));
    }
  };
  walk(out);
  return { out, text: texts.join("\n") };
}

/** Whether the frame has loaded a face of `family` and draws the element with it. */
async function drawnWith(page: Page, selector: string, family: string): Promise<boolean> {
  return canvas(page)
    .locator(selector)
    .first()
    .evaluate(async (element, name) => {
      await document.fonts.ready;
      const first = getComputedStyle(element).fontFamily.split(",")[0]?.replace(/["']/g, "").trim();
      const loaded = [...document.fonts].some(
        (face) => face.family.replace(/["']/g, "") === name && face.status === "loaded",
      );
      return first === name && loaded;
    }, family);
}

test("the preview shows the page the Engine serves, and opens it in a tab", async ({
  page,
  context,
}) => {
  const heading = await canvas(page).locator("body[data-n] h1").innerText();
  await page.getByTestId("preview-open").click();
  await expect(page.getByTestId("preview")).toBeVisible();
  await expect(page.getByTestId("preview-mode")).toHaveText("Served by the Engine");

  // The frame holds the published page: the same words, none of the editor's ids.
  const served = page.frameLocator('[data-testid="preview-frame"]');
  await expect(served.locator("h1")).toHaveText(heading);
  await expect(served.locator("[data-n]")).toHaveCount(0);
  await expect(page.getByTestId("preview-frame")).toHaveAttribute("src", /^\/\?site=/);

  await page.getByRole("radio", { name: /Phone/ }).click();
  await expect(page.getByTestId("preview-size")).toHaveText(/^390px/);
  expect(await served.locator("html").evaluate(() => window.innerWidth)).toBe(390);
  await page.getByTestId("preview-reload").click();
  await expect(served.locator("h1")).toHaveText(heading);

  const opened = context.waitForEvent("page");
  await page.getByTestId("preview-open-tab").click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(new URL(tab.url()).pathname).toBe("/");
  await expect(tab.locator("h1")).toHaveText(heading);
  await expect(tab.locator("[data-n]")).toHaveCount(0);
  await tab.close();

  await page.getByTestId("preview-close").click();
  await expect(page.getByTestId("preview")).toHaveCount(0);
});

test("a font from the catalogue is downloaded into the site and drawn from there", async ({
  page,
}) => {
  const online = await fetch("https://cdn.jsdelivr.net/npm/@fontsource/inter@latest/LICENSE")
    .then((response) => response.ok)
    .catch(() => false);
  test.skip(!online, "the font catalogue needs the network, and it cannot be reached");
  const dir = site!.dir;

  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  await page.getByTestId("theme-panel").getByRole("tab", { name: "Fonts", exact: true }).click();
  await page.getByTestId("font-search").fill("inter");
  await page.getByTestId("font-install-inter").click();
  const installed = page.getByTestId("font-Inter");
  await expect(installed).toBeVisible({ timeout: 40_000 });
  await settled(page);

  const fonts = path.join(dir, "public", "fonts");
  expect(readdirSync(fonts).sort()).toEqual([
    "LICENSES.txt",
    "inter-latin-wght-italic.woff2",
    "inter-latin-wght-normal.woff2",
  ]);
  // The licence itself, not a pointer to it.
  const licenses = readFileSync(path.join(fonts, "LICENSES.txt"), "utf8");
  expect(licenses).toContain("The Inter Project Authors");
  expect(licenses).toContain("SIL OPEN FONT LICENSE Version 1.1");
  expect(licenses).toContain("PERMISSION & CONDITIONS");

  await installed.getByTestId("font-use-body").click();
  await installed.getByTestId("font-use-heading").click();
  await settled(page);
  await expect.poll(() => drawnWith(page, "body[data-n] p", "Inter")).toBe(true);
  await expect.poll(() => drawnWith(page, "body[data-n] h1", "Inter")).toBe(true);

  await expect
    .poll(() => readFileSync(path.join(dir, "styles", "tokens.css"), "utf8"), { timeout: 15_000 })
    .toContain("Inter");
  const { out, text } = buildSite(dir);
  expect(existsSync(path.join(out, "fonts", "inter-latin-wght-normal.woff2"))).toBe(true);
  expect(existsSync(path.join(out, "fonts", "LICENSES.txt"))).toBe(true);
  expect(text).toMatch(
    /@font-face\s*\{[^}]*font-family:\s*"?Inter"?[^}]*url\("?\/fonts\/inter-latin-wght-normal\.woff2/,
  );
  // Nothing a visitor loads comes from another company's server.
  expect(text).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
  expect(text).not.toMatch(/jsdelivr|fontsource|googleapis|gstatic/);
});

test("a font file of one's own is stored in the site and drawn on the canvas", async ({ page }) => {
  const dir = site!.dir;
  const file = path.join(
    root,
    "apps/editor/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  );
  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  await page.getByTestId("theme-panel").getByRole("tab", { name: "Fonts", exact: true }).click();
  await expect(page.getByTestId("font-upload")).toBeEnabled();
  // The button opens the system's file dialog; the test hands the file to the field behind it.
  await page.getByTestId("font-file").setInputFiles(file);
  const item = page.locator(".font-item");
  await expect(item).toHaveCount(1, { timeout: 20_000 });
  const family = (await item.locator(".font-item-name").innerText()).trim();
  expect(family).toMatch(/Geist/);
  await settled(page);
  const stored = readdirSync(path.join(dir, "public", "fonts"));
  expect(stored).toEqual(["geist-latin-wght-normal.woff2"]);
  expect(
    readFileSync(path.join(dir, "public", "fonts", stored[0]!)).equals(readFileSync(file)),
  ).toBe(true);

  await item.getByTestId("font-use-heading").click();
  await settled(page);
  await expect.poll(() => drawnWith(page, "body[data-n] h1", family)).toBe(true);

  await expect
    .poll(() => readFileSync(path.join(dir, "styles", "tokens.css"), "utf8"), { timeout: 15_000 })
    .toContain(family);
  const { out, text } = buildSite(dir);
  expect(existsSync(path.join(out, "fonts", stored[0]!))).toBe(true);
  expect(text).toContain(`/fonts/${stored[0]}`);
  expect(text).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
});

test("motion: chosen on the bar, still on the canvas, moving on the site", async ({ page }) => {
  const heading = canvas(page).locator("h1").first();
  const running = () => heading.evaluate((element) => element.getAnimations().length);
  await heading.click();
  await page.getByTestId("tb-motion").click();
  const menu = page.getByRole("dialog").getByTestId("motion-controls");
  await menu.getByTestId("motion-up").click();
  // Shown once, so that one sees what was picked; the page on the canvas does not move by itself.
  await expect.poll(running).toBe(1);
  await expect.poll(running).toBe(0);
  await page.screenshot({ path: "test-results/canvas-shots/motion-menu.png" });
  await menu.getByText("Page opens").click();
  await menu.getByTestId("hover-lift").click();
  await settled(page);
  await page.keyboard.press("Escape");

  // Under the mouse nothing moves on the canvas, or it could not be placed.
  await page.mouse.move(5, 5);
  await expect.poll(running).toBe(0);
  const before = await heading.boundingBox();
  await heading.hover();
  await page.waitForTimeout(400);
  expect(await heading.boundingBox()).toEqual(before);

  const visitor = await page.context().newPage();
  await visitor.goto(new URL("/", site!.url).href);
  const live = visitor.locator("h1").first();
  await expect
    .poll(() => live.evaluate((element) => getComputedStyle(element).animationName))
    .toBe("cms-up");
  expect(await live.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => live.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
  await live.hover();
  await expect
    .poll(() => live.evaluate((element) => getComputedStyle(element).translate))
    .toBe("0px -6px");

  // For somebody who asked for less motion, it is simply there.
  await visitor.emulateMedia({ reducedMotion: "reduce" });
  await visitor.reload();
  expect(await live.evaluate((element) => element.getAnimations().length)).toBe(0);
  await visitor.close();

  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect
    .poll(() => heading.evaluate((element) => getComputedStyle(element).animationName))
    .toBe("none");
});

test("motion: an effect that goes with the scrolling, and one between pages", async ({ page }) => {
  await canvas(page).locator("h1").first().click();
  await page.getByTestId("tb-motion").click();
  const menu = page.getByRole("dialog").getByTestId("motion-controls");
  await menu.getByTestId("motion-turn").click();
  // When and how fast is up to the scrolling.
  await expect(menu.getByText("Page opens")).toHaveCount(0);
  await expect(menu.getByText("Normal")).toHaveCount(0);
  await page.screenshot({ path: "test-results/canvas-shots/motion-scroll.png" });
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  await page.getByTestId("theme-between").click();
  await page.getByRole("option", { name: "Fade" }).click();
  await settled(page);
  await page.screenshot({ path: "test-results/canvas-shots/theme-between.png" });

  const visitor = await page.context().newPage();
  await visitor.goto(new URL("/", site!.url).href);
  const live = visitor.locator("h1").first();
  await visitor.addStyleTag({ content: "body { padding-block: 100vh !important }" });
  const turned = async (at: "start" | "end") => {
    await live.evaluate((element, block) => element.scrollIntoView({ block }), at);
    await visitor.waitForTimeout(100);
    return Number.parseFloat(await live.evaluate((element) => getComputedStyle(element).rotate));
  };
  expect(await turned("start")).toBeGreaterThan(3);
  expect(await turned("end")).toBeLessThan(-3);
  const sheet = await visitor.evaluate(() =>
    [...document.styleSheets].flatMap((each) => [...each.cssRules].map((r) => r.cssText)).join(),
  );
  expect(sheet).toContain("@view-transition");
  await visitor.close();
});
