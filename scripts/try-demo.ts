/**
 * Builds the Studio's in-page demo as plain files, for `/try/` on the product's website
 * (or any static host): `bun scripts/try-demo.ts <folder>`. The demo has no Engine; what
 * somebody makes in it stays in their browser.
 *
 * The canvas runs in a frame with an opaque origin, which may load scripts only from hosts
 * that send a CORS header. Not every host does, so its script is put into its page.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "website/public/try"));
const base = "/try/";

async function vite(app: string, env: Record<string, string>, to: string) {
  const built = Bun.spawn(
    [
      "bun",
      "x",
      "vite",
      "build",
      "--base",
      base,
      "--outDir",
      to,
      "--emptyOutDir",
      "--logLevel",
      "warn",
    ],
    {
      cwd: path.join(root, "apps", app),
      env: { ...process.env, ...env },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  if ((await built.exited) !== 0) throw new Error(`building ${app} failed`);
}

const canvas = path.join(root, "node_modules/.cache/try-canvas");
await rm(out, { recursive: true, force: true });
await Promise.all([
  vite("editor", { VITE_CANVAS_URL: `${base}canvas.html` }, out),
  vite("canvas", {}, canvas),
]);

let page = await readFile(path.join(canvas, "index.html"), "utf8");
for (const name of await readdir(path.join(canvas, "assets"))) {
  if (!name.endsWith(".js")) {
    await mkdir(path.join(out, "assets"), { recursive: true });
    await copyFile(path.join(canvas, "assets", name), path.join(out, "assets", name));
    continue;
  }
  const code = (await readFile(path.join(canvas, "assets", name), "utf8"))
    // The two texts that would end or change the reading of an inline script.
    .replaceAll("</script", "<\\/script")
    .replaceAll("<!--", "<\\!--");
  const tag = new RegExp(`<script[^>]*src="[^"]*${name}"[^>]*></script>`);
  if (!tag.test(page)) throw new Error(`the canvas page does not load ${name}`);
  page = page.replace(tag, () => `<script type="module">${code}</script>`);
}
await writeFile(path.join(out, "canvas.html"), page);
console.log(`${out}: open it at ${base}index.html`);
