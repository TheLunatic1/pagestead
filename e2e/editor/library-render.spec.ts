import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Page, test } from "@playwright/test";

/**
 * Every built-in library item and every template page, as a visitor would get it
 * (published HTML, no Studio): no sideways scrolling at any default breakpoint, every
 * control reachable with Tab, and a screenshot of each for the eye.
 *
 * Screenshots and contact sheets land in e2e/.library-out/ (not committed).
 */

const root = path.resolve(import.meta.dirname, "../..");
// LIBRARY_OUT moves the output (so two runs do not share a folder); LIBRARY_GROUPS limits
// the item tests to some Add-panel groups, e.g. "Hero,Pricing", while working on those.
const out = path.resolve(root, process.env.LIBRARY_OUT ?? path.join("e2e", ".library-out"));
const onlyGroups = process.env.LIBRARY_GROUPS?.split(",").map((group) => group.trim());
const pages = path.join(out, "pages");
const shots = path.join(out, "screenshots");
const sheets = path.join(out, "sheets");

interface Manifest {
  items: {
    id: string;
    name: string;
    category: string;
    group: string;
    family: string;
    previewWidth: number;
  }[];
  templates: { id: string; name: string; pages: { path: string; file: string }[] }[];
}

const WIDTHS = [1280, 768, 390] as const;

let manifest: Manifest;

test.beforeAll(() => {
  // Through a shell on Windows (bun is a .cmd shim there), so the path is quoted: the
  // repo folder may have a space in its name.
  const windows = process.platform === "win32";
  execFileSync("bun", ["packages/library/scripts/render.ts", windows ? `"${pages}"` : pages], {
    cwd: root,
    stdio: "inherit",
    shell: windows,
  });
  manifest = JSON.parse(readFileSync(path.join(pages, "manifest.json"), "utf8")) as Manifest;
  if (onlyGroups) {
    manifest.items = manifest.items.filter((item) => onlyGroups.includes(item.group));
    manifest.templates = [];
  }
  for (const dir of [shots, sheets]) mkdirSync(dir, { recursive: true });
});

const fileUrl = (file: string) => pathToFileURL(path.join(pages, file)).href;

const shot = (id: string, width: number) => path.join(shots, `${id}-${width}.png`);

/** How far the page can scroll sideways, and what sticks out when it can. */
async function overflow(page: Page): Promise<{ extra: number; culprits: string[] }> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const extra = document.documentElement.scrollWidth - width;
    const culprits: string[] = [];
    if (extra > 0)
      for (const element of document.body.querySelectorAll("*")) {
        const box = element.getBoundingClientRect();
        if (box.width > 0 && box.right > width + 0.5 && culprits.length < 5)
          culprits.push(`<${element.localName}> right=${Math.round(box.right)}`);
      }
    return { extra, culprits };
  });
}

/** Focusable things that Tab did not reach. Radios of one group count once, as they do for Tab. */
async function unreachable(page: Page): Promise<string[]> {
  const total = await page.evaluate(() => {
    const all = [
      ...document.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, summary, [tabindex], video[controls], iframe",
      ),
    ].filter((element) => !element.closest("dialog:not([open]), [popover]:not(:popover-open)"));
    for (const marked of document.querySelectorAll<HTMLElement>("[data-focus-key]"))
      delete marked.dataset.focusKey;
    const groups = new Set<string>();
    let index = 0;
    for (const element of all) {
      // Not drawn at all (inside something folded away) is out of the tab order by design;
      // a checkbox that is only clipped to a pixel is still in it.
      if (!element.checkVisibility()) continue;
      if (element instanceof HTMLInputElement && element.type === "radio") {
        if (groups.has(element.name)) continue;
        groups.add(element.name);
        element.dataset.focusKey = `radio:${element.name}`;
      } else element.dataset.focusKey = `f${index++}`;
    }
    return document.querySelectorAll("[data-focus-key]").length;
  });
  const reached = new Set<string>();
  // A media element holds several stops of its own, so allow for more presses than targets.
  for (let press = 0; press < total * 3 + 8 && reached.size < total; press++) {
    await page.keyboard.press("Tab");
    const key = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) return null;
      if (active instanceof HTMLInputElement && active.type === "radio")
        return `radio:${active.name}`;
      return active.dataset.focusKey ?? null;
    });
    if (key) reached.add(key);
  }
  return page.evaluate(
    (seen) =>
      [...document.querySelectorAll<HTMLElement>("[data-focus-key]")]
        .filter((element) => !seen.includes(element.dataset.focusKey!))
        .map((element) => `<${element.localName}> ${element.textContent?.trim().slice(0, 30)}`),
    [...reached],
  );
}

