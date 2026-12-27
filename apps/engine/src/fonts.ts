import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliDecompressSync, inflateSync } from "node:zlib";
import type { Permission } from "@pagestead/commands";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { TMP_MARK, writeAtomic } from "./files.ts";
import {
  CATALOG_UPSTREAM,
  CatalogEntry,
  FONT_CATALOG,
  type FontCategory,
  type FontLicense,
} from "./fonts-catalog.ts";

/**
 * Fonts a site hosts itself.
 *
 * The files live in the site repo under `public/fonts/`, so they are versioned with the
 * site and a published page loads them from its own origin: nothing here ever makes a
 * visitor's browser talk to a font service. A file gets there in one of two ways: the
 * Engine downloads a family from the built-in catalog while someone is building the
 * site, or a person uploads a font file they have.
 *
 * Nothing in this module changes the document. Each route answers with a `Font`, a plain
 * description of what is now on disk, and the caller registers it with a command; that
 * keeps the one-command-layer rule and makes "use this font" an undoable step.
 */
export const FONT_DIR = "public/fonts";
export const LICENSE_FILE = "LICENSES.txt";
/** Far above a latin subset (20 to 100 KB); stops a wrong URL filling the disk. */
export const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const DOWNLOAD_TIMEOUT_MS = 20_000;
/** The one host a download may come from. URLs are built from the catalog alone. */
export const DOWNLOAD_ORIGIN = "https://cdn.jsdelivr.net";

// A compressed font can declare any unpacked size; this is what we are willing to hold.
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
const MAX_AXES = 64;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const FONT_EXTENSION = /\.(woff2|woff|ttf|otf)$/;
// Names Windows resolves to a device whatever the folder or extension.
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export const FontFormat = z.enum(["woff2", "woff", "truetype", "opentype"]);
export type FontFormat = z.infer<typeof FontFormat>;

/** One axis of a variable font, as its `fvar` table declares it. */
export const FontAxis = z.object({
  tag: z.string().regex(/^[A-Za-z0-9]{4}$/),
  min: z.number(),
  max: z.number(),
  default: z.number(),
});
export type FontAxis = z.infer<typeof FontAxis>;

export const FontFace = z.object({
  /** A bare file name inside `public/fonts`. */
  file: z.string().regex(FILE_NAME),
  /** `"400"`, or a range such as `"100 900"` when the file has a weight axis. */
  weight: z.string().regex(/^\d{1,4}( \d{1,4})?$/),
  style: z.enum(["normal", "italic"]),
  format: FontFormat,
  axes: z.array(FontAxis).max(MAX_AXES).optional(),
});
export type FontFace = z.infer<typeof FontFace>;

export const FontFallback = z.enum(["sans-serif", "serif", "monospace", "cursive", "system-ui"]);
export type FontFallback = z.infer<typeof FontFallback>;

export const Font = z.object({
  family: z.string().min(1).max(100),
  fallback: FontFallback,
  source: z.enum(["catalog", "upload"]),
  catalogId: z.string().optional(),
  license: z.string().max(200).optional(),
  faces: z.array(FontFace).min(1),
});
export type Font = z.infer<typeof Font>;

export const InstalledFile = z.object({ file: z.string().regex(FILE_NAME), size: z.number() });
export type InstalledFile = z.infer<typeof InstalledFile>;

export const FontList = z.object({
  catalog: z.array(CatalogEntry),
  installed: z.array(InstalledFile),
});
export type FontList = z.infer<typeof FontList>;

export { CatalogEntry, FONT_CATALOG } from "./fonts-catalog.ts";

export type FontErrorCode =
  "unknown_font" | "font_download_failed" | "invalid_font" | "invalid_name" | "too_large";

const FONT_STATUS: Record<FontErrorCode, 400 | 404 | 413 | 502> = {
  unknown_font: 404,
  // The CDN let us down; the caller's own request was fine.
  font_download_failed: 502,
  invalid_font: 400,
  invalid_name: 400,
  too_large: 413,
};

