import { execSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { TRAP_FIELD } from "../../packages/doc/src/forms.ts";
import { type ParityServer, startParityServer } from "./server.ts";

/**
 * "What you edit is what ships", measured in pixels. Every fixture page is drawn twice
 * in the same browser: once as the published HTML of `renderPageToHtml`, once by the
 * real canvas app (apps/canvas/dist) inside a sandboxed frame, initialised over the
 * postMessage bridge exactly as the Studio does it. The two must have the same height,
 * the same elements with the same boxes, and fewer than 0.1% differing pixels.
 *
 * Nothing is compared against a stored image: both sides are made in the run.
 */

const root = path.resolve(import.meta.dirname, "../..");
const here = import.meta.dirname;

/** One width inside each default breakpoint: base, tablet (max 991), mobile (max 767). */
const VIEWPORTS = [
  { width: 1280, breakpointId: "base" },
  { width: 900, breakpointId: "tablet" },
  { width: 390, breakpointId: "mobile" },
] as const;
/** The height both documents start at; they are then both grown to the page's full height. */
const START_HEIGHT = 800;
/** The product plan's bar: under 0.1% of pixels may differ. */
const MAX_DIFF_RATIO = 0.001;
/** Per-pixel color tolerance (pixelmatch's YIQ distance and its default), for anti-aliasing only. */
const PIXEL_THRESHOLD = 0.1;
const FONT_FAMILY = "Geist Parity";

/**
 * Fixtures that do not match today, with the cause. Each is run with `test.fail()`: the
 * suite stays honest about the gap, and goes red when the gap is closed and its entry is
 * still here. Key: a fixture id, or "<fixture id>@<width>" for one viewport.
 */
const KNOWN_GAPS: Record<string, string> = {};

// The renderer is TSX for React, which Playwright would compile for its own component
// runner, so fixtures are built by Bun in a process of their own.
const bun = (args: string, cwd = root) =>
  execSync(`bun ${args}`, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const FIXTURES = JSON.parse(bun("e2e/parity/build.ts --list")) as string[];

const artifacts = path.join(root, "test-results", "parity");
let built = "";
let server: ParityServer | undefined;

function newestChange(folder: string): number {
  let newest = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestChange(full));
    else if (!/\.test\.tsx?$/.test(entry.name)) newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
}

/** The canvas build must be of the code as it is now, or the gate tests yesterday's canvas. */
function ensureCanvasBuild(): string {
  const dist = path.join(root, "apps", "canvas", "dist");
  const index = path.join(dist, "index.html");
  const sources = [
    path.join(root, "apps", "canvas", "src"),
    ...["renderer", "css", "doc", "schema", "canvas-protocol"].map((name) =>
      path.join(root, "packages", name, "src"),
    ),
  ];
  const stale =
    !existsSync(index) || Math.max(...sources.map(newestChange)) > statSync(index).mtimeMs;
  if (stale) bun("run build", path.join(root, "apps", "canvas"));
  return dist;
}

test.beforeAll(async () => {
  const canvasDist = ensureCanvasBuild();
  built = mkdtempSync(path.join(tmpdir(), "cms-parity-"));
  bun(`e2e/parity/build.ts "${built}"`);
  mkdirSync(artifacts, { recursive: true });
  server = await startParityServer({
    built,
    canvasDist,
    harness: path.join(here, "harness.html"),
    font: path.join(
      root,
      "apps/editor/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
    ),
  });
});

test.afterAll(async () => {
  await server?.close();
  if (built) rmSync(built, { recursive: true, force: true });
});

test.use({ deviceScaleFactor: 1, viewport: { width: 1280, height: START_HEIGHT } });

/** What harness.html puts on its window. Functions passed to the browser cannot close over a helper. */
interface Harness {
  received: string[];
  start(messages: unknown[], width: number, height: number): void;
  resize(width: number, height: number): void;
}
type HarnessWindow = Window & { parity: Harness };

type Target = Page | Frame;

/** Fonts in, images in and decoded, and a frame drawn since. Fails loudly when one never arrives. */
async function settle(target: Target): Promise<void> {
  await target.evaluate(async (family) => {
    // Named on a timeout, so a failure says which image and why it could not be waited for.
    const waiting = new Set<string>();
    const within = <T>(work: Promise<T>, what: string) =>
      Promise.race([
        work,
        new Promise<never>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  `${what} did not finish${waiting.size > 0 ? `: ${[...waiting].join("; ")}` : ""}`,
                ),
              ),
            15_000,
          ),
        ),
      ]);
    await within(document.fonts.load(`16px "${family}"`), "loading the font");
    await within(document.fonts.ready, "document.fonts.ready");
    if (!document.fonts.check(`16px "${family}"`)) throw new Error(`${family} is not loaded`);
    // What is on screen, as the browser's own lazy loading decides it: the part of an image
    // left after the viewport and every scrolling ancestor have clipped it. A slide waiting
    // beside a slider's first one has a box but no pixel, and its image is not fetched until
    // the slider is scrolled (sooner in a top-level page, which loads a margin ahead; a
    // sandboxed frame gets no margin). Neither side draws it, so neither is waited for.
    const images = [...document.images];
    const onScreen = new Set<Element>();
    if (images.length > 0)
      await within(
        new Promise<void>((done) => {
          const observer = new IntersectionObserver((entries) => {
            for (const entry of entries)
              if (entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)
                onScreen.add(entry.target);
            observer.disconnect();
            done();
          });
          for (const image of images) observer.observe(image);
        }),
        "finding the images on screen",
      );
    await within(
      Promise.all(
        images.map(async (image) => {
          const box = image.getBoundingClientRect();
          if (image.loading === "lazy" && !onScreen.has(image)) return;
          const name = `<img alt="${image.alt}" loading="${image.loading}" src="${image.currentSrc || image.src}"> ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.x)},${Math.round(box.y)}`;
          waiting.add(name);
          if (!image.complete)
            await new Promise((done) => {
              image.addEventListener("load", done, { once: true });
              image.addEventListener("error", done, { once: true });
            });
          if (image.naturalWidth === 0) throw new Error(`image did not load: ${image.alt}`);
          await image.decode();
          waiting.delete(name);
        }),
      ),
      "loading images",
    );
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, FONT_FAMILY);
}

