import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { frameOf, paste } from "./canvas-helpers.ts";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, nodeCount, openStudio, settled, usePlacement } from "./helpers.ts";

/**
 * Images from the desktop: dropped on the page, or picked for an image element. The
 * Studio build on a real Engine, so the file really crosses the sandbox, is checked and
 * stored by the Engine, and is served back to the canvas that shows it.
 * Needs `vite build` of apps/editor and apps/canvas (skipped when they are missing).
 */
let site: EngineSite | undefined;

test.afterEach(() => {
  site?.stop();
  site = undefined;
});

interface Dropped {
  name: string;
  type: string;
  base64: string;
}

const file = (name: string, type: string, content: string | Buffer): Dropped => ({
  name,
  type,
  base64: Buffer.from(content).toString("base64"),
});

// Real files, 4 by 4 pixels of one red, written by an image library.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAE0lEQVR4nGM8oaHBAANMcBZeDgA4VAEgH8AvGgAAAABJRU5ErkJggg==",
  "base64",
);
const WEBP = Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvA8AAAAdQlCIXpf+BiOh/AAA=", "base64");
const GIF = Buffer.from(
  "R0lGODdhBAAEAIEAAMgoKAAAAAAAAAAAACwAAAAABAAEAAAICQABCBxIsCCAgAA7",
  "base64",
);
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8" height="8" onload="window.pwned = 1">
  <script>window.pwned = 1</script>
  <rect width="8" height="8" fill="#2563eb" onclick="window.pwned = 1"/>
