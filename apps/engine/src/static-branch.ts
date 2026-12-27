import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { staticBranch } from "@pagestead/doc";
import { build, MARKER } from "./build/index.ts";
import { loadSite, type Site } from "./site.ts";

/**
 * The finished site, on a branch of its own in the site's repo. A static host (Vercel,
 * Netlify, Render, GitHub Pages, Cloudflare Pages) that serves that branch has nothing to
 * build and nothing to install, and shows every version as soon as it is published.
 */

export interface StaticPublished {
  branch: string;
  /** Null when the branch held exactly this already. */
  commit: string | null;
  warnings: string[];
}

/** Which version is on the branch, in the site's working database. */
const DONE = "static.done";
const running = new WeakMap<Site, Promise<StaticPublished | undefined>>();

/** Build the last saved version and push it. Nothing when the site does not ask for it. */
export async function publishStatic(site: Site): Promise<StaticPublished | undefined> {
  // One after the other: a second one finds the work done, or a newer version to do.
  const before = running.get(site);
  const next = (async () => {
    await before?.catch(() => undefined);
    return publishOnce(site);
  })();
  running.set(site, next);
  return next;
}

async function publishOnce(site: Site): Promise<StaticPublished | undefined> {
  if (staticBranch(site.doc) === undefined) return undefined;
  const [version] = await site.repo.log({ limit: 1 });
  if (!version) return undefined;

  const home = await mkdtemp(join(tmpdir(), "cms-static-"));
  const source = join(home, "site");
  const modules = join(source, "node_modules");
  let linked = false;
  try {
    // From the saved version, not from what is open: work in progress is nobody's business.
    await site.repo.exportTo(version.hash, source);
    const loaded = await loadSite(source);
    if (!loaded.doc) throw new Error("the saved version cannot be read as a site");
    const branch = staticBranch(loaded.doc);
    if (branch === undefined) return undefined;
    const done = `${branch} ${version.hash}`;
    if ((await site.store.getMeta(DONE)) === done) return { branch, commit: null, warnings: [] };

    // Packages that components use are installed beside the site and are not in the repo.
    if (existsSync(join(site.dir, "node_modules")) && !existsSync(modules)) {
      await symlink(join(site.dir, "node_modules"), modules, "junction");
      linked = true;
    }
    const outDir = join(home, "out");
    const { warnings } = await build(
      { dir: source, doc: loaded.doc, cacheDir: join(site.dir, ".cms") },
      { target: "static", outDir, hostConfigs: ["netlify", "render", "vercel"] },
    );
    const commit = await site.repo.pushFolder({
      folder: outDir,
      branch,
      marker: MARKER,
      message: `${version.message.split("\n", 1)[0]}\n\nBuilt from ${version.hash}.\n`,
    });
    await site.store.setMeta(DONE, done);
    return { branch, commit, warnings };
  } finally {
    // The link goes first, by itself, so that nothing behind it can be taken along.
    if (linked) await unlink(modules);
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
