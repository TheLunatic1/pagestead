import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, deflateSync } from "node:zlib";
import {
  CatalogEntry,
  catalogFiles,
  FONT_CATALOG,
  Font,
  FontError,
  type FontFetch,
  FontList,
  installCatalogFont,
  LICENSE_FILE,
  MAX_DOWNLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  parseFont,
  storedFontName,
  storeUploadedFont,
} from "./fonts.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const SCOPED = { readonlyToken: "reader-token", agentToken: "agent-token" };
const fontsIn = (dir: string) => readdir(join(dir, "public", "fonts")).catch(() => [] as string[]);

// --- Small real fonts, built table by table ----------------------------------------------

/** Bytes that `fetch` and `Response` take as a body. */
type Bytes = Buffer<ArrayBuffer>;

interface Spec {
  family?: string;
  typographicFamily?: string;
  license?: string;
  weight?: number;
  italic?: boolean;
  fixedPitch?: boolean;
  axes?: [tag: string, min: number, initial: number, max: number][];
}

function nameTable(names: [id: number, text: string][]): Bytes {
  const strings = names.map(([, text]) => Buffer.from(text, "utf16le").swap16());
  const header = Buffer.alloc(6 + names.length * 12);
  header.writeUInt16BE(names.length, 2);
  header.writeUInt16BE(header.length, 4);
  let offset = 0;
  names.forEach(([id], index) => {
    const record = 6 + index * 12;
    header.writeUInt16BE(3, record);
    header.writeUInt16BE(1, record + 2);
    header.writeUInt16BE(0x409, record + 4);
    header.writeUInt16BE(id, record + 6);
    header.writeUInt16BE(strings[index]!.length, record + 8);
    header.writeUInt16BE(offset, record + 10);
    offset += strings[index]!.length;
  });
  return Buffer.concat([header, ...strings]);
}

function tablesOf(spec: Spec): [tag: string, data: Bytes][] {
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x5f0f3cf5, 12);
  if (spec.italic) head.writeUInt16BE(2, 44);
  const os2 = Buffer.alloc(78);
  os2.writeUInt16BE(spec.weight ?? 400, 4);
  if (spec.italic) os2.writeUInt16BE(1, 62);
  const post = Buffer.alloc(32);
  post.writeUInt32BE(spec.fixedPitch ? 1 : 0, 12);
  const names: [number, string][] = [];
  if (spec.family) names.push([1, spec.family]);
  if (spec.license) names.push([13, spec.license]);
  if (spec.typographicFamily) names.push([16, spec.typographicFamily]);
  const tables: [string, Bytes][] = [
    ["OS/2", os2],
    // Stands in for the glyph data; long enough that deflating it saves bytes.
    ["glyf", Buffer.alloc(600, 7)],
    ["head", head],
    ["name", nameTable(names)],
    ["post", post],
  ];
  if (spec.axes) {
    const fvar = Buffer.alloc(16 + spec.axes.length * 20);
    fvar.writeUInt16BE(1, 0);
    fvar.writeUInt16BE(16, 4);
    fvar.writeUInt16BE(spec.axes.length, 8);
    fvar.writeUInt16BE(20, 10);
    spec.axes.forEach(([tag, min, initial, max], index) => {
      const record = 16 + index * 20;
      fvar.write(tag, record, "latin1");
      fvar.writeInt32BE(min * 65536, record + 4);
      fvar.writeInt32BE(initial * 65536, record + 8);
      fvar.writeInt32BE(max * 65536, record + 12);
    });
    tables.push(["fvar", fvar]);
  }
  return tables;
}

function ttf(spec: Spec, magic: Bytes = Buffer.from([0, 1, 0, 0])): Bytes {
  const tables = tablesOf(spec);
  const directory = Buffer.alloc(12 + tables.length * 16);
  magic.copy(directory);
  directory.writeUInt16BE(tables.length, 4);
  let offset = directory.length;
  tables.forEach(([tag, data], index) => {
    const record = 12 + index * 16;
    directory.write(tag, record, "latin1");
    directory.writeUInt32BE(offset, record + 8);
    directory.writeUInt32BE(data.length, record + 12);
    offset += data.length;
  });
  return Buffer.concat([directory, ...tables.map(([, data]) => data)]);
}

function woff(spec: Spec): Bytes {
  const tables = tablesOf(spec).map(([tag, data]) => {
    const packed = deflateSync(data);
    return { tag, length: data.length, stored: packed.length < data.length ? packed : data };
  });
  const directory = Buffer.alloc(44 + tables.length * 20);
  directory.write("wOFF", 0, "latin1");
  directory.writeUInt32BE(0x00010000, 4);
  directory.writeUInt16BE(tables.length, 12);
  let offset = directory.length;
  tables.forEach((table, index) => {
    const record = 44 + index * 20;
    directory.write(table.tag, record, "latin1");
    directory.writeUInt32BE(offset, record + 4);
    directory.writeUInt32BE(table.stored.length, record + 8);
    directory.writeUInt32BE(table.length, record + 12);
    offset += table.stored.length;
  });
  return Buffer.concat([directory, ...tables.map((table) => table.stored)]);
}