export class FontError extends Error {
  constructor(
    readonly code: FontErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "FontError";
  }
}

/** What a download needs from `fetch`. Tests pass their own so they never use the network. */
export type FontFetch = (
  url: string,
  init: { signal: AbortSignal; redirect: "error" },
) => Promise<Response>;

// --- Reading a font file ----------------------------------------------------------------

/** What a font file says about itself. */
export interface FontInfo {
  format: FontFormat;
  /** Undefined when the file names no family. */
  family?: string;
  weight: string;
  style: "normal" | "italic";
  axes?: FontAxis[];
  /** The licence description from the `name` table, shortened. */
  license?: string;
  monospace: boolean;
}

type TableReader = (tag: string) => Buffer | undefined;

/** A read outside the file. Caught by `parseFont`, like the RangeError a Buffer throws. */
function outOfBounds(): never {
  throw new RangeError("the font file is shorter than its own directory says");
}

function sfntTables(bytes: Buffer): TableReader {
  const count = bytes.readUInt16BE(4);
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16;
    const offset = bytes.readUInt32BE(record + 8);
    const length = bytes.readUInt32BE(record + 12);
    if (offset + length > bytes.length) outOfBounds();
    tables.set(
      bytes.toString("latin1", record, record + 4),
      bytes.subarray(offset, offset + length),
    );
  }
  return (tag) => tables.get(tag);
}

/** WOFF 1: the same tables as the bare font, each one deflated on its own. */
function woffTables(bytes: Buffer): TableReader {
  const count = bytes.readUInt16BE(12);
  const tables = new Map<string, { packed: Buffer; length: number }>();
  for (let i = 0; i < count; i++) {
    const record = 44 + i * 20;
    const offset = bytes.readUInt32BE(record + 4);
    const packedLength = bytes.readUInt32BE(record + 8);
    const length = bytes.readUInt32BE(record + 12);
    if (offset + packedLength > bytes.length || packedLength > length) outOfBounds();
    tables.set(bytes.toString("latin1", record, record + 4), {
      packed: bytes.subarray(offset, offset + packedLength),
      length,
    });
  }
  return (tag) => {
    const table = tables.get(tag);
    if (!table) return undefined;
    if (table.packed.length === table.length) return table.packed;
    if (table.length > MAX_UNPACKED_BYTES) outOfBounds();
    return inflateSync(table.packed, { maxOutputLength: table.length });
  };
}

// The tags a WOFF2 directory names by number, in the order the format fixes.
const WOFF2_TAGS = (
  "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp " +
  "hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL " +
  "SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx " +
  "opbd prop trak Zapf Silf Glat Gloc Feat Sill"
)
  .split(" ")
  .map((tag) => tag.replace("_", " "));

/** A WOFF2 variable-length number: seven bits a byte, most significant first. */
function readBase128(bytes: Buffer, at: number): [value: number, next: number] {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = bytes.readUInt8(at + i);
    // A leading zero digit, or more than 32 bits, is not a number the format allows.
    if ((i === 0 && byte === 0x80) || value > 0x1ffffff) outOfBounds();
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return [value, at + i + 1];
  }
  return outOfBounds();
}

/**
 * WOFF2: every table in one Brotli stream, in directory order. The glyph tables are
 * stored in a rewritten form with a length of its own, which is what they take up in the
 * stream; the tables read here (`name`, `OS/2`, `head`, `post`, `fvar`) never are.
 */
