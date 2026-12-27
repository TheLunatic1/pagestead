import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, open, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_MEDIA_BYTES, sniffImage, storedMediaName } from "./media.ts";
import { cleanup, isolateGit, startEngine, type TestEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const SCOPED = { readonlyToken: "reader-token", agentToken: "agent-token" };
type Bytes = Uint8Array<ArrayBuffer>;
const bytesOf = (base64: string): Bytes => new Uint8Array(Buffer.from(base64, "base64"));

// Real files, 4 by 4 pixels of one red, written by an image library in each format.
const PNG = bytesOf(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAE0lEQVR4nGM8oaHBAANMcBZeDgA4VAEgH8AvGgAAAABJRU5ErkJggg==",
);
const JPEG = bytesOf(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDGooorgPrj/9k=",
);
const WEBP = bytesOf("UklGRh4AAABXRUJQVlA4TBEAAAAvA8AAAAdQlCIXpf+BiOh/AAA=");
const GIF = bytesOf("R0lGODdhBAAEAIEAAMgoKAAAAAAAAAAAACwAAAAABAAEAAAICQABCBxIsCCAgAA7");
const AVIF = bytesOf(
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJwAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAABAAAAAQAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAL21kYXQSAAoIGAR9ogIaDQgyGRlHh4Yhh5555oAAAJBAyRxhR8apjLrwEZA=",
);
const SVG = new TextEncoder().encode(
  `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" onload="alert(1)">
  <script>alert(document.cookie)</script>
  <a href="javascript:alert(1)"><rect width="4" height="4" fill="#c82828" onclick="alert(1)"/></a>
  <image href="https://tracker.example/pixel.png" width="1" height="1"/>
  <foreignObject><iframe src="https://evil.example"></iframe></foreignObject>
</svg>`,
);

/** The first bytes of the program running this test: a real executable on every platform. */
async function executable(): Promise<Bytes> {
  const file = await open(process.execPath, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, 0);
    return new Uint8Array(buffer.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}

const upload = (engine: TestEngine, name: string, bytes: Bytes, token?: string) =>
  engine.api(`/_api/media/upload?name=${encodeURIComponent(name)}`, {
    method: "POST",
    // Deliberately wrong: the claimed type is never what decides.
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
    ...(token === undefined ? {} : { token }),
  });

const uploadsOf = (dir: string) => join(dir, "public", "uploads");

test("upload: each image format is known by its bytes and stored with its own extension", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  const cases: [name: string, bytes: Bytes, stored: string, type: string][] = [
    ["Team Photo.PNG", PNG, "team-photo.png", "image/png"],
    ["portrait.jpeg", JPEG, "portrait.jpg", "image/jpeg"],
    ["banner.webp", WEBP, "banner.webp", "image/webp"],
    ["spinner.gif", GIF, "spinner.gif", "image/gif"],
    ["hero.avif", AVIF, "hero.avif", "image/avif"],
    // The name lies; the bytes do not.
    ["really-a-jpeg.png", JPEG, "really-a-jpeg.jpg", "image/jpeg"],
    ["no extension", WEBP, "no-extension.webp", "image/webp"],
  ];
  for (const [name, bytes, stored, type] of cases) {
    const response = await upload(engine, name, bytes, "agent-token");
    expect(response.status, name).toBe(200);
    const { file } = await json(response);
    expect(file).toMatchObject({
      name: stored,
      url: `/uploads/${stored}`,
      type,
      bytes: bytes.byteLength,
    });
    expect(new Uint8Array(await readFile(join(uploadsOf(dir), stored)))).toEqual(bytes);
    // The site serves it where the answer says, as what it is.
    const served = await fetch(`${engine.url}${file.url}`);
    expect(served.status, name).toBe(200);
    expect(served.headers.get("content-type"), name).toBe(type);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes);
  }
  // Nothing was written anywhere else, and no temporary file is left.
  expect((await readdir(uploadsOf(dir))).sort()).toEqual(cases.map((c) => c[2]).sort());
});

test("upload: an SVG is stored sanitized, never as it came", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const response = await upload(engine, "logo.svg", SVG);
  expect(response.status).toBe(200);
  const { file } = await json(response);
  expect(file).toMatchObject({ name: "logo.svg", url: "/uploads/logo.svg", type: "image/svg+xml" });
  const stored = await readFile(join(uploadsOf(dir), "logo.svg"), "utf8");
  expect(stored).toBe(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">\n  \n  ' +
      '<rect width="4" height="4" fill="#c82828"></rect>\n  ' +
      '<image width="1" height="1"></image>\n  \n</svg>\n',
  );
  expect(file.bytes).toBe(Buffer.byteLength(stored));
  const served = await fetch(`${engine.url}/uploads/logo.svg`);
  expect(served.headers.get("content-type")).toBe("image/svg+xml");
  expect(await served.text()).toBe(stored);

  // Markup that only claims to be an SVG is refused, and so is an SVG too large to check.
  for (const [name, text] of [
    ["page.svg", "<!DOCTYPE html><html><body><script>alert(1)</script></body></html>"],
    ["empty.svg", '<?xml version="1.0"?><root/>'],
    ["text.svg", "just some words about <svg> images"],
  ] as const) {
    const refused = await upload(engine, name, new TextEncoder().encode(text));
    expect(refused.status, name).toBe(415);
  }
  const padded = new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg"><!--${"x".repeat(2 * 1024 * 1024)}--></svg>`,
  );
  const big = await upload(engine, "big.svg", padded);
  expect(big.status).toBe(415);
  expect((await readdir(uploadsOf(dir))).sort()).toEqual(["logo.svg"]);
});