function base128(value: number): number[] {
  const digits = [value & 0x7f];
  for (let rest = value >>> 7; rest > 0; rest >>>= 7) digits.unshift((rest & 0x7f) | 0x80);
  return digits;
}

/**
 * A WOFF2 whose `glyf` entry is in the rewritten form (its place in the stream is its
 * second length, not its first), and whose `fvar` is named by number and `zzzz` by tag.
 */
function woff2(spec: Spec): Bytes {
  const KNOWN: Record<string, number> = { head: 1, name: 5, "OS/2": 6, post: 7, fvar: 47 };
  const tables = [...tablesOf(spec), ["zzzz", Buffer.alloc(9, 1)] as [string, Bytes]];
  const directory: number[] = [];
  for (const [tag, data] of tables) {
    if (tag === "glyf") directory.push(10, ...base128(data.length * 3), ...base128(data.length));
    else if (KNOWN[tag] !== undefined) directory.push(KNOWN[tag], ...base128(data.length));
    else directory.push(63, ...Buffer.from(tag, "latin1"), ...base128(data.length));
  }
  const stream = brotliCompressSync(Buffer.concat(tables.map(([, data]) => data)));
  const header = Buffer.alloc(48);
  header.write("wOF2", 0, "latin1");
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(tables.length, 12);
  header.writeUInt32BE(stream.length, 20);
  return Buffer.concat([header, Buffer.from(directory), stream]);
}

const VARIABLE = woff2({ family: "Test Sans", axes: [["wght", 100, 400, 900]] });
const STATIC = woff2({ family: "Test Static", weight: 700 });

// --- The network, replaced -----------------------------------------------------------------

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const OFL =
  "Copyright 2020 The Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n\nPERMISSION & CONDITIONS\nPermission is hereby granted, free of charge, to any person obtaining a copy of the Font Software.";
const APACHE =
  "                                 Apache License\n                           Version 2.0, January 2004\n\n   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION";

/** The licence file of a family's package, which every install asks for beside the fonts. */
function licenseOf(url: string): Response | undefined {
  if (!url.endsWith("/LICENSE")) return undefined;
  return new Response(url.includes("/roboto-slab@") ? APACHE : OFL);
}

/**
 * Answer the font CDN from `answer` and count the calls; everything else is untouched.
 * Licence files are answered here and listed apart, so `urls` is the font files alone.
 */
function fakeCdn(answer: (url: string) => Response | Promise<Response>): {
  urls: string[];
  licenses: string[];
} {
  const seen = { urls: [] as string[], licenses: [] as string[] };
  const stub = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://cdn.jsdelivr.net/")) return realFetch(input, init);
    const license = licenseOf(url);
    if (license) {
      seen.licenses.push(url);
      return Promise.resolve(license);
    }
    seen.urls.push(url);
    return Promise.resolve(answer(url));
  };
  globalThis.fetch = Object.assign(stub, { preconnect: realFetch.preconnect }) as typeof fetch;
  return seen;
}

/** A fetch for the functions that take one. Any other use of the network fails the test. */
function fetcher(answer: (url: string) => Response | Promise<Response>): {
  fetch: FontFetch;
  urls: string[];
  licenses: string[];
} {
  const urls: string[] = [];
  const licenses: string[] = [];
  return {
    urls,
    licenses,
    fetch: async (url) => {
      const license = licenseOf(url);
      if (license) {
        licenses.push(url);
        return license;
      }
      urls.push(url);
      return answer(url);
    },
  };
}

const post = (body: string | Bytes | { id: unknown }, token?: string) => ({
  method: "POST",
  body: typeof body === "string" || !("id" in body) ? body : JSON.stringify(body),
  ...(token === undefined ? {} : { token }),
});

// --- The catalog ---------------------------------------------------------------------------