function woff2Tables(bytes: Buffer): TableReader {
  // A collection holds several fonts behind a second directory; one file, one face here.
  if (bytes.toString("latin1", 4, 8) === "ttcf") outOfBounds();
  const count = bytes.readUInt16BE(12);
  const packedLength = bytes.readUInt32BE(20);
  const tables = new Map<string, { offset: number; length: number; rewritten: boolean }>();
  let at = 48;
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const flags = bytes.readUInt8(at++);
    const known = flags & 0x3f;
    const version = flags >> 6;
    let tag = WOFF2_TAGS[known];
    if (tag === undefined) {
      tag = bytes.toString("latin1", at, at + 4);
      at += 4;
    }
    let length: number;
    [length, at] = readBase128(bytes, at);
    // For the glyph tables version 0 is the rewritten form and 3 the plain one; for every
    // other table 0 is plain.
    const rewritten = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
    if (rewritten) [length, at] = readBase128(bytes, at);
    tables.set(tag, { offset, length, rewritten });
    offset += length;
  }
  const start = at;
  if (start + packedLength > bytes.length || offset > MAX_UNPACKED_BYTES) outOfBounds();
  let stream: Buffer | undefined;
  return (tag) => {
    const table = tables.get(tag);
    if (!table || table.rewritten) return undefined;
    stream ??= brotliDecompressSync(bytes.subarray(start, start + packedLength), {
      maxOutputLength: MAX_UNPACKED_BYTES,
    });
    if (table.offset + table.length > stream.length) outOfBounds();
    return stream.subarray(table.offset, table.offset + table.length);
  };
}

function openTables(bytes: Buffer): { format: FontFormat; table: TableReader } | undefined {
  if (bytes.length < 12) return undefined;
  const magic = bytes.toString("latin1", 0, 4);
  if (magic === "wOF2") return { format: "woff2", table: woff2Tables(bytes) };
  if (magic === "wOFF") return { format: "woff", table: woffTables(bytes) };
  if (magic === "OTTO") return { format: "opentype", table: sfntTables(bytes) };
  if (magic === "true" || bytes.readUInt32BE(0) === 0x00010000)
    return { format: "truetype", table: sfntTables(bytes) };
  return undefined;
}

