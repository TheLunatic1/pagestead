import { mkdir, readdir, readFile, realpath, stat, unlink } from "node:fs/promises";
import { join, sep } from "node:path";
import type { Permission } from "@pagestead/commands";
import { loadWasmKit, type WasmKit } from "@pagestead/wasm-kit";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { safeJoin, writeAtomic } from "./files.ts";

/**
 * Images a person adds to a site from the Studio: dropped on the canvas, or picked for
 * an image element.
 *
 * The files live in the site repo under `public/uploads/`, so they are versioned with
 * the site, served at `/uploads/<name>` by any host, and copied by the static build like
 * everything else in `public/`. They are not part of the document: a page refers to one
 * by its URL, as it would to a file the person put in `public/` by hand.
 *
 * An upload is untrusted. What it is comes from its bytes, never from its name or the
 * type the browser claimed; it is stored under a name made here, with the extension of
 * what it really is; and an SVG, which is a document that can carry script, is rewritten
 * by the sanitizer (`@pagestead/wasm-kit`) before it is stored.
 */

export const MEDIA_DIR = "public/uploads";
/** Where the site serves that folder. */
export const MEDIA_URL = "/uploads";
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
/** An SVG is parsed and rewritten in memory; real ones are a small fraction of this. */
export const MAX_SVG_BYTES = 2 * 1024 * 1024;
/** Listing stops here; a folder this full is managed with the file system. */
const MAX_LISTED = 2000;

export type MediaFormat = "png" | "jpeg" | "gif" | "webp" | "avif" | "svg";

const EXTENSION: Record<MediaFormat, string> = {
  png: "png",
  jpeg: "jpg",
  gif: "gif",
  webp: "webp",
  avif: "avif",
  svg: "svg",
};

const TYPE: Record<MediaFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
};

const FORMAT_OF_EXTENSION: Record<string, MediaFormat> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  gif: "gif",
  webp: "webp",
  avif: "avif",
  svg: "svg",
};

/** A name this module could have made: what the delete route accepts and the list shows. */
const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,99}\.(png|jpe?g|gif|webp|avif|svg)$/;
// Device names Windows resolves anywhere, with or without an extension.
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export interface MediaFile {
  /** A bare file name inside `public/uploads`. */
  name: string;
  /** Site-relative, ready for `src`: `/uploads/<name>`. */
  url: string;
  type: string;
  bytes: number;
  /** Last change, in milliseconds since the epoch. */
  modified: number;
}

export type MediaErrorCode =
  | "empty"
  | "too_large"
  | "unsupported_type"
  | "invalid_svg"
  | "invalid_name"
  | "svg_unavailable"
  | "folder_outside_site";

const MEDIA_STATUS: Record<MediaErrorCode, 400 | 409 | 413 | 415 | 503> = {
  empty: 400,
  too_large: 413,
  unsupported_type: 415,
  invalid_svg: 415,
  invalid_name: 400,
  svg_unavailable: 503,
  folder_outside_site: 409,
};

export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MediaError";
  }
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const startsWith = (bytes: Uint8Array, signature: readonly number[]) =>
  bytes.length >= signature.length && signature.every((byte, at) => bytes[at] === byte);

/** Whether an ISO media file (`ftyp` box first) says it is AVIF, as its main or a compatible brand. */
function isAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || ascii(bytes, 4, 4) !== "ftyp") return false;
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  const end = Math.min(bytes.length, Math.max(16, size), 256);
  // Major brand at 8, minor version at 12, compatible brands from 16.
  for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) {
    const brand = ascii(bytes, at, 4);
    if (brand === "avif" || brand === "avis") return true;
  }
  return false;
}

/**
 * Whether the bytes could be an SVG: text that opens with markup. Only a first look, to
 * tell "not an image at all" from "an SVG the sanitizer must judge".
 */
function looksLikeSvg(bytes: Uint8Array): string | undefined {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  return /^\uFEFF?\s*<(?:\?xml|!--|!doctype\s+svg|svg[\s>])/i.test(text) && /<svg[\s>]/i.test(text)
    ? text
    : undefined;
}