test("the catalog: open licences only, unique ids, files on the one host", () => {
  expect(FONT_CATALOG.length).toBeGreaterThanOrEqual(30);
  expect(new Set(FONT_CATALOG.map((entry) => entry.id)).size).toBe(FONT_CATALOG.length);
  expect(new Set(FONT_CATALOG.map((entry) => entry.family)).size).toBe(FONT_CATALOG.length);
  const files = new Set<string>();
  for (const entry of FONT_CATALOG) {
    expect(CatalogEntry.safeParse(entry).success).toBe(true);
    expect(["OFL-1.1", "Apache-2.0"]).toContain(entry.license);
    expect(entry.weights).toEqual([...entry.weights].sort((a, b) => a - b));
    const wanted = catalogFiles(entry);
    expect(wanted.length).toBeGreaterThan(0);
    for (const face of wanted) {
      expect(face.url.startsWith("https://cdn.jsdelivr.net/fontsource/fonts/")).toBe(true);
      expect(face.file).toMatch(/^[a-z0-9][a-z0-9-]*\.woff2$/);
      expect(face.file.startsWith(`${entry.id}-latin-`)).toBe(true);
      expect(files.has(face.file)).toBe(false);
      files.add(face.file);
    }
  }
  // No family's file prefix is the start of another's, which is how a file is traced back.
  for (const a of FONT_CATALOG)
    for (const b of FONT_CATALOG)
      if (a !== b) expect(`${b.id}-latin-`.startsWith(`${a.id}-latin-`)).toBe(false);

  const byId = (id: string) => FONT_CATALOG.find((entry) => entry.id === id)!;
  expect(catalogFiles(byId("inter")).map((face) => [face.file, face.url, face.weight])).toEqual([
    [
      "inter-latin-wght-normal.woff2",
      "https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-normal.woff2",
      "100 900",
    ],
    [
      "inter-latin-wght-italic.woff2",
      "https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-italic.woff2",
      "100 900",
    ],
  ]);
  expect(catalogFiles(byId("lato")).map((face) => face.url)).toEqual([
    "https://cdn.jsdelivr.net/fontsource/fonts/lato@latest/latin-400-normal.woff2",
    "https://cdn.jsdelivr.net/fontsource/fonts/lato@latest/latin-400-italic.woff2",
    "https://cdn.jsdelivr.net/fontsource/fonts/lato@latest/latin-700-normal.woff2",
    "https://cdn.jsdelivr.net/fontsource/fonts/lato@latest/latin-700-italic.woff2",
  ]);
  // One weight only: regular and bold are the same file, asked for once.
  expect(catalogFiles(byId("pacifico")).map((face) => face.file)).toEqual([
    "pacifico-latin-400-normal.woff2",
  ]);
});

test("GET /_api/fonts lists the catalog and the font files on disk", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const empty = await engine.api("/_api/fonts", { token: "reader-token" });
  expect(empty.status).toBe(200);
  expect(empty.headers.get("cache-control")).toBe("no-store");
  const listed = FontList.parse(await json(empty));
  expect(listed.catalog).toEqual([...FONT_CATALOG]);
  expect(listed.installed).toEqual([]);

  const folder = join(dir, "public", "fonts");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "b.woff2"), "12345");
  await writeFile(join(folder, "a.ttf"), "123");
  await writeFile(join(folder, "notes.txt"), "not a font");
  await writeFile(join(folder, "half.woff2.cms-tmp-1-f0"), "left by a crash");
  expect((await json(await engine.api("/_api/fonts"))).installed).toEqual([
    { file: "a.ttf", size: 3 },
    { file: "b.woff2", size: 5 },
  ]);
  expect((await engine.api("/_api/fonts", { token: null })).status).toBe(401);
});

// --- Installing from the catalog -----------------------------------------------------------

test("install: a variable family is one file per style, described from the file itself", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const cdn = fakeCdn(() => new Response(VARIABLE, { headers: { "Content-Type": "font/woff2" } }));

  const response = await engine.api("/_api/fonts/install", post({ id: "inter" }, "agent-token"));
  expect(response.status).toBe(200);
  const { font } = await json(response);
  expect(Font.parse(font)).toEqual({
    family: "Inter",
    fallback: "sans-serif",
    source: "catalog",
    catalogId: "inter",
    license: "OFL-1.1",
    faces: (["normal", "italic"] as const).map((style) => ({
      file: `inter-latin-wght-${style}.woff2`,
      weight: "100 900",
      style,
      format: "woff2" as const,
      axes: [{ tag: "wght", min: 100, default: 400, max: 900 }],
    })),
  });
  expect(cdn.urls.sort()).toEqual([
    "https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-italic.woff2",
    "https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-normal.woff2",
  ]);
  expect((await fontsIn(dir)).sort()).toEqual([
    LICENSE_FILE,
    "inter-latin-wght-italic.woff2",
    "inter-latin-wght-normal.woff2",
  ]);
  const stored = await readFile(join(dir, "public", "fonts", "inter-latin-wght-normal.woff2"));
  expect(stored.equals(VARIABLE)).toBe(true);

  // Asking again finds the files and asks the network for nothing.
  cdn.urls.length = 0;
  const again = await engine.api("/_api/fonts/install", post({ id: "inter" }));
  expect((await json(again)).font).toEqual(font);
  expect(cdn.urls).toEqual([]);

  // A file that was lost, or left empty, is the only one fetched.
  await writeFile(join(dir, "public", "fonts", "inter-latin-wght-italic.woff2"), "");
  await engine.api("/_api/fonts/install", post({ id: "inter" }));
  expect(cdn.urls).toEqual([
    "https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-italic.woff2",
  ]);
  expect((await json(await engine.api("/_api/fonts"))).installed).toEqual([
    { file: "inter-latin-wght-italic.woff2", size: VARIABLE.length },
    { file: "inter-latin-wght-normal.woff2", size: VARIABLE.length },
  ]);

  expect((await engine.api("/_api/fonts/install", post({ id: "comic-sans" }))).status).toBe(404);
  expect((await engine.api("/_api/fonts/install", post({ id: 7 }))).status).toBe(400);
  expect((await engine.api("/_api/fonts/install", post("{nope"))).status).toBe(400);
});

