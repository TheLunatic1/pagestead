import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { authored, css, dragHandle, handle } from "./canvas-helpers.ts";
import { built, type EngineSite, git, startEngine } from "./engine-site.ts";
import { canvas, centerOf, drag, settled } from "./helpers.ts";

/**
 * The Phase 1 exit test: a person with a mouse builds and restyles a page, and what they
 * made is in the site's files and in the static build. The keyboard is used only to type
 * text (a name, a sentence, a number); every `fill` and `type` below is that, and there is
 * no shortcut anywhere. Runs against a real Engine, on a site made by the New site dialog.
 */
const root = path.resolve(import.meta.dirname, "../..");
const SHOTS = process.env.EXIT_SHOTS;
let taken = 0;

/** Pictures of each stage for a person to look at, when EXIT_SHOTS names a folder. */
async function look(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS, `${String(++taken).padStart(2, "0")}-${name}.png`),
  });
}

let site: EngineSite | undefined;
test.afterAll(() => site?.stop());

const sections = (page: Page): Locator => canvas(page).locator("body[data-n] > *");

/** Every button of the page: the library draws them as links or buttons that never wrap. */
function buttons(page: Page): Promise<{ radius: string; background: string }[]> {
  return canvas(page)
    .locator("body a, body button")
    .evaluateAll((all) =>
      all
        .map((el) => getComputedStyle(el))
        .filter((style) => style.cursor === "pointer" && style.whiteSpace === "nowrap")
        .map((style) => ({ radius: style.borderTopLeftRadius, background: style.backgroundColor })),
    );
}

/**
 * Turn the wheel over the stage until the top (or the bottom) of `target` is near the
 * middle of it, or the page can scroll no further.
 */