test("no item scrolls sideways at any breakpoint, and every control is reachable by keyboard", async ({
  page,
}) => {
  test.setTimeout(900_000);
  const problems: string[] = [];
  for (const item of manifest.items) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(fileUrl(`items/default/${item.id}.html`));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const { extra, culprits } = await overflow(page);
      if (extra > 0)
        problems.push(`${item.id} @${width}: overflows by ${extra}px (${culprits.join(", ")})`);
      if (width === 390) {
        // A window exactly as tall as the content: in a shorter one the browser leaves boxes
        // that scroll sideways (a code block, a wide table) blank below the fold.
        await page.setViewportSize({ width, height: 120 });
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: shot(item.id, 390), fullPage: true });
      }
    }
    // An element is photographed in a column, a section across a desktop window.
    await page.setViewportSize({ width: item.category === "elements" ? 640 : 1280, height: 120 });
    await page.screenshot({ path: shot(item.id, 1280), fullPage: true });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const missed = await unreachable(page);
      if (missed.length > 0)
        problems.push(`${item.id} @${width}: Tab never reaches ${missed.join(", ")}`);
    }

    await page.setViewportSize({ width: item.category === "elements" ? 640 : 1280, height: 120 });
    await page.goto(fileUrl(`items/dark/${item.id}.html`));
    await page.screenshot({ path: path.join(shots, `${item.id}-dark.png`), fullPage: true });
  }
  expect(problems).toEqual([]);
});

/**
 * The Add panel reserves a tile's height before its thumbnail is drawn, from a table of
 * how tall each item is at its preview width (`packages/library/src/preview-heights.json`).
 * This measures them again and fails when the table has fallen behind;
 * `UPDATE_PREVIEW_HEIGHTS=1` writes the table instead.
 */
test("the stored preview heights are the heights of the items", async ({ page }) => {
  test.skip(onlyGroups !== undefined, "needs every item");
  test.setTimeout(600_000);
  const file = path.join(root, "packages", "library", "src", "preview-heights.json");
  // An element is rendered with 24px of room around it, which is not part of the item.
  const ROOM = 24;
  const measured: Record<string, number> = {};
  // A thumbnail is laid out in the Studio's own window, so the rules of the wide
  // breakpoint apply to it however narrow its preview is: a wide window here too, and
  // the body as wide as the preview.
  await page.setViewportSize({ width: 1600, height: 600 });
  for (const item of manifest.items) {
    const room = item.category === "elements" ? ROOM * 2 : 0;
    await page.goto(fileUrl(`items/default/${item.id}.html`));
    const height = await page.evaluate((width) => {
      document.body.style.boxSizing = "content-box";
      document.body.style.width = `${width}px`;
      return document.body.getBoundingClientRect().height;
    }, item.previewWidth);
    measured[item.id] = Math.round(height - room);
  }
  if (process.env.UPDATE_PREVIEW_HEIGHTS) {
    writeFileSync(file, `${JSON.stringify(measured, null, 2)}\n`);
    return;
  }
  const stored = JSON.parse(readFileSync(file, "utf8")) as Record<string, number>;
  expect(Object.keys(stored).sort()).toEqual(Object.keys(measured).sort());
  // Fonts differ a little between machines; a tile that is off by more would look cut or padded.
  const off = Object.entries(measured)
    .filter(([id, height]) => Math.abs(height - stored[id]!) > Math.max(24, height * 0.12))
    .map(([id, height]) => `${id}: stored ${stored[id]}, is ${height}`);
  expect(off).toEqual([]);
});