/** What the bytes are, from their first bytes alone. Undefined: not an image the site takes. */
export function sniffImage(bytes: Uint8Array): MediaFormat | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a"))
    return "gif";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP")
    return "webp";
  if (isAvif(bytes)) return "avif";
  // Read as text only when small enough to be one: a large binary is not decoded to find out.
  if (bytes.length <= MAX_SVG_BYTES && looksLikeSvg(bytes) !== undefined) return "svg";
  return undefined;
}

/** The last part of whatever path the browser or a script sent, without its extension. */
function baseName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  return last.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

/**
 * The name an upload is stored under: lowercase, only `a-z 0-9 . _ -`, starting with a
 * letter or digit, and ending in the extension of what the bytes are (a `.png` that is
 * really a JPEG is stored as `.jpg`). `attempt` above 1 adds a number.
 */
export function storedMediaName(name: string, format: MediaFormat, attempt = 1): string {
  let stem = baseName(name)
    // "é" becomes "e", not a dash: the accent is split off and dropped.
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80)
    .replace(/[._-]+$/, "");
  if (stem === "") stem = "image";
  if (DEVICE.test(stem)) stem = `image-${stem}`;
  return `${stem}${attempt > 1 ? `-${attempt}` : ""}.${EXTENSION[format]}`;
}

/**
 * `public/uploads` of a site, made if missing. Refused when the folder (or `public`) is a
 * link that leads out of the site: an upload must never be a way to write elsewhere.
 */