interface Reading {
  /** Height of the whole document. */
  height: number;
  /** How far the document scrolls sideways; the viewport's width when nothing overflows. */
  width: number;
  text: string;
  /** In document order: [tag, display, width, height, x, y]. The first is <body>. */
  elements: [string, string, number, number, number, number][];
}

/**
 * The page as the DOM has it: <body> and everything in it, the same on both sides. The
 * canvas's overlay lives outside <body>.
 */
function read(target: Target): Promise<Reading> {
  return target.evaluate((trap) => {
    // What never stops moving is only moving on the published page; it is compared at rest.
    for (const animation of document.getAnimations())
      if (animation.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY)
        animation.cancel();
    const round = (value: number) => Math.round(value * 100) / 100;
    // The field that catches spam is only in published forms, and takes no room there.
    const isTrap = (element: Element) =>
      element.matches(`form > input[name="${trap}"]:first-child`) &&
      getComputedStyle(element).display === "none";
    const elements = [
      document.body,
      ...[...document.body.querySelectorAll("*")].filter((element) => !isTrap(element)),
    ];
    return {
      height: document.documentElement.scrollHeight,
      width: document.documentElement.scrollWidth,
      text: document.body.textContent ?? "",
      elements: elements.map((element): [string, string, number, number, number, number] => {
        const rect = element.getBoundingClientRect();
        return [
          element.localName,
          getComputedStyle(element).display,
          round(rect.width),
          round(rect.height),
          round(rect.x + window.scrollX),
          round(rect.y + window.scrollY),
        ];
      }),
    };
  }, TRAP_FIELD);
}