test("install: a static family is regular and bold, with italics when it has them", async () => {
  const dir = await tempDir();
  const cdn = fetcher(() => new Response(STATIC));
  const lato = await installCatalogFont(dir, "lato", cdn);
  expect(lato.faces).toEqual([
    { file: "lato-latin-400-normal.woff2", weight: "400", style: "normal", format: "woff2" },
    { file: "lato-latin-400-italic.woff2", weight: "400", style: "italic", format: "woff2" },
    { file: "lato-latin-700-normal.woff2", weight: "700", style: "normal", format: "woff2" },
    { file: "lato-latin-700-italic.woff2", weight: "700", style: "italic", format: "woff2" },
  ]);
  expect(cdn.urls.length).toBe(4);

  expect((await installCatalogFont(dir, "pacifico", cdn)).fallback).toBe("cursive");
  expect((await installCatalogFont(dir, "ibm-plex-mono", cdn)).fallback).toBe("monospace");
  expect((await installCatalogFont(dir, "abril-fatface", cdn)).fallback).toBe("system-ui");
  const slab = await installCatalogFont(dir, "roboto-slab", cdn);
  expect(slab.license).toBe("Apache-2.0");
  // The catalog says variable, this file has no weight axis: the catalog's range stands.
  expect(slab.faces).toEqual([
    {
      file: "roboto-slab-latin-wght-normal.woff2",
      weight: "100 900",
      style: "normal",
      format: "woff2",
    },
  ]);

  const count = cdn.urls.length;
  await installCatalogFont(dir, "lato", cdn);
  expect(cdn.urls.length).toBe(count);
  await expect(installCatalogFont(dir, "nope", cdn)).rejects.toThrow(FontError);
});

test("LICENSES.txt carries the full licence of every installed catalog family, once, and keeps a person's notes", async () => {
  const dir = await tempDir();
  const cdn = fetcher(() => new Response(STATIC));
  const file = join(dir, "public", "fonts", LICENSE_FILE);
  await installCatalogFont(dir, "roboto-slab", cdn);
  await installCatalogFont(dir, "lato", cdn);
  expect(cdn.licenses).toEqual([
    "https://cdn.jsdelivr.net/npm/@fontsource/roboto-slab@latest/LICENSE",
    "https://cdn.jsdelivr.net/npm/@fontsource/lato@latest/LICENSE",
  ]);
  const first = await readFile(file, "utf8");
  expect(first.split("\n").filter((line) => line.includes("Source: Fontsource"))).toEqual([
    "======== Lato: OFL-1.1. Source: Fontsource (fontsource.org), upstream project https://github.com/google/fonts ========",
    "======== Roboto Slab: Apache-2.0. Source: Fontsource (fontsource.org), upstream project https://github.com/google/fonts ========",
  ]);
  // The whole text, under the family it belongs to.
  const lato = first.slice(first.indexOf("Lato: OFL-1.1"), first.indexOf("end of Lato"));
  expect(lato).toContain(OFL);
  const slab = first.slice(
    first.indexOf("Roboto Slab: Apache-2.0"),
    first.indexOf("end of Roboto Slab"),
  );
  expect(slab).toContain(APACHE.trim());
  expect(slab).not.toContain("SIL Open Font License");

  await writeFile(file, `${first}\nBrandface: bought from the foundry, licence in our drive\n`);
  await installCatalogFont(dir, "lato", cdn);
  await installCatalogFont(dir, "inter", cdn);
  const second = await readFile(file, "utf8");
  expect(second.match(/^=+ Lato: /gm)?.length).toBe(1);
  expect(second).toContain("Inter: OFL-1.1. ");
  expect(second).toContain("Brandface: bought from the foundry, licence in our drive");
  // A licence already in the file is not asked for again.
  expect(cdn.licenses.length).toBe(3);
  await installCatalogFont(dir, "inter", cdn);
  expect(await readFile(file, "utf8")).toBe(second);
});