/** Text from a font, safe to show: no control characters, no run of spaces. */
function clean(text: string, max: number): string {
  return text
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** The best spelling of each wanted name: Windows English, then any Unicode, then Mac. */
function readNames(table: Buffer, wanted: readonly number[]): Map<number, string> {
  const count = table.readUInt16BE(2);
  const strings = table.readUInt16BE(4);
  const best = new Map<number, { rank: number; text: string }>();
  for (let i = 0; i < count; i++) {
    const record = 6 + i * 12;
    const platform = table.readUInt16BE(record);
    const language = table.readUInt16BE(record + 4);
    const id = table.readUInt16BE(record + 6);
    if (!wanted.includes(id)) continue;
    const unicode = platform === 3 || platform === 0;
    if (!unicode && !(platform === 1 && table.readUInt16BE(record + 2) === 0)) continue;
    const rank = platform === 3 && language === 0x409 ? 3 : unicode ? 2 : 1;
    if ((best.get(id)?.rank ?? 0) >= rank) continue;
    const start = strings + table.readUInt16BE(record + 10);
    const length = table.readUInt16BE(record + 8);
    if (start + length > table.length) continue;
    const raw = table.subarray(start, start + length);
    const text = unicode
      ? // Buffers decode UTF-16 little-endian only; the table is big-endian.
        Buffer.from(raw.subarray(0, raw.length & ~1))
          .swap16()
          .toString("utf16le")
      : raw.toString("latin1");
    best.set(id, { rank, text });
  }
  return new Map([...best].map(([id, name]) => [id, name.text]));
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function readAxes(table: Buffer): FontAxis[] {
  const first = table.readUInt16BE(4);
  const count = Math.min(table.readUInt16BE(8), MAX_AXES);
  const size = table.readUInt16BE(10);
  const axes: FontAxis[] = [];
  for (let i = 0; i < count; i++) {
    const record = first + i * size;
    const tag = table.toString("latin1", record, record + 4);
    // 16.16 fixed point.
    const fixed = (offset: number) => round(table.readInt32BE(record + offset) / 65536);
    const axis = { tag, min: fixed(4), default: fixed(8), max: fixed(12) };
    if (FontAxis.safeParse(axis).success && axis.min <= axis.max) axes.push(axis);
  }
  return axes;
}

const cssWeight = (value: number) => String(Math.min(1000, Math.max(1, Math.round(value))));

/**
 * Read what a font file says about itself, or undefined when the bytes are not a font
 * this module accepts (WOFF2, WOFF, TrueType, OpenType; told apart by their first bytes,
 * never by a file name). Never throws: every read is bounds-checked, and a file that
 * lies about its own layout is simply not a font.
 */
export function parseFont(input: Uint8Array): FontInfo | undefined {
  try {
    const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const opened = openTables(bytes);
    const head = opened?.table("head");
    // Every font has a `head` table; without one this is a font-shaped wrapper around
    // something else.
    if (!opened || !head || head.length < 54) return undefined;
    const { format, table } = opened;

    const nameTable = table("name");
    const names = nameTable ? readNames(nameTable, [1, 13, 16]) : new Map<number, string>();
    const family = clean(names.get(16) ?? "", 100) || clean(names.get(1) ?? "", 100);
    const license = clean(names.get(13) ?? "", 200);

    const os2 = table("OS/2");
    const weightClass = os2 && os2.length >= 6 ? os2.readUInt16BE(4) : 0;
    const italic =
      (os2 !== undefined && os2.length >= 64 && (os2.readUInt16BE(62) & 1) !== 0) ||
      (head.readUInt16BE(44) & 2) !== 0;

    const fvar = table("fvar");
    const axes = fvar ? readAxes(fvar) : [];
    const wght = axes.find((axis) => axis.tag === "wght");
    const weight =
      wght && cssWeight(wght.min) !== cssWeight(wght.max)
        ? `${cssWeight(wght.min)} ${cssWeight(wght.max)}`
        : cssWeight(weightClass >= 1 && weightClass <= 1000 ? weightClass : 400);

    const post = table("post");
    return {
      format,
      ...(family ? { family } : {}),
      weight,
      style: italic ? "italic" : "normal",
      ...(axes.length > 0 ? { axes } : {}),
      ...(license ? { license } : {}),
      monospace: post !== undefined && post.length >= 16 && post.readUInt32BE(12) !== 0,
    };
  } catch {
    return undefined;
  }
}

// --- Files in public/fonts ---------------------------------------------------------------

const fontDir = (siteDir: string) => join(siteDir, ...FONT_DIR.split("/"));

const isFontFile = (name: string) =>
  FILE_NAME.test(name) && FONT_EXTENSION.test(name) && !DEVICE.test(name);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let counter = 0;

/**
 * `writeAtomic` for bytes: a reader, the file watcher or a crash sees the whole font or
 * none of it. The rename is retried because Windows refuses it while a scanner holds the
 * target open.
 */
async function writeBytesAtomic(file: string, bytes: Uint8Array): Promise<void> {
  const tmp = `${file}${TMP_MARK}${process.pid}-f${counter++}`;
  try {
    await writeFile(tmp, bytes);
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(tmp, file);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES"))
          throw error;
        await sleep(15 * (attempt + 1));
      }
    }
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

/** The font files in the site's `public/fonts`, by name. */
export async function listInstalledFonts(siteDir: string): Promise<InstalledFile[]> {
  const dir = fontDir(siteDir);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const installed: InstalledFile[] = [];
  for (const file of names.filter(isFontFile).sort()) {
    const info = await stat(join(dir, file)).catch(() => undefined);
    if (info?.isFile()) installed.push({ file, size: info.size });
  }
  return installed;
}

const LICENSE_HEADER = [
  "Fonts in this folder that were installed from the built-in catalog.",
  "Each family is redistributed under the licence printed in full below its name.",
];
/** The one-line notes this file held before it carried the licences themselves. */
const OLD_LICENSE_LINE = /^.+: (?:OFL-1\.1|Apache-2\.0)\. Source: Fontsource /;
const RULE = "========";
const SECTION_START = new RegExp(
  `^${RULE} (.+): (?:OFL-1\\.1|Apache-2\\.0)\\. Source: Fontsource .* ${RULE}$`,
);
const MISSING_TEXT =
  "The text of this licence was not stored with the files. Install the family again from the Studio's Fonts tab to fetch it.";
export const MAX_LICENSE_BYTES = 64 * 1024;

const sectionStart = (entry: CatalogEntry) =>
  `${RULE} ${entry.family}: ${entry.license}. Source: Fontsource (fontsource.org), upstream project ${CATALOG_UPSTREAM} ${RULE}`;
const sectionEnd = (family: string) => `${RULE} end of ${family} ${RULE}`;

const catalogPrefix = (entry: CatalogEntry) => `${entry.id}-latin-`;

/** Where the licence a family is published under is served: the LICENSE file of its package. */
export function catalogLicenseUrl(entry: CatalogEntry): string {
  return `${DOWNLOAD_ORIGIN}/npm/@fontsource/${entry.id}@latest/LICENSE`;
}

/** What LICENSES.txt holds: the licence text per family, and the lines a person wrote. */
function readLicenses(text: string): { texts: Map<string, string>; theirs: string[] } {
  const texts = new Map<string, string>();
  const theirs: string[] = [];
  let family: string | undefined;
  let body: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (family !== undefined) {
      if (line === sectionEnd(family)) {
        texts.set(family, body.join("\n").trim());
        family = undefined;
      } else body.push(line);
      continue;
    }
    const start = SECTION_START.exec(line);
    if (start) {
      family = start[1];
      body = [];
    } else if (line.trim() !== "" && !LICENSE_HEADER.includes(line) && !OLD_LICENSE_LINE.test(line))
      theirs.push(line);
  }
  return { texts, theirs };
}

/** The licence text of a catalog family, as LICENSES.txt has it now. */
async function storedLicense(siteDir: string, entry: CatalogEntry): Promise<string | undefined> {
  const existing = await readFile(join(fontDir(siteDir), LICENSE_FILE), "utf8").catch(() => "");
  const text = readLicenses(existing).texts.get(entry.family);
  return text === undefined || text === MISSING_TEXT ? undefined : text;
}

/**
 * Bring `LICENSES.txt` in line with the files on disk: the full licence of every catalog
 * family that has a file here, under a line naming it. `fetched` is the text that came
 * with an install; the others keep the text they have. Lines a person added themselves
 * are kept. Written from what is on disk rather than appended to, so installing twice,
 * or removing a family, cannot leave it wrong.
 */
async function writeLicenses(siteDir: string, fetched = new Map<string, string>()): Promise<void> {
  const file = join(fontDir(siteDir), LICENSE_FILE);
  const files = (await listInstalledFonts(siteDir)).map((installed) => installed.file);
  const existing = await readFile(file, "utf8").catch(() => undefined);
  const { texts, theirs } = readLicenses(existing ?? "");
  const ours = FONT_CATALOG.filter((entry) =>
    files.some((name) => name.startsWith(catalogPrefix(entry))),
  )
    .sort((a, b) => (a.family < b.family ? -1 : 1))
    .flatMap((entry) => [
      sectionStart(entry),
      "",
      fetched.get(entry.family) ?? texts.get(entry.family) ?? MISSING_TEXT,
      "",
      sectionEnd(entry.family),
      "",
    ]);
  if (ours.length === 0 && theirs.length === 0) {
    if (existing !== undefined) await unlink(file).catch(() => {});
    return;
  }
  const text = `${[...LICENSE_HEADER, "", ...ours, ...theirs].join("\n").trimEnd()}\n`;
  if (text !== existing) await writeAtomic(file, text);
}

// --- The catalog ---------------------------------------------------------------------------

const CATEGORY_FALLBACK: Record<FontCategory, FontFallback> = {
  "sans-serif": "sans-serif",
  serif: "serif",
  monospace: "monospace",
  handwriting: "cursive",
  // Display faces are serif as often as not; the system's own face is the neutral stand-in.
  display: "system-ui",
};

export interface CatalogFile {
  file: string;
  url: string;
  weight: string;
  style: "normal" | "italic";
}

const nearest = (weights: readonly number[], target: number) =>
  weights.reduce((best, weight) =>
    Math.abs(weight - target) < Math.abs(best - target) ? weight : best,
  );

/**
 * The files one family is made of, and where Fontsource serves them. A variable family
 * is one file per style that covers every weight; a static one is regular and bold (or
 * the nearest weights it has), which is what body text needs.
 */
export function catalogFiles(entry: CatalogEntry): CatalogFile[] {
  const styles = entry.italics ? (["normal", "italic"] as const) : (["normal"] as const);
  const base = `${DOWNLOAD_ORIGIN}/fontsource/fonts/${entry.id}`;
  if (entry.variable) {
    const weight = `${Math.min(...entry.weights)} ${Math.max(...entry.weights)}`;
    return styles.map((style) => ({
      file: `${entry.id}-latin-wght-${style}.woff2`,
      url: `${base}:vf@latest/latin-wght-${style}.woff2`,
      weight,
      style,
    }));
  }
  const weights = [...new Set([nearest(entry.weights, 400), nearest(entry.weights, 700)])];
  return weights.flatMap((weight) =>
    styles.map((style) => ({
      file: `${entry.id}-latin-${weight}-${style}.woff2`,
      url: `${base}@latest/latin-${weight}-${style}.woff2`,
      weight: String(weight),
      style,
    })),
  );
}

/** Read one file from the font server, up to `limit` bytes; `check` says what is wrong with it. */
async function download(
  url: string,
  fetchFont: FontFetch,
  limit: number,
  check: (bytes: Buffer) => string | undefined,
): Promise<Buffer> {
  const failed = (why: string) => new FontError("font_download_failed", `${why} (${url})`);
  try {
    // A redirect could lead to another host, and the timeout covers the body as well.
    const response = await fetchFont(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      redirect: "error",
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw failed(`the font server answered ${response.status}`);
    }
    const tooBig = () => failed("the font server sent a file that is too large");
    if (Number(response.headers.get("content-length") ?? 0) > limit) {
      await response.body?.cancel().catch(() => {});
      throw tooBig();
    }
    // The length header is optional and unchecked, so the cap is enforced while reading.
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    for (;;) {
      const part = await reader?.read();
      if (!part || part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        await reader?.cancel().catch(() => {});
        throw tooBig();
      }
      chunks.push(part.value);
    }
    const bytes = Buffer.concat(chunks);
    const wrong = check(bytes);
    if (wrong) throw failed(wrong);
    return bytes;
  } catch (error) {
    if (error instanceof FontError) throw error;
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw failed(timedOut ? "the font server took too long" : "the font server cannot be reached");
  }
}

const downloadFont = (url: string, fetchFont: FontFetch) =>
  download(url, fetchFont, MAX_DOWNLOAD_BYTES, (bytes) =>
    bytes.toString("latin1", 0, 4) === "wOF2"
      ? undefined
      : "the font server sent something that is not a WOFF2 font",
  );

const LICENSE_TITLE: Record<FontLicense, RegExp> = {
  "OFL-1.1": /SIL Open Font License/i,
  "Apache-2.0": /Apache License/i,
};

/** The licence a family is published under, as plain text with Unix line ends. */
async function downloadLicense(entry: CatalogEntry, fetchFont: FontFetch): Promise<string> {
  let text = "";
  await download(catalogLicenseUrl(entry), fetchFont, MAX_LICENSE_BYTES, (bytes) => {
    text = bytes.toString("utf8").replace(/\r\n?/g, "\n").trim();
    // It is stored between marker lines of this file, and must be the licence the catalog names.
    return LICENSE_TITLE[entry.license].test(text) &&
      !text.includes("\0") &&
      !text.split("\n").some((line) => line.startsWith(RULE))
      ? undefined
      : `the font server sent something that is not the ${entry.license} licence`;
  });
  return text;
}

export interface InstallOptions {
  fetch?: FontFetch;
}

/**
 * Put a catalog family's files into the site and describe them. A file that is already
 * there is kept, so asking twice downloads nothing the second time; when any download
 * fails, nothing new is left behind.
 */
export async function installCatalogFont(
  siteDir: string,
  id: string,
  options: InstallOptions = {},
): Promise<Font> {
  const entry = FONT_CATALOG.find((candidate) => candidate.id === id);
  if (!entry) throw new FontError("unknown_font", `no font with the id ${id} in the catalog`);
  const fetchFont = options.fetch ?? ((url, init) => fetch(url, init));
  const dir = fontDir(siteDir);
  const wanted = catalogFiles(entry);

  const present = async (file: string) =>
    ((await stat(join(dir, file)).catch(() => undefined))?.size ?? 0) > 0;
  const missing: CatalogFile[] = [];
  for (const face of wanted) if (!(await present(face.file))) missing.push(face);
  // Everything is fetched before anything is written: a family is all of its files, and
  // the licence that lets a site ship them is one of them.
  const [fetched, license] = await Promise.all([
    Promise.all(missing.map((face) => downloadFont(face.url, fetchFont))),
    storedLicense(siteDir, entry).then((stored) => stored ?? downloadLicense(entry, fetchFont)),
  ]);

  await mkdir(dir, { recursive: true });
  const written: string[] = [];
  try {
    for (const [index, face] of missing.entries()) {
      const file = join(dir, face.file);
      await writeBytesAtomic(file, fetched[index] ?? new Uint8Array());
      written.push(file);
    }
  } catch (error) {
    for (const file of written) await unlink(file).catch(() => {});
    throw error;
  }
  await writeLicenses(siteDir, new Map([[entry.family, license]]));

  const faces: FontFace[] = [];
  for (const face of wanted) {
    // The file knows its axes and its exact weight range better than the catalog does.
    const info = parseFont(await readFile(join(dir, face.file)));
    faces.push({
      file: face.file,
      weight: entry.variable && info?.weight.includes(" ") ? info.weight : face.weight,
      style: face.style,
      format: "woff2",
      ...(info?.axes ? { axes: info.axes } : {}),
    });
  }
  return {
    family: entry.family,
    fallback: CATEGORY_FALLBACK[entry.category],
    source: "catalog",
    catalogId: entry.id,
    license: entry.license,
    faces,
  };
}

// --- Uploads -------------------------------------------------------------------------------

const EXTENSION: Record<FontFormat, string> = {
  woff2: "woff2",
  woff: "woff",
  truetype: "ttf",
  opentype: "otf",
};

/** The last part of whatever path the browser or a script sent, without its extension. */
function baseName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  return last.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

/**
 * The name an uploaded file is stored under: lowercase, only `a-z 0-9 . _ -`, starting
 * with a letter or digit, and ending in the extension of what the bytes are (a `.ttf`
 * that is really a WOFF2 is stored as `.woff2`). `attempt` above 1 adds a number.
 */
export function storedFontName(name: string, format: FontFormat, attempt = 1): string {
  let stem = baseName(name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80)
    .replace(/[._-]+$/, "");
  if (stem === "") stem = "font";
  if (DEVICE.test(stem)) stem = `font-${stem}`;
  return `${stem}${attempt > 1 ? `-${attempt}` : ""}.${EXTENSION[format]}`;
}

/**
 * Check an uploaded font, store it in `public/fonts` and describe it. The same bytes
 * under the same name are stored once; different bytes get a numbered name, so an upload
 * never replaces a file a page may already use.
 */
export async function storeUploadedFont(
  siteDir: string,
  name: string,
  bytes: Uint8Array,
): Promise<Font> {
  if (bytes.byteLength > MAX_UPLOAD_BYTES)
    throw new FontError("too_large", "a font file can be at most 10 MB");
  const info = parseFont(bytes);
  if (!info)
    throw new FontError(
      "invalid_font",
      "this is not a font file the site can use (WOFF2, WOFF, TTF or OTF)",
    );
  const dir = fontDir(siteDir);
  await mkdir(dir, { recursive: true });
  let file = "";
  for (let attempt = 1; ; attempt++) {
    file = storedFontName(name, info.format, attempt);
    const existing = await readFile(join(dir, file)).catch(() => undefined);
    if (existing?.equals(bytes)) break;
    if (existing === undefined) {
      await writeBytesAtomic(join(dir, file), bytes);
      break;
    }
  }
  return {
    family: info.family ?? (clean(baseName(name), 100) || "Font"),
    fallback: info.monospace ? "monospace" : "sans-serif",
    source: "upload",
    ...(info.license ? { license: info.license } : {}),
    faces: [
      {
        file,
        weight: info.weight,
        style: info.style,
        format: info.format,
        ...(info.axes ? { axes: info.axes } : {}),
      },
    ],
  };
}

/** Delete one font file. False when there is no such file. */
export async function removeFontFile(siteDir: string, file: string): Promise<boolean> {
  if (!isFontFile(file)) throw new FontError("invalid_name", "this is not a font file name");
  try {
    await unlink(join(fontDir(siteDir), file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  await writeLicenses(siteDir);
  return true;
}

// --- Routes --------------------------------------------------------------------------------

/** What the routes need from the app they are added to. */
export interface FontRoutesEnv {
  Variables: { site: { readonly dir: string } };
}

export interface FontRouteDeps<E extends FontRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  /** The JSON body of a request; undefined when it is not JSON. */
  readJson(c: Context<E>): Promise<unknown>;
  fetch?: FontFetch;
}

const InstallInput = z.object({ id: z.string().max(100) });

/** Add `/_api/fonts…` to the Engine's app. Must come before the app's catch-all API route. */
export function registerFontRoutes<E extends FontRoutesEnv>(
  host: Hono<E>,
  deps: FontRouteDeps<E>,
): void {
  // Hono's types accept no app whose environment is wider than the one a route names, so
  // the host is narrowed once, here, to the one thing these routes read from it: the
  // folder of the site the request is for.
  const app = host as unknown as Hono<FontRoutesEnv>;
  const { need, errorBody, readJson } = deps as unknown as FontRouteDeps<FontRoutesEnv>;
  const siteDir = (c: Context<FontRoutesEnv>) => c.var.site.dir;
  /** Answer a `FontError` in the API's error shape; anything else is the app's to report. */
  const answering = async (
    c: Context<FontRoutesEnv>,
    work: () => Promise<Response>,
  ): Promise<Response> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof FontError)) throw error;
      return c.json(errorBody(error.code, error.message), FONT_STATUS[error.code]);
    }
  };

  // Reading is open to whoever may read the site, as the library is.
  app.get("/_api/fonts", async (c) =>
    c.json({
      catalog: [...FONT_CATALOG],
      installed: await listInstalledFonts(siteDir(c)),
    } satisfies FontList),
  );

  app.post("/_api/fonts/install", need("design.write"), (c) =>
    answering(c, async () => {
      const parsed = InstallInput.safeParse(await readJson(c));
      if (!parsed.success)
        return c.json(errorBody("invalid_input", 'the body must be {"id": "…"}'), 400);
      const font = await installCatalogFont(siteDir(c), parsed.data.id, { fetch: deps.fetch });
      return c.json({ font });
    }),
  );

  app.post("/_api/fonts/upload", need("design.write"), (c) =>
    answering(c, async () => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      const font = await storeUploadedFont(siteDir(c), c.req.query("name") ?? "", bytes);
      return c.json({ font });
    }),
  );

  app.delete("/_api/fonts/files/:file", need("design.write"), (c) =>
    answering(c, async () => {
      if (!(await removeFontFile(siteDir(c), c.req.param("file") ?? "")))
        return c.json(errorBody("not_found", "no such font file"), 404);
      return c.json({ removed: true });
    }),
  );
}