test("upload: what is not an image is refused whatever it is called", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const program = await executable();
  expect(program.byteLength).toBeGreaterThan(1024);
  const refused: [name: string, bytes: Bytes][] = [
    ["holiday.png", program],
    ["holiday.jpg", program],
    ["holiday.svg", program],
    ["notes.png", new TextEncoder().encode("hello")],
    ["page.png", new TextEncoder().encode("<html><script>alert(1)</script></html>")],
    // An ISO media file that is not AVIF (an MP4's first box).
    ["clip.avif", bytesOf("AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=")],
    // A RIFF file that is not WebP.
    ["sound.webp", new TextEncoder().encode("RIFF\x24\x00\x00\x00WAVEfmt ")],
  ];
  for (const [name, bytes] of refused) {
    const response = await upload(engine, name, bytes);
    expect(response.status, name).toBe(415);
    expect((await json(response)).error.code, name).toBe("unsupported_type");
  }
  const empty = await upload(engine, "nothing.png", new Uint8Array());
  expect(empty.status).toBe(400);
  // Refusals leave no folder and no file behind.
  expect(await readdir(join(dir, "public")).catch(() => [])).not.toContain("uploads");
});

test("upload: an oversized file is refused, at the route's own limit and not the API's", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const sized = (length: number) => {
    const bytes = new Uint8Array(length);
    bytes.set(PNG);
    return bytes;
  };
  // Well above the 2 MB the JSON routes allow: accepted.
  const large = await upload(engine, "large.png", sized(6 * 1024 * 1024));
  expect(large.status).toBe(200);
  expect((await json(large)).file.bytes).toBe(6 * 1024 * 1024);
  const exact = await upload(engine, "exact.png", sized(MAX_MEDIA_BYTES));
  expect(exact.status).toBe(200);

  const over = await upload(engine, "over.png", sized(MAX_MEDIA_BYTES + 1));
  expect(over.status).toBe(413);
  expect((await json(over)).error.code).toBe("too_large");
  expect((await readdir(uploadsOf(dir))).sort()).toEqual(["exact.png", "large.png"]);

  // The font route has the same room, so its own 10 MB limit is the one that answers.
  const font = (length: number) =>
    engine.api("/_api/fonts/upload?name=big.ttf", { method: "POST", body: new Uint8Array(length) });
  const notAFont = await font(6 * 1024 * 1024);
  expect(notAFont.status).toBe(400);
  expect((await json(notAFont)).error.code).toBe("invalid_font");
  expect((await font(MAX_MEDIA_BYTES + 1)).status).toBe(413);

  // Every other API route keeps the small limit.
  const command = await engine.api("/_api/commands/page.create", {
    method: "POST",
    body: JSON.stringify({ path: "/big", title: "x".repeat(3 * 1024 * 1024) }),
  });
  expect(command.status).toBe(413);
  // And so does a route that merely looks like an upload.
  const lookalike = await engine.api("/_api/media/upload/extra", {
    method: "POST",
    body: sized(3 * 1024 * 1024),
  });
  expect(lookalike.status).toBe(413);
});

test("upload: the stored name is safe, unique, and never leaves public/uploads", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir);
  const stored = async (name: string, bytes: Bytes) =>
    (await json(await upload(engine, name, bytes))).file.name as string;

  expect(await stored("..\\..\\..\\Windows\\System32\\evil.png", PNG)).toBe("evil.png");
  expect(await stored("../../../cms.config.json", WEBP)).toBe("cms.config.webp");
  expect(await stored("/etc/passwd", GIF)).toBe("passwd.gif");
  expect(await stored("C:\\Users\\Me\\Pictures\\Été à la plage (1).JPG", JPEG)).toBe(
    "ete-a-la-plage-1.jpg",
  );
  expect(await stored(".htaccess", PNG)).toBe("htaccess.png");
  expect(await stored("con.png", PNG)).toBe("image-con.png");
  expect(await stored("", PNG)).toBe("image.png");
  // No usable character at all: the same fallback name, and so the same file.
  expect(await stored("日本語.png", PNG)).toBe("image.png");
  expect(await stored("日本語.png", GIF)).toBe("image.gif");
  expect(await stored(`${"a".repeat(300)}.png`, PNG)).toBe(`${"a".repeat(80)}.png`);
  expect(await stored("a\0b%00c%2e%2e%2f.png", PNG)).toBe("a-b-00c-2e-2e-2f.png");

  // The same bytes under the same name are one file; other bytes get a number.
  expect(await stored("evil.png", PNG)).toBe("evil.png");
  expect(await stored("evil.jpg", JPEG)).toBe("evil.jpg");
  const other = new Uint8Array([...PNG, 0]);
  expect(await stored("evil.png", other)).toBe("evil-2.png");
  expect(await stored("evil.png", other)).toBe("evil-2.png");
  expect(new Uint8Array(await readFile(join(uploadsOf(dir), "evil.png")))).toEqual(PNG);

  // Only the uploads folder gained files; the site's own files are as they were.
  expect(JSON.parse(await readFile(join(dir, "cms.config.json"), "utf8"))).toBeObject();
  for (const name of await readdir(uploadsOf(dir))) expect(name).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
  expect(await readdir(join(dir, "public"))).toEqual(["uploads"]);
});