test("a family whose licence cannot be fetched, or is not the one the catalog names, is not installed", async () => {
  for (const answer of [
    () => new Response("not found", { status: 404 }),
    () => new Response("All rights reserved."),
    () => new Response(`${OFL}\n======== end of Lato ========\n`),
    () => new Response(`${OFL}${"x".repeat(70_000)}`),
  ]) {
    const dir = await tempDir();
    const fetch: FontFetch = async (url) =>
      url.endsWith("/LICENSE") ? answer() : new Response(STATIC);
    await expect(installCatalogFont(dir, "lato", { fetch })).rejects.toThrow(FontError);
    expect(await fontsIn(dir)).toEqual([]);
  }
});

test("a LICENSES.txt from before the full texts gets them at the next install", async () => {
  const dir = await tempDir();
  const cdn = fetcher(() => new Response(STATIC));
  const file = join(dir, "public", "fonts", LICENSE_FILE);
  await installCatalogFont(dir, "lato", cdn);
  await writeFile(
    file,
    "Fonts in this folder that were installed from the built-in catalog.\n\nLato: OFL-1.1. Source: Fontsource (fontsource.org), upstream project https://github.com/google/fonts\n",
  );
  await installCatalogFont(dir, "lato", cdn);
  const text = await readFile(file, "utf8");
  expect(text).toContain(OFL);
  expect(text.match(/Lato: OFL-1\.1/g)?.length).toBe(1);
  expect(cdn.licenses.length).toBe(2);
});

test("a failed download answers 502 and leaves nothing behind", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const big = new Uint8Array(MAX_DOWNLOAD_BYTES + 1);
  big.set(VARIABLE.subarray(0, 4));
  const failures: [string, (url: string) => Response | Promise<Response>][] = [
    ["not found", () => new Response("no such file", { status: 404 })],
    ["a partial answer", () => new Response(VARIABLE, { status: 206 })],
    ["an HTML page", () => new Response("<!doctype html><title>blocked</title>")],
    ["nothing at all", () => new Response(null)],
    ["too large, and says so", () => new Response(big)],
    [
      "too large, and does not say",
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (let sent = 0; sent <= MAX_DOWNLOAD_BYTES; sent += 1024 * 1024)
                controller.enqueue(big.subarray(0, 1024 * 1024));
              controller.enqueue(big.subarray(0, 1024));
              controller.close();
            },
          }),
        ),
    ],
    ["the network is down", () => Promise.reject(new TypeError("fetch failed"))],
    // The first style arrives, the second does not: a family is all of its files.
    ["half of the family", (url) => new Response(url.includes("italic") ? "oops" : VARIABLE)],
  ];
  for (const [label, answer] of failures) {
    const cdn = fakeCdn(answer);
    const response = await engine.api("/_api/fonts/install", post({ id: "inter" }));
    expect([label, response.status]).toEqual([label, 502]);
    const { error } = await json(response);
    expect(error.code).toBe("font_download_failed");
    expect(error.message).toContain("https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/");
    expect(cdn.urls.length).toBeGreaterThan(0);
    expect([label, await fontsIn(dir)]).toEqual([label, []]);
  }

  // The same through the function, with the fetch handed in.
  const refused = fetcher(() => new Response("", { status: 500 }));
  const error = await installCatalogFont(dir, "lato", refused).catch((thrown) => thrown);
  expect(error).toBeInstanceOf(FontError);
  expect(error.code).toBe("font_download_failed");
  expect(await fontsIn(dir)).toEqual([]);

  // A download is only ever asked of the fixed host, without following a redirect.
  const asked: { url: string; redirect: string; signal: boolean }[] = [];
  await installCatalogFont(dir, "pacifico", {
    fetch: async (url, init) => {
      asked.push({ url, redirect: init.redirect, signal: init.signal instanceof AbortSignal });
      return licenseOf(url) ?? new Response(STATIC);
    },
  });
  expect(asked.sort((a, b) => (a.url < b.url ? -1 : 1))).toEqual([
    {
      url: "https://cdn.jsdelivr.net/fontsource/fonts/pacifico@latest/latin-400-normal.woff2",
      redirect: "error",
      signal: true,
    },
    {
      url: "https://cdn.jsdelivr.net/npm/@fontsource/pacifico@latest/LICENSE",
      redirect: "error",
      signal: true,
    },
  ]);
});

// --- Reading font files --------------------------------------------------------------------

