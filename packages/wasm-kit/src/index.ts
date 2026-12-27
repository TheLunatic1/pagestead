// Typed wrapper around the WebAssembly build of crates/wasm-kit.
// The same module runs in Bun, Node and browsers; only how the .wasm bytes are found differs.

export type SanitizeProfile = "rich-text";
export type OutputImageFormat = "png" | "jpeg" | "webp";
export type SourceImageFormat = OutputImageFormat | "gif";

export interface ResizeImageOptions {
  /** The result fits inside this box, keeps its aspect ratio and is never enlarged. */
  maxWidth: number;
  maxHeight: number;
  format: OutputImageFormat;
  /** 1 to 100, JPEG only (default 82). PNG and WebP output is lossless. */
  quality?: number;
}

export interface ImageInfo {
  /** As displayed, after any EXIF rotation. */
  width: number;
  height: number;
  format: SourceImageFormat;
}

export interface WasmKit {
  /** Cleans untrusted HTML so it is safe to insert into a page. */
  sanitizeHtml(html: string, profile?: SanitizeProfile): string;
  /**
   * Cleans an untrusted SVG image so it is safe to serve as a file: no script, no event
   * handler, no link, nothing loaded from outside the file. Returns one `<svg>` element
   * of well-formed XML. Throws when the text holds no `<svg>` element.
   */
  sanitizeSvg(svg: string): string;
  /** Throws on unreadable input and on images above the size limits. */
  resizeImage(bytes: Uint8Array, options: ResizeImageOptions): Uint8Array;
  /** Reads size and format from the header without decoding pixels. */
  imageInfo(bytes: Uint8Array): ImageInfo;
}

const BUILD_HINT =
  "@pagestead/wasm-kit: the WebAssembly build is missing. Run `bun crates/wasm-kit/build.ts` from the repository root.";
const DEFAULT_JPEG_QUALITY = 82;

let cached: Promise<WasmKit> | undefined;

export interface LoadOptions {
  /**
   * The bytes of `pkg/wasm_kit_bg.wasm`, for a host that keeps the file somewhere this
   * module cannot find by itself (a single-file executable). Read by the first call only.
   */
  wasm?: Uint8Array;
}

/** Loads the WebAssembly module once; later calls return the same instance. */
export function loadWasmKit(options: LoadOptions = {}): Promise<WasmKit> {
  cached ??= instantiate(options.wasm).catch((error: unknown) => {
    // Let a later call try again, for example after the build has been run.
    cached = undefined;
    throw error;
  });
  return cached;
}

function hasFileSystem(): boolean {
  return typeof process !== "undefined" && typeof process.versions?.node === "string";
}

async function instantiate(given: Uint8Array | undefined): Promise<WasmKit> {
  let glue: typeof import("../pkg/wasm_kit.js");
  try {
    glue = await import("../pkg/wasm_kit.js");
  } catch (cause) {
    throw new Error(BUILD_HINT, { cause });
  }

  const wasmUrl = new URL("../pkg/wasm_kit_bg.wasm", import.meta.url);
  if (given) {
    glue.initSync({ module: given });
  } else if (hasFileSystem() && wasmUrl.protocol === "file:") {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import("node:fs/promises"),
      import("node:url"),
    ]);
    let bytes: Uint8Array;
    try {
      bytes = await readFile(fileURLToPath(wasmUrl));
    } catch (cause) {
      throw new Error(BUILD_HINT, { cause });
    }
    glue.initSync({ module: bytes });
  } else {
    await glue.default({ module_or_path: wasmUrl });
  }

  return {
    sanitizeHtml(html, profile = "rich-text") {
      return glue.sanitizeHtml(html, profile);
    },
    sanitizeSvg(svg) {
      return glue.sanitizeSvg(svg);
    },
    resizeImage(bytes, options) {
      const quality = options.quality ?? DEFAULT_JPEG_QUALITY;
      // The wasm boundary would silently wrap or truncate these, so check them here.
      assertWholeNumber("maxWidth", options.maxWidth, 1, 0xffff_ffff);
      assertWholeNumber("maxHeight", options.maxHeight, 1, 0xffff_ffff);
      assertWholeNumber("quality", quality, 1, 100);
      return glue.resizeImage(bytes, options.maxWidth, options.maxHeight, options.format, quality);
    },
    imageInfo(bytes) {
      return JSON.parse(glue.imageInfo(bytes)) as ImageInfo;
    },
  };
}

function assertWholeNumber(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a whole number from ${min} to ${max}, got ${value}`);
  }
}