async function mediaDir(siteDir: string, create: boolean): Promise<string | undefined> {
  const dir = join(siteDir, ...MEDIA_DIR.split("/"));
  if (create) await mkdir(dir, { recursive: true });
  let real: string;
  try {
    real = await realpath(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const root = await realpath(siteDir);
  if (!real.startsWith(root + sep))
    throw new MediaError("folder_outside_site", `${MEDIA_DIR} leads outside the site folder`);
  return real;
}

let sanitizer: Promise<WasmKit> | undefined;

/**
 * The sanitizer. From source the module finds its own WebAssembly file; the single
 * executable carries it as an asset next to the entry point (see build/compile-engine.ts).
 */
function loadSanitizer(): Promise<WasmKit> {
  sanitizer ??= (async () => {
    if (!Bun.isStandaloneExecutable) return loadWasmKit();
    const wasm = await readFile(join(import.meta.dir, "runtime", "wasm_kit_bg.wasm"));
    return loadWasmKit({ wasm });
  })().catch((error: unknown) => {
    sanitizer = undefined;
    throw error;
  });
  return sanitizer;
}

/** The SVG as it may be stored. Never the bytes as they came. */
async function cleanSvg(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.byteLength > MAX_SVG_BYTES)
    throw new MediaError("too_large", "an SVG image can be at most 2 MB");
  const text = looksLikeSvg(bytes);
  if (text === undefined) throw new MediaError("invalid_svg", "this is not an SVG image");
  let kit: WasmKit;
  try {
    kit = await loadSanitizer();
  } catch {
    // Without the sanitizer an SVG is not stored at all, rather than stored as it came.
    throw new MediaError(
      "svg_unavailable",
      "SVG images cannot be checked on this server, so they are not accepted; upload a PNG or WebP instead",
    );
  }
  let clean: string;
  try {
    clean = kit.sanitizeSvg(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new MediaError("invalid_svg", "this is not an SVG image");
  }
  return new TextEncoder().encode(`${clean}\n`);
}

const describe = (name: string, format: MediaFormat, bytes: number, modified: number) =>
  ({
    name,
    url: `${MEDIA_URL}/${name}`,
    type: TYPE[format],
    bytes,
    modified,
  }) satisfies MediaFile;

/**
 * Check an uploaded image and store it in `public/uploads`. The same bytes under the same
 * name are stored once; different bytes get a numbered name, so an upload never replaces
 * a file a page may already show.
 */
export async function storeUploadedImage(
  siteDir: string,
  name: string,
  input: Uint8Array,
): Promise<MediaFile> {
  if (input.byteLength === 0) throw new MediaError("empty", "the upload is empty");
  if (input.byteLength > MAX_MEDIA_BYTES)
    throw new MediaError("too_large", "an image can be at most 10 MB");
  const format = sniffImage(input);
  if (!format)
    throw new MediaError(
      "unsupported_type",
      "this is not an image the site can use (PNG, JPEG, WebP, GIF, AVIF or SVG)",
    );
  const bytes = format === "svg" ? await cleanSvg(input) : input;
  const dir = await mediaDir(siteDir, true);
  if (!dir) throw new MediaError("folder_outside_site", `${MEDIA_DIR} could not be made`);
  for (let attempt = 1; ; attempt++) {
    const file = storedMediaName(name, format, attempt);
    // The name is made of safe characters only; this is the second lock on the same door.
    const path = safeJoin(dir, file);
    if (!path) throw new MediaError("invalid_name", "this file name cannot be used");
    const existing = await readFile(path).catch(() => undefined);
    if (existing === undefined) await writeAtomic(path, bytes);
    else if (!existing.equals(bytes)) continue;
    return describe(file, format, bytes.byteLength, (await stat(path)).mtimeMs);
  }
}

/** The images in the site's `public/uploads`, newest first. */
export async function listMedia(siteDir: string): Promise<MediaFile[]> {
  const dir = await mediaDir(siteDir, false);
  if (!dir) return [];
  const out: MediaFile[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !FILE_NAME.test(entry.name)) continue;
    const format = FORMAT_OF_EXTENSION[entry.name.slice(entry.name.lastIndexOf(".") + 1)];
    const info = await stat(join(dir, entry.name)).catch(() => undefined);
    if (!format || !info) continue;
    out.push(describe(entry.name, format, info.size, info.mtimeMs));
  }
  return out
    .sort((a, b) => b.modified - a.modified || (a.name < b.name ? -1 : 1))
    .slice(0, MAX_LISTED);
}

/** Delete one uploaded image. False when there is no such file. */
export async function removeMediaFile(siteDir: string, file: string): Promise<boolean> {
  if (!FILE_NAME.test(file)) throw new MediaError("invalid_name", "this is not an image file name");
  const dir = await mediaDir(siteDir, false);
  const path = dir ? safeJoin(dir, file) : undefined;
  if (!path) return false;
  try {
    await unlink(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  return true;
}

// --- Routes --------------------------------------------------------------------------------

/** What the routes need from the app they are added to. */
export interface MediaRoutesEnv {
  Variables: { site: { readonly dir: string } };
}

export interface MediaRouteDeps<E extends MediaRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
}

/** Add `/_api/media…` to the Engine's app. Must come before the app's catch-all API route. */
export function registerMediaRoutes<E extends MediaRoutesEnv>(
  host: Hono<E>,
  deps: MediaRouteDeps<E>,
): void {
  // Narrowed once, as the font routes do, to the one thing these routes read from the app.
  const app = host as unknown as Hono<MediaRoutesEnv>;
  const { need, errorBody } = deps as unknown as MediaRouteDeps<MediaRoutesEnv>;
  const siteDir = (c: Context<MediaRoutesEnv>) => c.var.site.dir;
  const answering = async (
    c: Context<MediaRoutesEnv>,
    work: () => Promise<Response>,
  ): Promise<Response> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof MediaError)) throw error;
      return c.json(errorBody(error.code, error.message), MEDIA_STATUS[error.code]);
    }
  };

  // Reading is open to whoever may read the site, as the fonts and the library are.
  app.get("/_api/media", (c) =>
    answering(c, async () => c.json({ files: await listMedia(siteDir(c)) })),
  );

  // The body is the file itself; `name` is what the person called it, used for the stored
  // name only. The Content-Type header is not read: the bytes say what the file is.
  app.post("/_api/media/upload", need("content.write"), (c) =>
    answering(c, async () => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      const file = await storeUploadedImage(siteDir(c), c.req.query("name") ?? "", bytes);
      return c.json({ file });
    }),
  );

  app.delete("/_api/media/files/:file", need("design.write"), (c) =>
    answering(c, async () => {
      if (!(await removeMediaFile(siteDir(c), c.req.param("file") ?? "")))
        return c.json(errorBody("not_found", "no such image"), 404);
      return c.json({ removed: true });
    }),
  );
}