test("parseFont reads family, weight, style, licence and axes from each container", () => {
  const spec: Spec = {
    family: "Example Display Black",
    typographicFamily: "Example Display",
    license: `Licensed under the SIL Open Font License.\n${"x".repeat(400)}`,
    weight: 900,
    italic: true,
    fixedPitch: true,
  };
  const formats = [
    ["truetype", ttf(spec)],
    ["truetype", ttf(spec, Buffer.from("true", "latin1"))],
    ["opentype", ttf(spec, Buffer.from("OTTO", "latin1"))],
    ["woff", woff(spec)],
    ["woff2", woff2(spec)],
  ] as const;
  for (const [format, bytes] of formats) {
    const info = parseFont(bytes);
    expect(info).toMatchObject({
      format,
      family: "Example Display",
      weight: "900",
      style: "italic",
      monospace: true,
    });
    expect(info?.license?.length).toBe(200);
    expect(info?.license?.startsWith("Licensed under the SIL Open Font License. xxx")).toBe(true);
    expect(info?.axes).toBeUndefined();
  }

  // Without a typographic family the plain one is used; without either, none is claimed.
  expect(parseFont(woff({ family: "Plain" }))).toEqual({
    format: "woff",
    family: "Plain",
    weight: "400",
    style: "normal",
    monospace: false,
  });
  expect(parseFont(ttf({}))?.family).toBeUndefined();
  expect(parseFont(ttf({ weight: 0 }))?.weight).toBe("400");

  const variable = parseFont(
    woff2({
      family: "Flex",
      axes: [
        ["wght", 200, 400, 800],
        ["wdth", 62.5, 100, 125],
        ["opsz", 8, 14, 144],
      ],
    }),
  );
  expect(variable?.weight).toBe("200 800");
  expect(variable?.axes).toEqual([
    { tag: "wght", min: 200, default: 400, max: 800 },
    { tag: "wdth", min: 62.5, default: 100, max: 125 },
    { tag: "opsz", min: 8, default: 14, max: 144 },
  ]);
  // A width axis alone leaves the weight what the font says it is.
  expect(parseFont(ttf({ weight: 300, axes: [["wdth", 75, 100, 125]] }))?.weight).toBe("300");
});

test("parseFont never throws: cut, corrupted and hostile files are simply not fonts", () => {
  expect(parseFont(new Uint8Array())).toBeUndefined();
  expect(parseFont(Buffer.from("wOF2"))).toBeUndefined();
  expect(parseFont(Buffer.from("<!doctype html><html></html>"))).toBeUndefined();
  expect(parseFont(Buffer.from("%PDF-1.7 not a font at all, just some bytes"))).toBeUndefined();
  // A collection is several fonts in one file.
  const collection = woff2({ family: "Many" });
  collection.write("ttcf", 4, "latin1");
  expect(parseFont(collection)).toBeUndefined();

  const spec: Spec = { family: "Fuzz", axes: [["wght", 100, 400, 900]] };
  for (const whole of [ttf(spec), woff(spec), woff2(spec)]) {
    expect(parseFont(whole)).toBeDefined();
    for (let length = 0; length < whole.length; length += 7)
      expect(() => parseFont(whole.subarray(0, length))).not.toThrow();
    // Every byte of the directory in turn set to its worst values.
    for (let at = 4; at < Math.min(whole.length, 160); at++)
      for (const value of [0x00, 0x7f, 0x80, 0xff]) {
        const broken = Buffer.from(whole);
        broken[at] = value;
        expect(() => parseFont(broken)).not.toThrow();
      }
  }
  // A view into a larger buffer is read from its own start, not the buffer's.
  const padded = Buffer.concat([Buffer.alloc(13, 9), ttf({ family: "Offset" })]);
  expect(parseFont(new Uint8Array(padded.buffer, padded.byteOffset + 13))?.family).toBe("Offset");
});

// --- Uploading -----------------------------------------------------------------------------