function compareDom(published: Reading, canvas: Reading): string[] {
  const problems: string[] = [];
  // The parser moves the line break after </html> of a served file into <body>: not page content.
  const [textP, textC] = [published.text.trimEnd(), canvas.text.trimEnd()];
  if (textP !== textC) {
    let at = 0;
    while (textP[at] === textC[at]) at++;
    const near = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 30), at + 50));
    problems.push(
      `text differs at character ${at}: published ${near(textP)}, canvas ${near(textC)}`,
    );
  }
  if (published.height !== canvas.height)
    problems.push(`page height: published ${published.height}, canvas ${canvas.height}`);
  if (published.width !== canvas.width)
    problems.push(`scrollable width: published ${published.width}, canvas ${canvas.width}`);
  const count = (reading: Reading) => {
    const tags: Record<string, number> = {};
    for (const [tag] of reading.elements) tags[tag] = (tags[tag] ?? 0) + 1;
    return tags;
  };
  const [a, b] = [count(published), count(canvas)];
  for (const tag of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort())
    if (a[tag] !== b[tag])
      problems.push(`<${tag}> count: published ${a[tag] ?? 0}, canvas ${b[tag] ?? 0}`);

  let shown = 0;
  let total = 0;
  const length = Math.min(published.elements.length, canvas.elements.length);
  for (let i = 0; i < length; i++) {
    const [p, c] = [published.elements[i]!, canvas.elements[i]!];
    if (p.every((value, at) => value === c[at])) continue;
    total++;
    if (shown++ < 6)
      problems.push(
        `element ${i}: published <${p[0]}> ${p[1]} ${p[2]}x${p[3]} at ${p[4]},${p[5]}; ` +
          `canvas <${c[0]}> ${c[1]} ${c[2]}x${c[3]} at ${c[4]},${c[5]}`,
      );
  }
  if (total > shown) problems.push(`... and ${total - shown} more elements with a different box`);
  return problems;
}

interface Diff {
  different: number;
  total: number;
  /** Base64 PNG: the published page faded, differing pixels in red. Only when some differ. */
  image: string | null;
}

/**
 * Pixel comparison of two PNGs of equal size, done by the browser so the test needs no
 * image library. The measure is pixelmatch's: distance in YIQ space against a threshold,
 * without its anti-aliasing exemption, so every pixel that differs visibly is counted.
 */
