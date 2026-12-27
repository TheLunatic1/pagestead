// Builds the start window's page into dist/: the script is bundled, the rest is copied.
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const src = join(root, "src");
const dist = join(root, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

const result = await Bun.build({
  entrypoints: [join(src, "main.ts")],
  outdir: dist,
  target: "browser",
  format: "esm",
  minify: true,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
await cp(join(src, "index.html"), join(dist, "index.html"));
await cp(join(src, "style.css"), join(dist, "style.css"));
console.log(`  launcher page -> ${dist}`);