test("upload: a font is checked by its bytes, stored under a safe name and described", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const upload = (name: string, bytes: Bytes, token?: string) =>
    engine.api(`/_api/fonts/upload?name=${encodeURIComponent(name)}`, {
      ...post(bytes, token),
      headers: { "Content-Type": "application/octet-stream" },
    });

  const brand = ttf({ family: "Brand Sans", weight: 600, license: "All rights reserved." });
  const first = await upload("Brand Sans SemiBold.TTF", brand, "agent-token");
  expect(first.status).toBe(200);
  const { font } = await json(first);
  expect(Font.parse(font)).toEqual({
    family: "Brand Sans",
    fallback: "sans-serif",
    source: "upload",
    license: "All rights reserved.",
    faces: [
      { file: "brand-sans-semibold.ttf", weight: "600", style: "normal", format: "truetype" },
    ],
  });
  const folder = join(dir, "public", "fonts");
  expect((await readFile(join(folder, "brand-sans-semibold.ttf"))).equals(brand)).toBe(true);

  // The same bytes again are the same file; different bytes never replace it.
  expect((await json(await upload("Brand Sans SemiBold.ttf", brand))).font).toEqual(font);
  const italic = ttf({ family: "Brand Sans", weight: 600, italic: true });
  const second = (await json(await upload("Brand Sans SemiBold.ttf", italic))).font;
  expect(second.faces).toEqual([
    { file: "brand-sans-semibold-2.ttf", weight: "600", style: "italic", format: "truetype" },
  ]);
  expect((await json(await upload("Brand Sans SemiBold.ttf", italic))).font).toEqual(second);
  expect((await readFile(join(folder, "brand-sans-semibold.ttf"))).equals(brand)).toBe(true);

  // The extension follows what the file is, whatever it was called.
  const mono = woff({ family: "Code Face", fixedPitch: true });
  const disguised = (await json(await upload("code.ttf", mono))).font;
  expect(disguised.fallback).toBe("monospace");
  expect(disguised.faces[0]).toMatchObject({ file: "code.woff", format: "woff" });
  const cff = ttf({ family: "Curves" }, Buffer.from("OTTO", "latin1"));
  expect((await json(await upload("curves", cff))).font.faces[0]).toMatchObject({
    file: "curves.otf",
    format: "opentype",
  });

  // A font that does not name its family takes the name of the file it came in.
  const nameless = (await json(await upload("C:\\Fonts\\My Hand.woff2", woff2({})))).font;
  expect(nameless.family).toBe("My Hand");
  expect(nameless.faces[0].file).toBe("my-hand.woff2");
  expect(nameless.license).toBeUndefined();

  expect((await fontsIn(dir)).sort()).toEqual([
    "brand-sans-semibold-2.ttf",
    "brand-sans-semibold.ttf",
    "code.woff",
    "curves.otf",
    "my-hand.woff2",
  ]);
});

test("upload: the real Geist variable font reports its weight axis", async () => {
  const file = join(
    import.meta.dir,
    "../../editor/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  );
  const bytes = await readFile(file);
  const dir = await tempDir();
  const font = await storeUploadedFont(dir, "geist.woff2", bytes);
  expect(font).toEqual({
    family: "Geist",
    fallback: "sans-serif",
    source: "upload",
    faces: [
      {
        file: "geist.woff2",
        weight: "100 900",
        style: "normal",
        format: "woff2",
        axes: [{ tag: "wght", min: 100, default: 400, max: 900 }],
      },
    ],
  });
  expect(Font.safeParse(font).success).toBe(true);
});

test("upload refuses what is not a font, what is too large, and any way out of the folder", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const upload = (name: string, bytes: Bytes | string) =>
    engine.api(`/_api/fonts/upload?name=${encodeURIComponent(name)}`, post(bytes));

  const refused = [
    Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
    Buffer.from("MZ\x90\x00 an executable called font.ttf, padded out a little"),
    Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(200)]),
    ttf({ family: "Cut Short" }).subarray(0, 60),
    Buffer.alloc(0),
  ];
  for (const bytes of refused) {
    const response = await upload("font.ttf", bytes);
    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe("invalid_font");
  }
  expect(await fontsIn(dir)).toEqual([]);

  // The upload route takes a whole font, past the 2 MB every other route stops at; over
  // the cap the Engine's body limit answers first, and the function has its own cap.
  const roomy = await upload("big.ttf", Buffer.alloc(3 * 1024 * 1024));
  expect(roomy.status).toBe(400);
  expect((await json(roomy)).error.code).toBe("invalid_font");
  const large = await upload("big.ttf", Buffer.alloc(MAX_UPLOAD_BYTES + 1));
  expect(large.status).toBe(413);
  expect((await json(large)).error.code).toBe("too_large");
  const tooLarge = await storeUploadedFont(
    dir,
    "big.ttf",
    new Uint8Array(MAX_UPLOAD_BYTES + 1),
  ).catch((thrown) => thrown);
  expect(tooLarge).toBeInstanceOf(FontError);
  expect(tooLarge.code).toBe("too_large");
  expect(await fontsIn(dir)).toEqual([]);

  const good = ttf({ family: "Escape" });
  const names: [given: string, stored: string][] = [
    ["..\\..\\x.ttf", "x.ttf"],
    ["../../../etc/passwd", "passwd.ttf"],
    ["/abs/olute.ttf", "olute.ttf"],
    ["..", "font.ttf"],
    ["", "font-2.ttf"],
    ["CON.ttf", "font-con.ttf"],
    ["nul", "font-nul.ttf"],
    ["com1.backup.ttf", "font-com1.backup.ttf"],
    [".htaccess", "htaccess.ttf"],
    ["a:b?c*d|e<f>.ttf", "a-b-c-d-e-f.ttf"],
    ["Ünïcödé 字体.ttf", "n-c-d.ttf"],
    ["trailing. .ttf", "trailing.ttf"],
    [`${"long".repeat(60)}.ttf`, `${"long".repeat(20)}.ttf`],
    ["LICENSES.txt", "licenses.ttf"],
  ];
  for (const [given, stored] of names) {
    // Different bytes each time, so no upload is answered by an earlier one's file.
    const bytes = Buffer.concat([good, Buffer.from(given)]);
    const response = await upload(given, bytes);
    expect([given, response.status]).toEqual([given, 200]);
    expect([given, (await json(response)).font.faces[0].file]).toEqual([given, stored]);
  }
  expect((await fontsIn(dir)).sort()).toEqual(names.map(([, stored]) => stored).sort());
  // Nothing was written anywhere else.
  expect((await readdir(join(dir, "public"))).sort()).toEqual(["fonts"]);
  expect(await readdir(dir)).not.toContain("x.ttf");

  expect(storedFontName("Inter Bold.otf", "woff2", 3)).toBe("inter-bold-3.woff2");
  for (const [given] of names)
    expect(storedFontName(given, "truetype", 12)).toMatch(/^[a-z0-9][a-z0-9._-]{0,99}$/);
});