test("no template page scrolls sideways, and each has one h1 and headings in order", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const problems: string[] = [];
  for (const template of manifest.templates)
    for (const [index, entry] of template.pages.entries()) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(fileUrl(entry.file));
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        const { extra, culprits } = await overflow(page);
        if (extra > 0)
          problems.push(
            `${template.id}${entry.path} @${width}: overflows by ${extra}px (${culprits.join(", ")})`,
          );
        if (width !== 768)
          await page.screenshot({
            path: path.join(shots, `template-${template.id}-${index}-${width}.png`),
            fullPage: true,
          });
      }
      const levels = await page.evaluate(() =>
        [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.localName[1])),
      );
      if (levels.filter((level) => level === 1).length !== 1)
        problems.push(`${template.id}${entry.path}: needs exactly one h1`);
      if (levels[0] !== 1)
        problems.push(`${template.id}${entry.path}: the first heading is not the h1`);
      levels.forEach((level, at) => {
        if (at > 0 && level - levels[at - 1]! > 1)
          problems.push(`${template.id}${entry.path}: h${levels[at - 1]} is followed by h${level}`);
      });
      const unnamed = await page.evaluate(
        () => [...document.querySelectorAll("img")].filter((img) => !img.alt.trim()).length,
      );
      if (unnamed > 0)
        problems.push(`${template.id}${entry.path}: ${unnamed} image(s) without alt text`);
    }
  expect(problems).toEqual([]);
});

