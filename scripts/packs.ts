/**
 * Puts the packs of `packs/` where the website offers them: `website/public/market/<id>.zip`.
 * Run it after a pack changes: `bun scripts/packs.ts`.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readFolder, writeZip } from "../apps/engine/src/archive.ts";
import { readPack } from "../apps/engine/src/packs.ts";

const root = join(import.meta.dirname, "..");
const out = join(root, "website", "public", "market");
await mkdir(out, { recursive: true });
for (const id of await readdir(join(root, "packs"))) {
  const files = await readFolder(join(root, "packs", id), () => true);
  const { manifest } = readPack(files);
  if (manifest.id !== id) throw new Error(`packs/${id}: its id is ${manifest.id}`);
  await writeFile(join(out, `${id}.zip`), writeZip(files));
  console.log(`${id} ${manifest.version}`);
}