// --- Removing, and who may do what ---------------------------------------------------------

test("DELETE /_api/fonts/files/:file removes one font file and nothing else", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  fakeCdn(() => new Response(VARIABLE));
  await engine.api("/_api/fonts/install", post({ id: "manrope" }));
  await engine.api("/_api/fonts/install", post({ id: "lora" }));
  const licenses = join(dir, "public", "fonts", LICENSE_FILE);
  expect(await readFile(licenses, "utf8")).toContain("Manrope: OFL-1.1.");
  const remove = (file: string, token?: string) =>
    engine.api(`/_api/fonts/files/${file}`, {
      method: "DELETE",
      ...(token === undefined ? {} : { token }),
    });

  const removed = await remove("manrope-latin-wght-normal.woff2", "agent-token");
  expect(removed.status).toBe(200);
  expect(await json(removed)).toEqual({ removed: true });
  expect((await fontsIn(dir)).sort()).toEqual([
    LICENSE_FILE,
    "lora-latin-wght-italic.woff2",
    "lora-latin-wght-normal.woff2",
  ]);
  // The family is gone, and so is its line; Lora keeps both until its last file goes.
  expect(await readFile(licenses, "utf8")).not.toContain("Manrope");
  const again = await remove("manrope-latin-wght-normal.woff2");
  expect(again.status).toBe(404);
  expect((await json(again)).error.code).toBe("not_found");
  await remove("lora-latin-wght-italic.woff2");
  expect(await readFile(licenses, "utf8")).toContain("Lora: OFL-1.1.");
  await remove("lora-latin-wght-normal.woff2");
  expect(await fontsIn(dir)).toEqual([]);

  // Only font files in this folder can be named.
  await writeFile(join(dir, "public", "fonts", LICENSE_FILE), "kept\n");
  await writeFile(join(dir, "public", "secret.ttf"), "outside");
  for (const name of [LICENSE_FILE, "..%2Fsecret.ttf", "..%5C..%5Ccms.config.json", "nul.ttf"]) {
    const response = await remove(name);
    expect([name, response.status]).toEqual([name, 400]);
    expect((await json(response)).error.code).toBe("invalid_name");
  }
  expect((await remove("a/b.ttf")).status).toBe(404);
  expect(await readFile(join(dir, "public", "secret.ttf"), "utf8")).toBe("outside");
  expect(await fontsIn(dir)).toEqual([LICENSE_FILE]);
});

test("changing fonts needs design.write; reading them does not", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const cdn = fakeCdn(() => new Response(VARIABLE));
  const font = ttf({ family: "Mine" });
  await engine.api("/_api/fonts/upload?name=mine.ttf", post(font));

  const reader = "reader-token";
  expect((await engine.api("/_api/fonts", { token: reader })).status).toBe(200);
  const refused = [
    await engine.api("/_api/fonts/install", post({ id: "inter" }, reader)),
    await engine.api("/_api/fonts/upload?name=theirs.ttf", post(font, reader)),
    await engine.api("/_api/fonts/files/mine.ttf", { method: "DELETE", token: reader }),
  ];
  for (const response of refused) {
    expect(response.status).toBe(403);
    expect((await json(response)).error.code).toBe("forbidden");
  }
  expect(cdn.urls).toEqual([]);
  expect(await fontsIn(dir)).toEqual(["mine.ttf"]);

  for (const path of ["/_api/fonts/install", "/_api/fonts/upload?name=x.ttf"])
    expect((await engine.api(path, { ...post(font), token: null })).status).toBe(401);
  // A page on another site cannot have the Engine fetch or store anything.
  const crossSite = await engine.api("/_api/fonts/install", {
    ...post({ id: "inter" }),
    headers: { Origin: "https://evil.example" },
  });
  expect(crossSite.status).toBe(403);
  expect(cdn.urls).toEqual([]);
});
