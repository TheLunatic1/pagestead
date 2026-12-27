import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "./build/index.ts";
import { isAnimated, SiteImages } from "./images.ts";
import { cleanup, startEngine, tempDir } from "./testing.ts";

afterAll(cleanup);

/** A picture with some detail in it, made without a file: a BMP, encoded as asked. */
function picture(width: number, height: number): Bun.Image {
  const row = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(54 + row * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      bytes.set([(x * 7) & 255, (y * 5) & 255, ((x ^ y) * 3) & 255], 54 + y * row + x * 3);
  return new Bun.Image(bytes);
}

async function site() {
  const dir = await tempDir("images");
  const uploads = join(dir, "public", "uploads");
  await mkdir(uploads, { recursive: true });
  await writeFile(join(uploads, "sea.jpg"), await picture(1200, 800).jpeg().bytes());
  await writeFile(join(uploads, "icon.png"), await picture(64, 64).png().bytes());
  await writeFile(join(uploads, "broken.jpg"), "not a photo");
  const engine = await startEngine(dir);
  const { rootNodeId } = await engine.command<{ rootNodeId: string }>("page.create", {
    path: "/photos",
    title: "Photos",
  });
  for (const src of ["/uploads/sea.jpg", "/uploads/icon.png", "/uploads/broken.jpg"])
    await engine.command("node.insert", {
      parentId: rootNodeId,
      node: { tag: "img", props: { src, alt: "" } },
    });
  return Object.assign(engine, { dir, uploads });
}

test("a published page offers a large photo in the sizes there are, and a small one as it is", async () => {
  const { url, dir } = await site();
  const html = await (await fetch(`${url}/photos`)).text();
  for (const copy of ["480/sea.jpg.webp 0.4x", "960/sea.jpg.webp 0.8x", "1200/sea.jpg.webp 1x"])
    expect(html).toContain(`srcSet="/_img/${copy}"`);
  expect(html).not.toMatch(/_img\/\d+\/(icon|broken)/);
  const copy = await fetch(`${url}/_img/480/sea.jpg.webp`);
  expect(copy.headers.get("content-type")).toBe("image/webp");
  const bytes = new Uint8Array(await copy.arrayBuffer());
  expect(await new Bun.Image(bytes).metadata()).toEqual({
    width: 480,
    height: 320,
    format: "webp",
  });
  expect(await readdir(join(dir, ".cms", "img"))).toHaveLength(1);
});

test("only what a page can name is made", async () => {
  const { url } = await site();
  for (const path of [
    "/_img/481/sea.jpg.webp",
    "/_img/1440/sea.jpg.webp",
    "/_img/480/icon.png.webp",
    "/_img/480/broken.jpg.webp",
    "/_img/480/none.jpg.webp",
    "/_img/480/..%2f..%2fcms.config.json.webp",
  ])
    expect((await fetch(`${url}${path}`)).status, path).toBe(404);
});

test("a static build carries the copies its pages name, and the full image", async () => {
  const { site: open, dir, uploads } = await site();
  await writeFile(join(uploads, "unused.jpg"), await picture(1000, 500).jpeg().bytes());
  const outDir = join(dir, "..", "out");
  const { files } = await build({ dir, doc: open.doc }, { target: "static", outDir });
  expect(files.filter((path) => path.startsWith("_img/"))).toEqual([
    "_img/1200/sea.jpg.webp",
    "_img/480/sea.jpg.webp",
    "_img/960/sea.jpg.webp",
  ]);
  expect(files).toContain("uploads/sea.jpg");
  // Without it GitHub Pages leaves out folders that start with an underscore.
  expect(files).toContain(".nojekyll");
});

test("a photo replaced by hand is noticed, and a folder that was not opened stays clean", async () => {
  const dir = await tempDir("images-plain");
  await mkdir(join(dir, "public", "uploads"), { recursive: true });
  const file = join(dir, "public", "uploads", "a.jpg");
  await writeFile(file, await picture(600, 300).jpeg().bytes());
  const images = new SiteImages(dir);
  const first = await images.current();
  expect(first.get("/uploads/a.jpg")).toEqual({ width: 600, height: 300 });
  expect(await images.copy("/_img/480/a.jpg.webp")).toBeDefined();
  expect(existsSync(join(dir, ".cms"))).toBe(false);
  await Bun.sleep(2100);
  expect(await images.current()).toBe(first);
  await writeFile(file, await picture(700, 300).jpeg().bytes());
  await Bun.sleep(2100);
  expect((await images.current()).get("/uploads/a.jpg")).toEqual({ width: 700, height: 300 });
});

test("animations are told from stills", () => {
  const webp = (flags: number) =>
    new Uint8Array([...Buffer.from("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0", "latin1"), flags, 0, 0, 0]);
  expect(isAnimated(webp(0x02))).toBe(true);
  expect(isAnimated(webp(0x10))).toBe(false);
  const png = (...chunks: string[]) =>
    new Uint8Array(Buffer.from(`\x89PNG\r\n\x1a\n${chunks.join("....")}`, "latin1"));
  expect(isAnimated(png("IHDR", "acTL", "IDAT"))).toBe(true);
  expect(isAnimated(png("IHDR", "IDAT", "acTL"))).toBe(false);
});