</svg>`;

/**
 * Drag files over an element of the page and drop them `at` a point inside it (fractions
 * of its box), as the browser does for a drag from the desktop: dragenter, dragover, drop,
 * all inside the frame, with the files only readable at the drop.
 */
async function dropFiles(
  page: Page,
  selector: string,
  files: Dropped[],
  at: { x: number; y: number } = { x: 0.5, y: 0.5 },
  options: { release?: boolean } = {},
): Promise<void> {
  const frame = frameOf(page);
  const fire = (types: string[], last: boolean) =>
    frame.evaluate(
      ({ selector, files, at, types, last }) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`nothing matches ${selector}`);
        const box = element.getBoundingClientRect();
        const data = new DataTransfer();
        for (const item of files) {
          const bytes = Uint8Array.from(atob(item.base64), (char) => char.charCodeAt(0));
          data.items.add(new File([bytes], item.name, { type: item.type }));
        }
        for (const type of types) {
          const event = new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: box.left + box.width * at.x,
            clientY: box.top + box.height * at.y,
            dataTransfer: data,
          });
          const cancelled = !element.dispatchEvent(event);
          // What the browser needs before it lets a drop happen at all.
          if (type === "dragover" && !cancelled) throw new Error("the page refused the drag");
          if (last && type === "drop" && !cancelled)
            throw new Error("the drop was left to the browser, which would open the file");
        }
      },
      { selector, files, at, types, last },
    );
  await fire(["dragenter", "dragover"], false);
  // A frame, so the canvas has drawn where the drop would go.
  await page.waitForTimeout(150);
  await fire(["dragover"], false);
  if (options.release === false) return;
  await fire(["drop"], true);
}

const tagsIn = (parent: Locator): Promise<string[]> =>
  parent.evaluate((el) => [...el.children].map((child) => child.localName));

async function openSite(
  page: Page,
  placement: "free" | "layout" = "layout",
): Promise<{ errors: string[]; uploads: string }> {
  await usePlacement(page, placement);
  site = await startEngine();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
  await expect(canvas(page).locator("main > h1")).toBeVisible();
  return { errors, uploads: path.join(site.dir, "public", "uploads") };
}

const loaded = (image: Locator): Promise<number> =>
  image.evaluate((el) =>
    (el as HTMLImageElement).complete ? (el as HTMLImageElement).naturalWidth : 0,
  );

test("an image dropped from the desktop is uploaded and inserted where the line showed", async ({
  page,
}) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const { errors, uploads } = await openSite(page);
  const main = canvas(page).locator("main");
  expect(await tagsIn(main)).toEqual(["h1", "p"]);
  const before = await nodeCount(page);

  // While the file hangs over the page, the page shows where it would go.
  await dropFiles(
    page,
    "main > h1",
    [file("Team Photo.PNG", "image/png", PNG)],
    { x: 0.5, y: 0.9 },
    {
      release: false,
    },
  );
  await expect(canvas(page).locator("cms-overlay .line").first()).toBeVisible();
  await dropFiles(page, "main > h1", [file("Team Photo.PNG", "image/png", PNG)], {
    x: 0.5,
    y: 0.9,
  });

  const image = main.locator("img");
  await expect(image).toHaveCount(1);
  await settled(page);
  // Between the heading and the paragraph: under the heading's lower edge.
  expect(await tagsIn(main)).toEqual(["h1", "img", "p"]);
  await expect(image).toHaveAttribute("src", "/uploads/team-photo.png");
  // Empty alt text, present: decorative until the person describes it.
  expect(await image.getAttribute("alt")).toBe("");
  // The Engine stored the very bytes, and serves them to the page that now shows them.
  expect(readFileSync(path.join(uploads, "team-photo.png")).equals(PNG)).toBe(true);
  await expect.poll(() => loaded(image)).toBe(4);
  expect(await nodeCount(page)).toBe(before + 1);
  // It is the selection, ready to be described or moved.
  await expect(page.getByTestId("tb-image")).toBeVisible();

  // One undo step for the whole thing; the file stays, as an upload is not a document change.
  await page.getByTestId("undo").click();
  await expect(image).toHaveCount(0);
  expect(await tagsIn(main)).toEqual(["h1", "p"]);
  await page.getByTestId("redo").click();
  await expect(image).toHaveCount(1);
  expect(await tagsIn(main)).toEqual(["h1", "img", "p"]);

  // The page file has it as an ordinary image.
  await expect
    .poll(() => readFileSync(path.join(site!.dir, "pages", "index.page.html"), "utf8"))
    .toMatch(/<img (?=[^>]*\balt="")[^>]*\bsrc="\/uploads\/team-photo\.png"/);
  expect(errors).toEqual([]);
});

test("placing freely, a dropped image lands under the pointer and nothing else moves", async ({
  page,
}) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const { errors } = await openSite(page, "free");
  const main = canvas(page).locator("main");
  const texts = () =>
    main.locator("h1, p").evaluateAll((all) =>
      all.map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      }),
    );
  const before = await texts();
  const point = await main.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width * 0.8, y: r.y + r.height * 0.4 };
  });

  await dropFiles(page, "main", [file("dot.png", "image/png", PNG)], { x: 0.8, y: 0.4 });
  const image = main.locator("img");
  await expect(image).toHaveCount(1);
  await settled(page);
  await expect.poll(() => loaded(image)).toBe(4);
  const landed = await image.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  expect(landed.left).toBeLessThan(point.x + 12);
  expect(landed.right).toBeGreaterThan(point.x - 12);
  expect(landed.top).toBeLessThan(point.y + 12);
  expect(landed.bottom).toBeGreaterThan(point.y - 12);
  for (const [i, rect] of (await texts()).entries())
    for (const [j, value] of rect.entries())
      expect(Math.abs(value - before[i]![j]!)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("several files in one drop are one undo step; an SVG arrives sanitized", async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const { errors, uploads } = await openSite(page);
  const main = canvas(page).locator("main");

  await dropFiles(
    page,
    "main > p",
    [
      file("one.webp", "image/webp", WEBP),
      file("logo.svg", "image/svg+xml", SVG),
      file("notes.txt", "text/plain", "not an image"),
      file("two.gif", "image/gif", GIF),
    ],
    { x: 0.5, y: 0.9 },
  );
  await expect(main.locator("img")).toHaveCount(3);
  await settled(page);
  expect(await tagsIn(main)).toEqual(["h1", "p", "img", "img", "img"]);
  expect(
    await main.locator("img").evaluateAll((all) => all.map((el) => el.getAttribute("src"))),
  ).toEqual(["/uploads/one.webp", "/uploads/logo.svg", "/uploads/two.gif"]);
  // The text file was left out, and the person is told.
  await expect(page.getByTestId("toast").filter({ hasText: "1 dropped file" })).toBeVisible();
  expect(readdirSync(uploads).sort()).toEqual(["logo.svg", "one.webp", "two.gif"]);

  // The SVG on disk has its drawing and nothing that runs; the canvas shows it.
  const stored = readFileSync(path.join(uploads, "logo.svg"), "utf8");
  expect(stored).toContain('<rect width="8" height="8" fill="#2563eb"></rect>');
  expect(stored).not.toMatch(/script|onload|onclick|pwned/);
  await expect.poll(() => loaded(main.locator('img[src="/uploads/logo.svg"]'))).toBe(8);
  // Opened on its own, at the site's origin, it still runs nothing.
  const direct = await page.context().newPage();
  await direct.goto(new URL("/uploads/logo.svg", site!.url).href);
  expect(await direct.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
  await direct.close();

  await page.getByTestId("undo").click();
  await expect(main.locator("img")).toHaveCount(0);
  expect(await tagsIn(main)).toEqual(["h1", "p"]);
  expect(errors).toEqual([]);
});

test("a file that only claims to be an image is refused and nothing is inserted", async ({
  page,
}) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const { errors, uploads } = await openSite(page);
  const main = canvas(page).locator("main");
  const before = await nodeCount(page);

  // A program renamed to .png, with the type a browser would give that name.
  const program = readFileSync(process.execPath).subarray(0, 64 * 1024);
  await dropFiles(page, "main > h1", [file("holiday.png", "image/png", program)]);
  await expect(
    page.getByTestId("toast").filter({ hasText: "Could not add the image" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("toast").filter({ hasText: "not an image the site can use" }),
  ).toBeVisible();
  await settled(page);
  expect(await nodeCount(page)).toBe(before);
  await expect(main.locator("img")).toHaveCount(0);
  expect(existsSync(uploads) ? readdirSync(uploads) : []).toEqual([]);

  // Nothing but files that are plainly not images: nothing is even sent.
  await dropFiles(page, "main > h1", [file("notes.txt", "text/plain", "words")]);
  await expect(
    page.getByTestId("toast").filter({ hasText: "Nothing dropped is an image" }),
  ).toBeVisible();
  expect(await nodeCount(page)).toBe(before);
  expect(errors).toEqual([]);
});

test("the toolbar's replace image takes a file, as one undo step", async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const { errors, uploads } = await openSite(page);
  const main = canvas(page).locator("main");
  await dropFiles(page, "main > h1", [file("first.png", "image/png", PNG)], { x: 0.5, y: 0.9 });
  const image = main.locator("img");
  await expect(image).toHaveAttribute("src", "/uploads/first.png");
  await settled(page);

  await page.getByTestId("tb-image").click();
  await expect(page.getByTestId("tb-upload")).toBeVisible();
  await page.getByTestId("tb-alt").fill("A red square");
  await page.getByTestId("tb-alt").press("Enter");
  await page.getByTestId("tb-file").setInputFiles({
    name: "Second Picture.gif",
    mimeType: "image/gif",
    buffer: GIF,
  });
  await expect(image).toHaveAttribute("src", "/uploads/second-picture.gif");
  await settled(page);
  // Only the source changed.
  await expect(image).toHaveAttribute("alt", "A red square");
  await expect(main.locator("img")).toHaveCount(1);
  expect(readFileSync(path.join(uploads, "second-picture.gif")).equals(GIF)).toBe(true);
  await expect.poll(() => loaded(image)).toBe(4);

  await page.keyboard.press("Escape");
  await page.getByTestId("undo").click();
  await expect(image).toHaveAttribute("src", "/uploads/first.png");
  await expect(image).toHaveAttribute("alt", "A red square");

  // A file that is not an image changes nothing and says why.
  await page.getByTestId("tb-image").click();
  await page.getByTestId("tb-file").setInputFiles({
    name: "page.png",
    mimeType: "image/png",
    buffer: Buffer.from("<html><script>alert(1)</script></html>"),
  });
  await expect(
    page.getByTestId("toast").filter({ hasText: "Could not add the image" }),
  ).toBeVisible();
  await expect(image).toHaveAttribute("src", "/uploads/first.png");
  expect(errors).toEqual([]);
});

test("the demo has no Engine: a dropped image is not embedded, and the Studio says why", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  const before = await nodeCount(page);
  const images = await canvas(page).locator("img").count();

  await dropFiles(page, "body [data-n]", [file("photo.png", "image/png", PNG)]);
  await expect(
    page.getByTestId("toast").filter({ hasText: "Adding images needs the Engine" }),
  ).toBeVisible();
  await settled(page);
  expect(await nodeCount(page)).toBe(before);
  await expect(canvas(page).locator("img")).toHaveCount(images);
  // No picture hidden in the document as a data: URL either.
  await expect(canvas(page).locator('img[src^="data:image/png"]')).toHaveCount(0);

  // The toolbar offers no file to pick, and says the same.
  await paste(page, '<img src="https://example.com/a.png" alt="A">');
  await expect(page.getByTestId("tb-image")).toBeVisible();
  await page.getByTestId("tb-image").click();
  await expect(page.getByTestId("tb-upload-no-engine")).toContainText("needs the Engine");
  await expect(page.getByTestId("tb-upload")).toHaveCount(0);
});
