import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  IMAGE_PATH,
  imageWidths,
  readImageCopy,
  type SiteImage,
  UPLOADS_URL,
} from "@pagestead/doc";
import type { Bytes } from "./components/index.ts";
import { MEDIA_DIR } from "./media.ts";

/**
 * The smaller copies of the photos in a site's `public/uploads`, in WebP. Each is made the
 * first time somebody asks for it and kept in `.cms/img`, which can be deleted at any time.
 *
 * Only what a page can name is ever made: files that are in the folder, in the few widths
 * there are. The work is done by Bun's own codecs on another thread, one image at a time,
 * so a page full of photos does not hold up the server.
 */

/** How long the folder is taken to be as it was, in milliseconds. */
const FRESH_MS = 2000;
/** Larger ones are served as they are: decoding takes four bytes for each pixel. */
const MAX_PIXELS = 100_000_000;
const PHOTO = /^[a-z0-9][a-z0-9._-]*\.(jpe?g|png|webp)$/;
const HEAD_BYTES = 64 * 1024;

interface Known extends SiteImage {
  stamp: string;
  /** False for what must be served as it is: animations, and what could not be read. */
  resizable: boolean;
}

/** Whether the first bytes are those of an animated PNG or WebP, whose copies would stand still. */
export function isAnimated(head: Uint8Array): boolean {
  const text = Buffer.from(head.buffer, head.byteOffset, head.byteLength).toString("latin1");
  if (text.startsWith("RIFF") && text.slice(8, 16) === "WEBPVP8X") return (head[20]! & 2) !== 0;
  const frames = text.indexOf("acTL");
  const data = text.indexOf("IDAT");
  return text.startsWith("\x89PNG") && frames !== -1 && (data === -1 || frames < data);
}

/** The photos of a site at one moment. The same object for as long as nothing changed. */
export type ImageSet = ReadonlyMap<string, SiteImage>;
export const NO_IMAGES: ImageSet = new Map();

export class SiteImages {
  private known = new Map<string, Known>();
  private set: ImageSet = NO_IMAGES;
  private readAt = 0;
  private reading: Promise<void> | undefined;
  private readonly making = new Map<string, Promise<Bytes | undefined>>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly folder: string;
  private readonly cms: string;

  constructor(siteDir: string, cacheDir = join(siteDir, ".cms")) {
    this.folder = join(siteDir, ...MEDIA_DIR.split("/"));
    this.cms = cacheDir;
  }

  /** What a page may use in `srcset`, by address. */
  async current(): Promise<ImageSet> {
    if (Date.now() - this.readAt > FRESH_MS) {
      this.reading ??= this.read().finally(() => {
        this.reading = undefined;
        this.readAt = Date.now();
      });
      await this.reading;
    }
    return this.set;
  }

  private async read(): Promise<void> {
    const names = (await readdir(this.folder).catch(() => [])).filter((name) => PHOTO.test(name));
    const next = new Map<string, Known>();
    let changed = names.length !== this.known.size;
    for (const name of names.sort()) {
      const file = join(this.folder, name);
      const info = await stat(file).catch(() => undefined);
      if (!info?.isFile()) continue;
      const stamp = `${info.size}-${Math.round(info.mtimeMs)}`;
      const before = this.known.get(name);
      if (before?.stamp === stamp) {
        next.set(name, before);
        continue;
      }
      changed = true;
      next.set(name, { stamp, ...(await measure(file)) });
    }
    this.known = next;
    if (!changed) return;
    this.set = new Map(
      [...next]
        .filter(([, { resizable }]) => resizable)
        .map(([name, { width, height }]) => [`${UPLOADS_URL}${name}`, { width, height }]),
    );
  }

  /** The copy at `/_img/<width>/<name>.webp`; nothing when no page could have named it. */
  async copy(path: string): Promise<Bytes | undefined> {
    const wanted = readImageCopy(path);
    if (!wanted) return undefined;
    await this.current();
    const image = this.known.get(wanted.name);
    if (!image?.resizable || !imageWidths(image).includes(wanted.width)) return undefined;
    const key = `${wanted.width}-${image.stamp}-${wanted.name}.webp`;
    let made = this.making.get(key);
    if (!made) {
      made = this.make(wanted.name, image, wanted.width).finally(() => this.making.delete(key));
      this.making.set(key, made);
    }
    return made;
  }

  private async make(name: string, image: SiteImage, width: number): Promise<Bytes | undefined> {
    const source = await readFile(join(this.folder, name)).catch(() => undefined);
    if (!source) return undefined;
    // Named by what the image is, so that a build elsewhere finds what was made here.
    const hash = new Bun.CryptoHasher("sha256").update(source).digest("hex").slice(0, 24);
    const kept = join(this.cms, "img", `${hash}-${width}.webp`);
    const before = await readFile(kept).catch(() => undefined);
    if (before) return before;
    const work = this.queue.then(() =>
      new Bun.Image(source, { maxPixels: MAX_PIXELS })
        .resize(width, Math.max(1, Math.round((width * image.height) / image.width)))
        // Drawings and screenshots are what PNG is used for, and they show the loss first.
        .webp({ quality: name.endsWith(".png") ? 90 : 80 })
        .bytes()
        .then((made) => new Uint8Array(made)),
    );
    this.queue = work.catch(() => undefined);
    const bytes = await work.catch(() => undefined);
    // Damaged further in than its first bytes: browsers show what they can of the file itself.
    if (!bytes) return source;
    // A build of a fresh clone leaves nothing behind in the site; an open site has the folder.
    if (await stat(this.cms).catch(() => undefined)) await this.keep(kept, bytes);
    return bytes;
  }

  private async keep(file: string, bytes: Bytes): Promise<void> {
    const partial = `${file}.${crypto.randomUUID()}.part`;
    try {
      await mkdir(join(this.cms, "img"), { recursive: true });
      await writeFile(partial, bytes);
      await rename(partial, file);
    } catch {
      // A disk that is full or read-only only means the copy is made again.
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}

async function measure(file: string): Promise<Omit<Known, "stamp">> {
  try {
    const head = await Bun.file(file).slice(0, HEAD_BYTES).bytes();
    const { width, height } = await new Bun.Image(file).metadata();
    return { width, height, resizable: !isAnimated(head) && width * height <= MAX_PIXELS };
  } catch {
    return { width: 0, height: 0, resizable: false };
  }
}

const NAMED = new RegExp(`${IMAGE_PATH}[1-9][0-9]*/[a-z0-9][a-z0-9._-]*\\.webp`, "g");

/** Every copy the pages name, for a build to write. */
export function namedCopies(html: string): string[] {
  return html.match(NAMED) ?? [];
}
