import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { safeJoin } from "./files.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".wasm": "application/wasm",
};

export function mimeOf(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export interface Asset {
  /** Absolute path, on disk or inside the executable. */
  file: string;
  type: string;
}

/** A folder of static files addressed by URL path. */
export interface AssetSource {
  /** The asset at `urlPath` (percent-encoded, with or without a leading slash), if any. */
  find(urlPath: string): Promise<Asset | undefined>;
}

/**
 * Serve from a folder. Nothing outside it can be reached: the path is checked as text
 * (`safeJoin`) and again after resolving links, so a symlink inside the folder cannot
 * point a request at the rest of the disk.
 */
export function folderAssets(root: string, options: { followLinks?: boolean } = {}): AssetSource {
  const base = resolve(root);
  return {
    async find(urlPath) {
      const file = safeJoin(base, urlPath);
      if (!file) return undefined;
      try {
        if (!(await stat(file)).isFile()) return undefined;
        if (!options.followLinks) {
          const real = await realpath(file);
          const realBase = await realpath(base);
          if (real !== file && !real.startsWith(realBase + sep)) return undefined;
        }
      } catch {
        return undefined;
      }
      return { file, type: mimeOf(file) };
    },
  };
}

/**
 * The Studio and canvas builds. In the single executable they are embedded next to the
 * entry point (`build.ts` passes them with `--asset`); from source they are the Vite
 * output folders of the two apps. `override` (an environment variable) wins over both.
 */
export function bundledAssets(
  name: "studio" | "canvas",
  override?: string,
): AssetSource | undefined {
  const candidates = override
    ? [override]
    : [
        join(import.meta.dir, name),
        join(import.meta.dir, "..", "..", name === "studio" ? "editor" : "canvas", "dist"),
      ];
  for (const folder of candidates)
    if (existsSync(join(folder, "index.html")))
      // Files inside the executable are not real paths; realpath does not apply to them.
      return folderAssets(folder, { followLinks: Bun.isStandaloneExecutable });
  return undefined;
}

/** A picture of the built-in templates; they travel with the Studio. */
export async function templatePicture(name: string): Promise<Uint8Array | undefined> {
  const inStudio = await bundledAssets("studio")?.find(`pictures/${name}`);
  // Working from the source, with a Studio that was never built.
  const file =
    inStudio?.file ?? join(import.meta.dir, "..", "..", "editor", "public", "pictures", name);
  return readFile(file).catch(() => undefined);
}