test("upload: a public/uploads that is a link out of the site is not written through", async () => {
  const dir = await tempDir();
  const outside = await tempDir("outside");
  await mkdir(join(dir, "public"), { recursive: true });
  // A junction needs no privilege on Windows; elsewhere it is an ordinary symlink.
  await symlink(outside, uploadsOf(dir), process.platform === "win32" ? "junction" : "dir");
  const engine = await startEngine(dir);
  const response = await upload(engine, "photo.png", PNG);
  expect(response.status).toBe(409);
  expect((await json(response)).error.code).toBe("folder_outside_site");
  expect(await readdir(outside)).toEqual([]);
  expect((await engine.api("/_api/media")).status).toBe(409);
  expect((await engine.api("/_api/media/files/photo.png", { method: "DELETE" })).status).toBe(409);
  await rm(uploadsOf(dir), { recursive: true, force: true });
});

test("media: list and delete, with the permissions of the fonts routes", async () => {
  const dir = await tempDir();
  const engine = await startEngine(dir, { auth: SCOPED });
  expect(await json(await engine.api("/_api/media", { token: "reader-token" }))).toEqual({
    files: [],
  });

  // Looking is open to a reader; adding and removing need design.write.
  expect((await upload(engine, "a.png", PNG, "reader-token")).status).toBe(403);
  expect((await upload(engine, "a.png", PNG, null as never)).status).toBe(401);
  expect(await readdir(join(dir, "public")).catch(() => [])).toEqual([]);

  await upload(engine, "first.png", PNG, "agent-token");
  await upload(engine, "second.webp", WEBP);
  // By hand, beside the uploads: listed when it is an image by name, skipped otherwise.
  await writeFile(join(uploadsOf(dir), "notes.txt"), "not an image");
  await writeFile(join(uploadsOf(dir), ".hidden.png"), PNG);
  await mkdir(join(uploadsOf(dir), "folder.png"));

  const { files } = await json(await engine.api("/_api/media", { token: "reader-token" }));
  expect(files.map((file: { name: string }) => file.name).sort()).toEqual([
    "first.png",
    "second.webp",
  ]);
  const first = files.find((file: { name: string }) => file.name === "first.png");
  expect(first).toMatchObject({ url: "/uploads/first.png", type: "image/png", bytes: PNG.length });
  expect(typeof first.modified).toBe("number");

  const remove = (file: string, token?: string) =>
    engine.api(`/_api/media/files/${file}`, {
      method: "DELETE",
      ...(token === undefined ? {} : { token }),
    });
  expect((await remove("first.png", "reader-token")).status).toBe(403);
  for (const name of [
    "..%2F..%2Fcms.config.json",
    "notes.txt",
    ".hidden.png",
    "FIRST.PNG",
    "a b.png",
  ])
    expect((await remove(name)).status, name).toBe(400);
  expect((await remove("missing.png")).status).toBe(404);
  expect(await json(await remove("first.png", "agent-token"))).toEqual({ removed: true });
  expect((await remove("first.png")).status).toBe(404);
  expect((await readdir(uploadsOf(dir))).sort()).toEqual([
    ".hidden.png",
    "folder.png",
    "notes.txt",
    "second.webp",
  ]);
  expect(JSON.parse(await readFile(join(dir, "cms.config.json"), "utf8"))).toBeObject();
});

test("sniffImage and storedMediaName on their own", () => {
  expect(sniffImage(PNG)).toBe("png");
  expect(sniffImage(JPEG)).toBe("jpeg");
  expect(sniffImage(WEBP)).toBe("webp");
  expect(sniffImage(GIF)).toBe("gif");
  expect(sniffImage(AVIF)).toBe("avif");
  expect(sniffImage(SVG)).toBe("svg");
  expect(sniffImage(new Uint8Array())).toBeUndefined();
  expect(sniffImage(PNG.subarray(0, 4))).toBeUndefined();
  expect(sniffImage(new TextEncoder().encode("MZ\x90\x00"))).toBeUndefined();
  expect(storedMediaName("Photo.JPEG", "jpeg")).toBe("photo.jpg");
  expect(storedMediaName("Photo.JPEG", "jpeg", 3)).toBe("photo-3.jpg");
});
