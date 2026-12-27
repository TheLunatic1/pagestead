import { beforeAll, describe, expect, it } from "vitest";
import { loadWasmKit, type WasmKit } from "./index.ts";

// A 1x1 opaque red PNG.
const RED_PIXEL_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

let kit: WasmKit;
// No skip when the build is missing: loadWasmKit rejects and every test here fails.
beforeAll(async () => {
  kit = await loadWasmKit();
});

describe("loadWasmKit", () => {
  it("returns the same instance every time", async () => {
    expect(await loadWasmKit()).toBe(kit);
  });
});

describe("sanitizeSvg", () => {
  it("keeps the drawing and removes what runs or reaches outside the file", () => {
    const dirty =
      '<?xml version="1.0"?><svg viewBox="0 0 2 2" onload="alert(1)"><script>alert(1)</script>' +
      '<a href="javascript:alert(1)"><circle r="1" fill="url(#g)" onclick="alert(1)"/></a>' +
      '<image href="https://evil.example/t.png"/><foreignObject><b>x</b></foreignObject></svg>';
    expect(kit.sanitizeSvg(dirty)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2">' +
        '<circle r="1" fill="url(#g)"></circle><image></image></svg>',
    );
  });

  it("refuses text that holds no svg element", () => {
    expect(() => kit.sanitizeSvg("<p>hello</p>")).toThrow(/not an SVG image/);
  });
});

describe("sanitizeHtml", () => {
  it("keeps formatting and removes anything executable", () => {
    const dirty =
      '<p onclick="alert(1)">Hi <strong>there</strong></p><script>alert(1)</script>' +
      '<img src="x.png" onerror="alert(1)"><iframe src="https://evil.example"></iframe>' +
      '<a href="javascript:alert(1)">bad</a><a href="https://example.com">good</a>' +
      '<style>p{color:red}</style><p style="color:red">styled</p>';
    expect(kit.sanitizeHtml(dirty)).toBe(
      '<p>Hi <strong>there</strong></p><img src="x.png">' +
        '<a rel="noopener noreferrer">bad</a>' +
        '<a href="https://example.com" rel="noopener noreferrer">good</a><p>styled</p>',
    );
  });

  it("handles text outside the Latin range", () => {
    expect(kit.sanitizeHtml("<p>নমস্কার 👋 <em>こんにちは</em></p>", "rich-text")).toBe(
      "<p>নমস্কার 👋 <em>こんにちは</em></p>",
    );
  });

  it("rejects an unknown profile", () => {
    expect(() => kit.sanitizeHtml("<p>a</p>", "svg" as never)).toThrow(/unknown sanitize profile/);
  });
});

describe("imageInfo", () => {
  it("reads size and format", () => {
    expect(kit.imageInfo(RED_PIXEL_PNG)).toEqual({ width: 1, height: 1, format: "png" });
  });

  it("throws on bytes that are not an image", () => {
    expect(() => kit.imageInfo(new Uint8Array([1, 2, 3, 4]))).toThrow(/unrecognized image/);
    expect(() => kit.imageInfo(new Uint8Array())).toThrow();
  });
});

describe("resizeImage", () => {
  it("never enlarges, and converts between formats", () => {
    for (const format of ["png", "jpeg", "webp"] as const) {
      const out = kit.resizeImage(RED_PIXEL_PNG, { maxWidth: 64, maxHeight: 64, format });
      expect(out).toBeInstanceOf(Uint8Array);
      expect(kit.imageInfo(out)).toEqual({ width: 1, height: 1, format });
    }
  });

  it("shrinks to fit the box and keeps the aspect ratio", () => {
    // Grow a real test image from the pixel by going through the wasm itself is not
    // possible (it never enlarges), so build an uncompressed 8x4 PNG by hand.
    const wide = solidPng(8, 4);
    expect(kit.imageInfo(wide)).toEqual({ width: 8, height: 4, format: "png" });

    const out = kit.resizeImage(wide, { maxWidth: 4, maxHeight: 4, format: "png" });
    expect([...out.subarray(0, 4)]).toEqual(PNG_SIGNATURE);
    expect(kit.imageInfo(out)).toEqual({ width: 4, height: 2, format: "png" });

    const tall = kit.resizeImage(wide, { maxWidth: 100, maxHeight: 1, format: "webp" });
    expect(kit.imageInfo(tall)).toEqual({ width: 2, height: 1, format: "webp" });
  });

  it("throws instead of crashing on bad input", () => {
    const options = { maxWidth: 10, maxHeight: 10, format: "png" } as const;
    expect(() => kit.resizeImage(new Uint8Array([0xff, 0xd8, 0xff]), options)).toThrow();
    expect(() => kit.resizeImage(RED_PIXEL_PNG.subarray(0, 40), options)).toThrow();
    expect(() => kit.resizeImage(RED_PIXEL_PNG, { ...options, format: "bmp" as never })).toThrow(
      /unsupported output format/,
    );
    // The module is still usable after errors.
    expect(kit.imageInfo(RED_PIXEL_PNG).width).toBe(1);
  });

  it("rejects an image that claims a huge size", () => {
    const bomb = solidPng(8, 4);
    // Overwrite the width in the header; the checksum no longer matters because the
    // size limit is checked first or the checksum fails, and both must be clean errors.
    new DataView(bomb.buffer).setUint32(16, 60_000);
    expect(() => kit.resizeImage(bomb, { maxWidth: 10, maxHeight: 10, format: "png" })).toThrow();
  });

  it("validates its numeric options", () => {
    const base = { maxWidth: 10, maxHeight: 10, format: "jpeg" } as const;
    expect(() => kit.resizeImage(RED_PIXEL_PNG, { ...base, maxWidth: 0 })).toThrow(RangeError);
    expect(() => kit.resizeImage(RED_PIXEL_PNG, { ...base, maxHeight: -1 })).toThrow(RangeError);
    expect(() => kit.resizeImage(RED_PIXEL_PNG, { ...base, maxWidth: 1.5 })).toThrow(RangeError);
    expect(() => kit.resizeImage(RED_PIXEL_PNG, { ...base, quality: 101 })).toThrow(RangeError);
  });
});

/** An opaque grey RGB PNG using stored (uncompressed) deflate blocks. */
function solidPng(width: number, height: number): Uint8Array {
  const rowLength = 1 + width * 3;
  const raw = new Uint8Array(rowLength * height).fill(0x80);
  for (let y = 0; y < height; y++) raw[y * rowLength] = 0; // filter type: none

  const zlib = new Uint8Array(2 + 5 + raw.length + 4);
  const zlibView = new DataView(zlib.buffer);
  zlib.set([0x78, 0x01, 0x01]);
  zlibView.setUint16(3, raw.length, true);
  zlibView.setUint16(5, ~raw.length & 0xffff, true);
  zlib.set(raw, 7);
  zlibView.setUint32(7 + raw.length, adler32(raw));

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB

  const parts = [
    Uint8Array.from([...PNG_SIGNATURE, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(
    [...type].map((char) => char.charCodeAt(0)),
    4,
  );
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65_521;
    b = (b + a) % 65_521;
  }
  return ((b << 16) | a) >>> 0;
}
