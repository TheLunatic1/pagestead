import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serializeSite } from "@pagestead/source";
import { buildTemplate, pictureFile, picturesOf, TEMPLATES } from "../src/index.ts";

/**
 * Writes every built-in template as a site repo under `templates/<id>/`:
 * `bun packages/library/scripts/templates.ts`. The folders are made from the same
 * definitions the Studio's "New site" uses, and a test fails when they fall behind.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** What a template's folder holds: site-relative POSIX path -> text. */
export function templateFiles(id: string): Record<string, string> {
  const template = TEMPLATES.find((entry) => entry.id === id);
  if (!template) throw new Error(`there is no template named "${id}"`);
  return serializeSite(buildTemplate(template).doc);
}

export function templateDir(id: string): string {
  return path.join(root, "templates", id);
}

if (import.meta.main) {
  for (const template of TEMPLATES) {
    const dir = templateDir(template.id);
    // Only what the site format owns is replaced; a working database beside it stays.
    for (const owned of ["pages", "styles", "components", "public", "cms.config.json"])
      rmSync(path.join(dir, owned), { recursive: true, force: true });
    const files = templateFiles(template.id);
    for (const [file, text] of Object.entries(files)) {
      const target = path.join(dir, ...file.split("/"));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    for (const name of picturesOf(template)) {
      const uploads = path.join(dir, "public", "uploads");
      mkdirSync(uploads, { recursive: true });
      const file = pictureFile(name);
      copyFileSync(path.join(root, "apps/editor/public/pictures", file), path.join(uploads, file));
    }
    // What the Engine puts in a site folder it opens, so a copied template is a repo
    // that never commits its working database and keeps line ends the same everywhere.
    writeFileSync(path.join(dir, ".gitignore"), ".cms/\n");
    writeFileSync(path.join(dir, ".gitattributes"), "* text=auto eol=lf\n");
    console.log(`${template.id}: ${Object.keys(files).length} files`);
  }
}