function pixelDiff(page: Page, a: Buffer, b: Buffer): Promise<Diff> {
  return page.evaluate(
    async ({ first, second, threshold }) => {
      const pixels = async (base64: string) => {
        const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
        const bitmap = await createImageBitmap(blob, {
          colorSpaceConversion: "none",
          premultiplyAlpha: "none",
        });
        const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = surface.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [one, two] = [await pixels(first), await pixels(second)];
      if (one.width !== two.width || one.height !== two.height)
        throw new Error(`sizes differ: ${one.width}x${one.height} and ${two.width}x${two.height}`);
      const limit = 35215 * threshold * threshold;
      const out = new ImageData(one.width, one.height);
      let different = 0;
      for (let i = 0; i < one.data.length; i += 4) {
        const dr = one.data[i]! - two.data[i]!;
        const dg = one.data[i + 1]! - two.data[i + 1]!;
        const db = one.data[i + 2]! - two.data[i + 2]!;
        const y = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
        const ci = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
        const cq = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
        const delta = 0.5053 * y * y + 0.299 * ci * ci + 0.1957 * cq * cq;
        if (delta > limit) {
          different++;
          out.data.set([255, 0, 0, 255], i);
        } else {
          const grey =
            255 -
            (255 - (one.data[i]! * 0.299 + one.data[i + 1]! * 0.587 + one.data[i + 2]! * 0.114)) *
              0.25;
          out.data.set([grey, grey, grey, 255], i);
        }
      }
      let image: string | null = null;
      if (different > 0) {
        const surface = new OffscreenCanvas(out.width, out.height);
        surface.getContext("2d")!.putImageData(out, 0, 0);
        const blob = await surface.convertToBlob({ type: "image/png" });
        const url = await new Promise<string>((done) => {
          const reader = new FileReader();
          reader.onload = () => done(String(reader.result));
          reader.readAsDataURL(blob);
        });
        image = url.slice(url.indexOf(",") + 1);
      }
      return { different, total: one.width * one.height, image };
    },
    { first: a.toString("base64"), second: b.toString("base64"), threshold: PIXEL_THRESHOLD },
  );
}

const shot = { animations: "disabled", caret: "hide", scale: "css" } as const;

for (const id of FIXTURES) {
  for (const { width, breakpointId } of VIEWPORTS) {
    test(`${id} at ${width}px: the canvas matches the published page`, async ({
      page,
      context,
    }) => {
      const gap = KNOWN_GAPS[`${id}@${width}`] ?? KNOWN_GAPS[id];
      test.fail(gap !== undefined, gap);
      const { origin } = server!;

      await page.setViewportSize({ width, height: START_HEIGHT });
      await page.goto(`${origin}/published/${id}.html`);

      const host = await context.newPage();
      await host.setViewportSize({ width, height: START_HEIGHT });
      await host.goto(`${origin}/harness.html`);
      const messages = JSON.parse(
        readFileSync(path.join(built, "canvas", `${id}.json`), "utf8"),
      ) as { message: { type: string; breakpointId?: string } }[];
      messages[0]!.message.breakpointId = breakpointId;
      await host.evaluate(
        ([list, w, h]) => (window as unknown as HarnessWindow).parity.start(list, w, h),
        [messages, width, START_HEIGHT] as const,
      );
      await host.frameLocator("iframe").locator("body[data-n]").waitFor({ state: "attached" });
      if (messages.some((entry) => entry.message.type === "components"))
        await host.waitForFunction(() =>
          (window as unknown as HarnessWindow).parity.received.includes("componentsLoaded"),
        );
      const canvas = host.frame({ url: /\/_canvas\/$/ });
      if (!canvas) throw new Error("the canvas frame did not load");
      // The one thing the canvas draws on purpose that a page does not have: room to drop
      // something into an empty slot (apps/canvas/index.html). All else has to match.
      await canvas.evaluate(() => {
        const aid = [...document.head.querySelectorAll("style")].find((style) =>
          style.textContent?.includes(":where([data-slot-empty])"),
        );
        if (!aid) throw new Error("the canvas no longer has the rule for empty slots");
        aid.remove();
      });

      // Both documents are grown to the page's full height, so one viewport-sized capture
      // holds the whole page and both lay out against the same viewport. Images that load
      // lazily only arrive once they are in view, hence settling again after each resize.
      let height = START_HEIGHT;
      for (let pass = 0; ; pass++) {
        await settle(page);
        await settle(canvas);
        const wanted = Math.max((await read(page)).height, (await read(canvas)).height);
        if (wanted === height) break;
        if (pass === 5)
          throw new Error(
            `${id} never settles on a height: it depends on the viewport height and cannot be compared this way`,
          );
        height = wanted;
        await page.setViewportSize({ width, height });
        await host.setViewportSize({ width, height });
        await host.evaluate(([w, h]) => (window as unknown as HarnessWindow).parity.resize(w, h), [
          width,
          height,
        ] as const);
      }

      const published = await read(page);
      const drawn = await read(canvas);
      const problems = compareDom(published, drawn);

      const publishedPng = await page.screenshot(shot);
      const canvasPng = await host.screenshot({ ...shot, clip: { x: 0, y: 0, width, height } });
      const bench = await context.newPage();
      const diff = await pixelDiff(bench, publishedPng, canvasPng);
      const ratio = diff.different / diff.total;
      const percent = `${(ratio * 100).toFixed(4)}%`;
      if (ratio >= MAX_DIFF_RATIO)
        problems.push(`${diff.different} of ${diff.total} pixels differ (${percent})`);

      // Another Playwright run on this checkout empties test-results when it starts.
      mkdirSync(artifacts, { recursive: true });
      appendFileSync(
        path.join(artifacts, "results.jsonl"),
        `${JSON.stringify({ id, width, height, percent: ratio * 100, problems: problems.length })}\n`,
      );
      if (problems.length > 0) {
        const file = (kind: string) => path.join(artifacts, `${id}-${width}-${kind}.png`);
        writeFileSync(file("published"), publishedPng);
        writeFileSync(file("canvas"), canvasPng);
        if (diff.image) writeFileSync(file("diff"), Buffer.from(diff.image, "base64"));
      }
      expect(
        problems,
        `${id} at ${width}px: ${percent} of pixels differ; images in test-results/parity/`,
      ).toEqual([]);
    });
  }
}
