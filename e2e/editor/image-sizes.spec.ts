import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type EngineSite, startEngine } from "./engine-site.ts";

/**
 * The published page loads a copy of a photo that fits the screen, and looks exactly as it
 * does with the photo itself, which is what the canvas shows.
 */

let site: EngineSite | undefined;
test.afterEach(() => {
  site?.stop();
  site = undefined;
});

// The ways an image gets its size: from CSS, from itself, and from what is around it.
const LAYOUTS = [
  "width:100%;height:auto",
  "width:100%;aspect-ratio:3/2;object-fit:cover",
  "max-width:100%",
  "",
  "height:200px",
  "max-width:100%;max-height:300px;padding:10px;box-sizing:border-box",
  "width:300px",
  "width:50%;border:4px solid;box-sizing:border-box",
  "display:block;height:120px;width:120px;object-fit:cover;border-radius:50%",
];

const image = (id: string, style: string, lazy: boolean) =>
  `<img data-n="${id}" src="/uploads/photo.png" alt=""${lazy ? ' loading="lazy"' : ""} style="${style}">`;

function markup(): string {
  let id = 0;
  const next = () => `n${id++}`;
  const text = "Some words that need a line or two beside the picture they belong to.";
  const parts: string[] = [];
  for (const lazy of [false, true])
    for (const style of LAYOUTS) {
      parts.push(`<div data-n="${next()}">${image(next(), style, lazy)}</div>`);
      // Columns that share the width by what is in them.
      parts.push(
        `<div data-n="${next()}" style="display:flex;gap:20px"><div data-n="${next()}">${image(next(), style, lazy)}</div><p data-n="${next()}">${text}</p></div>`,
        `<div data-n="${next()}" style="display:flex;gap:20px">${image(next(), style, lazy)}<p data-n="${next()}">${text}</p></div>`,
        `<div data-n="${next()}" style="display:grid;grid-template-columns:auto 1fr">${image(next(), style, lazy)}<p data-n="${next()}">${text}</p></div>`,
      );
    }
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Photos</title>\n</head>\n<body data-n="root">\n${parts.join("\n")}\n</body>\n</html>\n`;
}

/** A photo of this size, drawn by the browser. */
async function photo(page: Page, width: number, height: number): Promise<Buffer> {
  const data = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w!;
      canvas.height = h!;
      const draw = canvas.getContext("2d")!;
      const paint = draw.createLinearGradient(0, 0, w!, h!);
      paint.addColorStop(0, "#f97316");
      paint.addColorStop(1, "#1d4ed8");
      draw.fillStyle = paint;
      draw.fillRect(0, 0, w!, h!);
      return canvas.toDataURL("image/png").split(",")[1]!;
    },
    [width, height],
  );
  return Buffer.from(data, "base64");
}

const boxes = (page: Page) =>
  page.evaluate(async () => {
    for (const img of document.images) img.loading = "eager";
    // Not decode(): it fails when the browser picks another copy meanwhile.
    const loading = () => [...document.images].some((img) => !img.complete);
    const later = () => new Promise((done) => setTimeout(done, 100));
    do await later();
    while (loading());
    // Its size and place within what it is in, so that one difference is not reported by all
    // that comes after it.
    return [...document.body.querySelectorAll("div, p, img")].map((el) => {
      const parent = el.parentElement!.closest("div, body") as HTMLElement;
      const box = el.getBoundingClientRect();
      const around = parent.getBoundingClientRect();
      const numbers = [box.x, box.width, box.height, box.y - around.y];
      const place = parent === document.body ? numbers.slice(0, 3) : numbers;
      const { style } = el as HTMLElement;
      return `${parent.style.cssText} > ${el.tagName} ${style.cssText}: ${place.map((n) => Math.round(n * 10) / 10).join(" ")}`;
    });
  });

for (const [width, height] of [
  [2400, 1600],
  [700, 1000],
] as const)
  test(`a ${width} × ${height} photo takes the same place in every layout, on every screen`, async ({
    page,
  }) => {
    test.setTimeout(40_000);
    site = await startEngine();
    const { origin } = new URL(site.url);
    const uploads = path.join(site.dir, "public", "uploads");
    mkdirSync(uploads, { recursive: true });
    writeFileSync(path.join(uploads, "photo.png"), await photo(page, width, height));
    writeFileSync(path.join(site.dir, "pages", "photos.page.html"), markup());
    await expect
      .poll(
        async () => (await (await page.request.get(`${origin}/photos`)).text()).includes("/_img/"),
        {
          timeout: 15_000,
        },
      )
      .toBe(true);
    for (const screen of [1280, 390]) {
      await page.setViewportSize({ width: screen, height: 900 });
      await page.goto(`${origin}/photos`);
      const loaded = await boxes(page);
      const shown = await page.evaluate(
        () => [...document.images].filter((img) => img.currentSrc.includes("/_img/")).length,
      );
      expect(shown).toBe(LAYOUTS.length * 8);
      await page.evaluate(() => {
        for (const source of document.querySelectorAll("picture > source")) source.remove();
      });
      expect(loaded).toEqual(await boxes(page));
    }
  });

test("a phone loads a small copy", async ({ page }) => {
  site = await startEngine();
  const { origin } = new URL(site.url);
  const uploads = path.join(site.dir, "public", "uploads");
  mkdirSync(uploads, { recursive: true });
  writeFileSync(path.join(uploads, "photo.png"), await photo(page, 2400, 1600));
  writeFileSync(path.join(site.dir, "pages", "photos.page.html"), markup());
  await page.setViewportSize({ width: 390, height: 800 });
  await expect
    .poll(
      async () => (await (await page.request.get(`${origin}/photos`)).text()).includes("/_img/"),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
  await page.goto(`${origin}/photos`);
  await expect
    .poll(() =>
      page
        .locator("img")
        .first()
        .evaluate((img: HTMLImageElement) => img.currentSrc),
    )
    .toBe(`${origin}/_img/480/photo.png.webp`);
  await page
    .locator("img")
    .first()
    .evaluate((img: HTMLImageElement) => img.decode());
});