async function wheelTo(page: Page, target: Locator, edge: "top" | "bottom" = "top") {
  const stage = (await page.getByTestId("stage").boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  let last = Number.NaN;
  for (let turn = 0; turn < 80; turn++) {
    const box = (await target.boundingBox())!;
    const at = edge === "top" ? box.y : box.y + box.height;
    const off = at - (stage.y + stage.height / 2);
    if (Math.abs(off) < 120 || at === last) return;
    last = at;
    await page.mouse.wheel(0, Math.sign(off) * Math.min(Math.abs(off), 400));
    await page.waitForTimeout(80);
  }
}

test("a page is built, restyled, saved and published with the mouse", async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  test.setTimeout(240_000);
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n]")).toBeAttached({ timeout: 30_000 });

  // A new site from a template, through the dialog.
  await page.getByTestId("open-new-site").click();
  await page.getByTestId("new-site-name").fill("Harbour Studio");
  await page.getByTestId("template-agency").click();
  await page.getByTestId("new-site-create").click();
  await expect(page).toHaveURL(/site=harbour-studio/, { timeout: 30_000 });
  // The window loads again on the new site.
  await expect(page.getByTestId("page-select")).toContainText("Fold & Field", { timeout: 30_000 });
  await expect(canvas(page).locator("body[data-n] h1").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
  const dir = path.join(path.dirname(site.dir), "harbour-studio");
  const homeButtons = (await buttons(page)).length;
  expect(homeButtons).toBeGreaterThan(1);
  await look(page, "new-site");

  // A new page.
  await page.getByTestId("new-page").click();
  await page.getByTestId("new-page-path").fill("/launch");
  await page.getByTestId("new-page-title").fill("Launch");
  await page.getByTestId("new-page-create").click();
  await expect(sections(page)).toHaveCount(0);

  // Five sections: two by click, two by drag to the end, one by click again.
  await page.getByTestId("add-panel").getByRole("tab", { name: "Sections", exact: true }).click();
  await page.getByTestId("add-header-nav").click();
  await expect(sections(page)).toHaveCount(1);
  await page.getByTestId("add-hero-centered").click();
  await expect(sections(page)).toHaveCount(2);
  for (const [index, id] of ["features-grid", "pricing-cards"].entries()) {
    await wheelTo(page, sections(page).last(), "bottom");
    const last = (await sections(page).last().boundingBox())!;
    const stage = (await page.getByTestId("stage").boundingBox())!;
    await drag(page, await centerOf(page.getByTestId(`add-${id}`)), {
      x: last.x + last.width / 2,
      y: Math.min(last.y + last.height - 12, stage.y + stage.height - 24),
    });
    await look(page, `drag-${id}`);
    await expect(sections(page)).toHaveCount(3 + index);
  }
  await page.getByTestId("add-cta-banner").click();
  await expect(sections(page)).toHaveCount(5);
  await settled(page);
  const order = () =>
    sections(page).evaluateAll((all) => all.map((el) => el.tagName.toLowerCase()));
  expect((await order())[0]).toBe("header");
  await look(page, "five-sections");

  // One more, dropped at an exact spot: between the hero and the features.
  const hero = sections(page).nth(1);
  const features = sections(page).nth(2);
  const featuresId = await features.getAttribute("data-n");
  await wheelTo(page, features);
  const top = (await features.boundingBox())!;
  await drag(page, await centerOf(page.getByTestId("add-logos-row")), {
    x: top.x + top.width / 2,
    y: top.y + 4,
  });
  await expect(sections(page)).toHaveCount(6);
  await settled(page);
  expect(await sections(page).nth(3).getAttribute("data-n")).toBe(featuresId);
  await look(page, "dropped-between");

  // Text, edited in place: double-click, select the line with a triple click, type.
  const heading = hero.locator("h1");
  await wheelTo(page, heading);
  await heading.dblclick();
  await expect(page.getByTestId("edit-done")).toBeVisible();
  await heading.click({ clickCount: 3 });
  await page.keyboard.type("Harbour tours, booked in a minute");
  await page.getByTestId("edit-done").click();
  await settled(page);
  await expect(heading).toHaveText("Harbour tours, booked in a minute");

  // Resize and re-space on the canvas.
  const cta = hero.locator("a").first();
  await cta.click();
  await expect(handle(page, "resize:e")).toBeVisible();
  const width = (await cta.boundingBox())!.width;
  await dragHandle(page, "resize:e", 60, 0);
  expect(await authored(cta, "width")).not.toBe("");
  expect((await cta.boundingBox())!.width).toBeGreaterThan(width + 20);
  await heading.click();
  await expect(handle(page, "margin:bottom")).toBeVisible();
  await dragHandle(page, "margin:bottom", 0, 24);
  expect(await authored(heading, "margin-bottom")).not.toBe("");
  await look(page, "resized");

  // A theme preset, then dark mode, then back.
  const before = await buttons(page);
  expect(before.length).toBeGreaterThanOrEqual(5);
  await page.getByRole("tab", { name: "Theme", exact: true }).click();
  const theme = page.getByTestId("theme-panel");
  await theme.getByRole("tab", { name: "Presets", exact: true }).click();
  await page.getByTestId("preset-fjord").click();
  await settled(page);
  await expect(page.getByTestId("preset-fjord")).toHaveAttribute("aria-pressed", "true");
  const preset = await buttons(page);
  expect(preset.map((b) => b.background)).not.toEqual(before.map((b) => b.background));
  // The sections paint the page: the body itself has no color of its own.
  const body = sections(page).first();
  const lightBackground = await css(body, "background-color");
  await theme.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(canvas(page).locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => css(body, "background-color")).not.toBe(lightBackground);
  await look(page, "dark");
  await theme.getByRole("radio", { name: "Light", exact: true }).click();
  await expect.poll(() => css(body, "background-color")).toBe(lightBackground);

  // Every button of the site, restyled at once: the accent color and the corner radius.
  await theme.getByRole("tab", { name: "Tokens", exact: true }).click();
  await page.getByRole("button", { name: "color-accent, light: open color picker" }).click();
  const hue = (await page.getByTestId("color-hue").boundingBox())!;
  await page.mouse.click(hue.x + hue.width * 0.85, hue.y + hue.height / 2);
  await page.getByTestId("token-row-color-accent").getByText("color-accent").click();
  await settled(page);
  const radius = page.getByTestId("token-value-radius");
  await radius.scrollIntoViewIfNeeded();
  await radius.fill("22");
  await page.getByTestId("token-row-radius").getByText("radius", { exact: true }).click();
  await settled(page);
  await look(page, "restyled");
  const restyled = await buttons(page);
  expect(restyled.length).toBe(preset.length);
  for (const [index, button] of restyled.entries()) {
    expect(button.radius, `button ${index}`).toBe("22px");
    // The filled ones took the new accent; outlined and ghost ones have none to take.
    if (preset[index]!.background === preset[0]!.background)
      expect(button.background, `button ${index}`).not.toBe(preset[index]!.background);
  }
  const accent = restyled[0]!.background;
  // Site-wide: the home page's buttons changed with them.
  await page.getByRole("tab", { name: "Pages", exact: true }).click();
  await page.getByTestId("page-row").filter({ hasText: /\/$/ }).first().click();
  await expect(canvas(page).locator("body[data-n] h1").first()).not.toHaveText(/Harbour tours/);
  const home = await buttons(page);
  expect(home.length).toBe(homeButtons);
  for (const button of home) expect(button.radius).toBe("22px");
  expect(home.map((b) => b.background)).toContain(accent);
  await page.getByTestId("page-row").filter({ hasText: "/launch" }).click();
  await expect(heading).toHaveText("Harbour tours, booked in a minute");

  // A style for phones only.
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await heading.click();
  await page.getByRole("tab", { name: "Inspector", exact: true }).click();
  await expect(page.getByTestId("inspector-breakpoint")).toHaveText("Mobile");
  const align = page.getByTestId("style-text-align");
  await align.scrollIntoViewIfNeeded();
  await align.getByRole("radio").first().click();
  await settled(page);
  expect(await authored(heading, "text-align", { media: "767" })).not.toBe("");
  expect(await authored(heading, "text-align")).toBe("");
  await look(page, "mobile");
  await page.getByRole("radio", { name: /Desktop/ }).click();

  // Save a version.
  await page.getByTestId("save-version").click();
  await page.getByTestId("version-message").fill("Launch page");
  await page.getByTestId("version-save").click();
  // The first version of a new site also makes its repository: until then Git has no answer.
  const lastVersion = () => {
    try {
      return git(dir, "log", "-1", "--format=%s");
    } catch {
      return "";
    }
  };
  await expect.poll(lastVersion, { timeout: 20_000 }).toBe("Launch page");
  expect(git(dir, "status", "--porcelain")).toBe("");

  // The page file, edited by hand: the canvas follows.
  const file = path.join(dir, "pages", "launch.page.html");
  const source = readFileSync(file, "utf8");
  expect(source).toContain("Harbour tours, booked in a minute");
  writeFileSync(file, source.replace("booked in a minute", "booked by hand"));
  await expect(heading).toHaveText("Harbour tours, booked by hand", { timeout: 20_000 });
  await look(page, "edited-on-disk");

  // The static build has all of it, and nothing of the editor.
  const out = path.join(path.dirname(site.dir), "out");
  // Through a shell: on Windows bun is a shim that only a shell can start.
  execSync(`bun apps/engine/src/main.ts build "${dir}" --target static --out "${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  const html = readFileSync(path.join(out, "launch", "index.html"), "utf8");
  expect(html).toContain("Harbour tours, booked by hand");
  expect(html).not.toContain("data-n=");
  expect(html.match(/<(section|header|footer)\b/g)?.length).toBeGreaterThanOrEqual(6);
  const sheets = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)]
    .map((match) => readFileSync(path.join(out, ...match[1]!.split("/")), "utf8"))
    .join("\n");
  const styles = `${html}\n${sheets}`;
  expect(styles).toMatch(/--radius:\s*22px/);
  expect(styles).toMatch(/@media[^{]*max-width:\s*767px[^{]*\{[^@]*text-align/);
});