test.describe("interactive items work on the published page without script", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  const open = (page: Page, id: string) => page.goto(fileUrl(`items/default/${id}.html`));

  test("no page carries a script", async ({ page }) => {
    for (const id of [
      "accordion",
      "tabs",
      "modal",
      "dropdown",
      "tooltip",
      "slider",
      "header-nav",
    ]) {
      await open(page, id);
      expect(await page.locator("script").count(), id).toBe(0);
    }
  });

  test("accordion opens and closes from the keyboard; the exclusive one keeps one open", async ({
    page,
  }) => {
    await open(page, "accordion");
    const second = page.locator("details").nth(1);
    await expect(second).not.toHaveAttribute("open", /.*/);
    await second.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(second).toHaveAttribute("open", /.*/);
    await expect(second.locator("p")).toBeVisible();
    // The first stays open: these are independent.
    await expect(page.locator("details").first()).toHaveAttribute("open", /.*/);

    await open(page, "accordion-single");
    await page.locator("details").nth(1).locator("summary").click();
    await expect(page.locator("details[open]")).toHaveCount(1);
    await expect(page.locator("details").nth(1)).toHaveAttribute("open", /.*/);
  });

  test("tabs switch panels with the arrow keys", async ({ page }) => {
    await open(page, "tabs");
    const panels = page.locator('[role="radiogroup"] > div > div');
    await expect(panels.nth(0)).toBeVisible();
    await expect(panels.nth(1)).toBeHidden();
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowRight");
    await expect(panels.nth(1)).toBeVisible();
    await expect(panels.nth(0)).toBeHidden();
    await page.getByText("Pricing", { exact: true }).click();
    await expect(panels.nth(2)).toBeVisible();
    await expect(panels.nth(1)).toBeHidden();
  });

  test("modal opens as a real dialog, traps focus and closes on Escape and on its button", async ({
    page,
  }) => {
    await open(page, "modal");
    const dialog = page.locator("dialog");
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Open dialog" }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(true);
    await expect(page.getByRole("dialog", { name: "Stay in the loop" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Open dialog" }).click();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  test("dropdown opens under its button and closes on Escape and on a click outside", async ({
    page,
  }) => {
    await open(page, "dropdown");
    const menu = page.locator("[popover]");
    const trigger = page.getByRole("button", { name: "Options" });
    await expect(menu).toBeHidden();
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    const button = (await trigger.boundingBox())!;
    const box = (await menu.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(button.y + button.height);
    expect(Math.abs(box.x - button.x)).toBeLessThan(2);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(900, 700);
    await expect(menu).toBeHidden();
  });

  test("tooltip shows on hover and on keyboard focus, and is tied to its control", async ({
    page,
  }) => {
    await open(page, "tooltip");
    const tip = page.getByRole("tooltip");
    const control = page.getByRole("button", { name: "Hover or focus me" });
    await expect(tip).toHaveCSS("opacity", "0");
    await page.keyboard.press("Tab");
    await expect(tip).toHaveCSS("opacity", "1");
    expect(await control.getAttribute("aria-describedby")).toBe(await tip.getAttribute("id"));
    await page.keyboard.press("Tab");
    await page.mouse.move(5, 5);
    await expect(tip).toHaveCSS("opacity", "0");
    await control.hover();
    await expect(tip).toHaveCSS("opacity", "1");
  });

  test("slider scrolls with the arrow keys and snaps to a slide", async ({ page }) => {
    await open(page, "slider");
    const region = page.getByRole("region", { name: "Highlights" });
    await region.focus();
    expect(await region.evaluate((element) => element.scrollLeft)).toBe(0);
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);
    // At rest the scroller sits exactly on a slide.
    await page.waitForTimeout(600);
    const offsets = await region.evaluate((element) => ({
      left: element.scrollLeft,
      slides: [...element.children].map(
        (slide) => (slide as HTMLElement).offsetLeft - (element as HTMLElement).offsetLeft,
      ),
      end: element.scrollWidth - element.clientWidth,
    }));
    const snapped = [...offsets.slides, offsets.end].some((at) => Math.abs(at - offsets.left) < 2);
    expect(snapped, JSON.stringify(offsets)).toBe(true);
  });

  test("header menu folds on a phone and opens from the keyboard", async ({ page }) => {
    await open(page, "header-nav");
    const nav = page.getByRole("navigation", { name: "Main" });
    const toggle = page.getByRole("checkbox", { name: "Menu" });
    await expect(nav).toBeVisible();
    await expect(toggle).toBeHidden();
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(nav).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(nav).toBeVisible();
    await expect(page.getByRole("link", { name: "Pricing" })).toBeVisible();
    expect((await overflow(page)).extra).toBeLessThanOrEqual(0);
    await page.keyboard.press("Space");
    await expect(nav).toBeHidden();
  });

  test("switch toggles from the keyboard and says what it is", async ({ page }) => {
    await open(page, "switch");
    const control = page.getByRole("switch", { name: "Email notifications" });
    await expect(control).not.toBeChecked();
    await control.focus();
    await page.keyboard.press("Space");
    await expect(control).toBeChecked();
  });
});

/** A page of screenshots side by side, so a whole category can be looked over at once. */
async function contactSheet(
  page: Page,
  name: string,
  files: string[],
  tile: number,
  columns: number,
) {
  const cells = files
    .map(
      (file) =>
        `<figure><img src="${pathToFileURL(path.join(shots, file)).href}"><figcaption>${file}</figcaption></figure>`,
    )
    .join("");
  const html =
    `<!doctype html><style>body{margin:0;padding:12px;background:#777;font:11px monospace}` +
    `.g{display:grid;grid-template-columns:repeat(${columns},${tile}px);gap:12px;align-items:start}` +
    `figure{margin:0;background:#fff}img{display:block;width:100%}figcaption{padding:3px 6px;background:#222;color:#fff}</style>` +
    `<div class="g">${cells}</div>`;
  const file = path.join(sheets, `${name}.html`);
  writeFileSync(file, html, "utf8");
  await page.setViewportSize({ width: columns * (tile + 12) + 12, height: 800 });
  await page.goto(pathToFileURL(file).href);
  await page.screenshot({ path: path.join(sheets, `${name}.png`), fullPage: true });
}

test("contact sheets of every category and template", async ({ page }) => {
  test.setTimeout(600_000);
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const groups = new Map<string, string[]>();
  for (const item of manifest.items) {
    const key = `${item.category}-${slug(item.group)}`;
    groups.set(key, [...(groups.get(key) ?? []), item.id]);
  }
  for (const [key, ids] of groups) {
    const section = key.startsWith("sections");
    // Sheets are cut into pieces a person (or a reviewer with a size limit) can read.
    const per = section ? 6 : 24;
    for (let at = 0; at * per < ids.length; at++) {
      const part = ids.slice(at * per, (at + 1) * per);
      await contactSheet(
        page,
        `${key}-1280-${at + 1}`,
        part.map((id) => `${id}-1280.png`),
        section ? 640 : 320,
        section ? 2 : 4,
      );
      await contactSheet(
        page,
        `${key}-390-${at + 1}`,
        part.map((id) => `${id}-390.png`),
        section ? 260 : 195,
        section ? 6 : 8,
      );
      await contactSheet(
        page,
        `${key}-dark-${at + 1}`,
        part.map((id) => `${id}-dark.png`),
        section ? 640 : 320,
        section ? 2 : 4,
      );
    }
  }
  for (const template of manifest.templates) {
    await contactSheet(
      page,
      `template-${template.id}-1280`,
      template.pages.map((_, i) => `template-${template.id}-${i}-1280.png`),
      640,
      Math.min(3, template.pages.length),
    );
    await contactSheet(
      page,
      `template-${template.id}-390`,
      template.pages.map((_, i) => `template-${template.id}-${i}-390.png`),
      300,
      Math.min(4, template.pages.length),
    );
  }
});
