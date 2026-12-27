import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { canvas, centerOf, drag, settled } from "./helpers.ts";

/**
 * React code components, end to end: the Studio build served by a real Engine on a
 * copy of the components demo starter. One Engine and one signed-in page for the whole
 * file; the steps build on each other.
 * Needs `vite build` of apps/editor and apps/canvas (skipped when they are missing).
 */
const root = path.resolve(import.meta.dirname, "../..");
const built = (app: string) => {
  try {
    readFileSync(path.join(root, "apps", app, "dist", "index.html"));
    return true;
  } catch {
    return false;
  }
};
const ready = built("editor") && built("canvas");

let engine: ChildProcess | undefined;
let siteDir = "";
let siteUrl = "";
let page: Page;

const pageFile = () => readFileSync(path.join(siteDir, "pages", "index.page.html"), "utf8");
const counterFile = () => path.join(siteDir, "code", "components", "Counter.tsx");
const counters = () => canvas(page).locator(".counter");

async function canvasFrame(): Promise<Frame> {
  const handle = await page.getByTestId("canvas-frame").elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error("the canvas frame is missing");
  return frame;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  test.skip(!ready, "build apps/editor and apps/canvas first");
  siteDir = mkdtempSync(path.join(tmpdir(), "cms-e2e-components-"));
  cpSync(path.join(root, "templates", "components-demo"), siteDir, { recursive: true });
  const child = spawn(`bun apps/engine/src/main.ts dev "${siteDir}" --port 0`, {
    cwd: root,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  engine = child;
  const studioUrl = await new Promise<string>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`engine did not start:\n${output}`)), 30_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Studio\s+(http\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]!);
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("exit", (code) => reject(new Error(`engine exited (${code}):\n${output}`)));
  });
  siteUrl = new URL(studioUrl).origin;

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  page = await context.newPage();
  await page.goto(studioUrl);
  await expect(page).toHaveURL(/\/_studio\//);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});

test.afterAll(async () => {
  await page?.context().close();
  // On Windows bun is a shim started through a shell: end the whole process tree.
  if (engine?.pid && process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(engine.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // Already gone.
    }
  } else engine?.kill();
  try {
    // The Engine's database file stays locked for a moment after the process ends.
    if (siteDir) rmSync(siteDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  } catch {
    // A leftover temp folder is not a test failure.
  }
});

test("the site's components are drawn on the canvas", async () => {
  await expect(counters()).toHaveCount(1);
  await expect(counters().first()).toContainText("Clicks: 0");
  await expect(counters().first().locator("button")).toHaveText("Add 1");
  const card = canvas(page).locator(".card");
  await expect(card.locator("h2")).toHaveText("A card");
  // The paragraph inside the card is an ordinary page element, placed where `children` is.
  await expect(card.locator(".card-body p[data-n]")).toHaveCount(1);
  await expect(canvas(page).locator("[data-cms-issue]")).toHaveCount(0);
});

test("a component is dragged in from the Add panel", async () => {
  await page.getByRole("tab", { name: "Code" }).click();
  await expect(page.getByTestId("add-code-c-card")).toBeVisible();
  // (A box of an element in the frame is already in the coordinates of the page.)
  const heading = await centerOf(canvas(page).locator("h1").first());
  await drag(page, await centerOf(page.getByTestId("add-code-c-counter")), heading);
  await expect(counters()).toHaveCount(2);
  await settled(page);
  await expect.poll(() => pageFile().match(/<c-counter/g)?.length, { timeout: 15_000 }).toBe(2);
});

test("an element dropped on a component with children becomes its child", async () => {
  await page.getByRole("tab", { name: "Elements" }).click();
  const body = canvas(page).locator(".card .card-body");
  const inside = await centerOf(body.locator("p[data-n]").first());
  await drag(page, await centerOf(page.getByTestId("add-heading")), inside);
  await expect(body.locator("[data-n]")).toHaveCount(2);
  await settled(page);
  await expect
    .poll(() => /<c-card[^>]*>[\s\S]*<h[1-6][\s\S]*<\/c-card>/.test(pageFile()), {
      timeout: 15_000,
    })
    .toBe(true);
});

test("a prop changed in the Inspector changes the canvas and the page file", async () => {
  const counter = canvas(page).locator(".counter", { hasText: "Clicks" }).first();
  await counter.locator("span").first().click();
  const label = page.getByTestId("prop-label");
  await expect(label).toHaveValue("Clicks");
  await label.fill("Votes");
  await label.press("Enter");
  await expect(canvas(page).locator(".counter", { hasText: "Votes: 0" })).toHaveCount(1);

  const step = page.getByTestId("prop-step");
  await step.fill("5");
  await step.press("Enter");
  await expect(canvas(page).locator(".counter", { hasText: "Votes" }).locator("button")).toHaveText(
    "Add 5",
  );
  await settled(page);
  await expect.poll(pageFile, { timeout: 15_000 }).toContain('label="Votes"');
  await expect.poll(pageFile, { timeout: 15_000 }).toMatch(/data-props='[^']*"step":5/);
});

test("a component file edited on disk updates the canvas in place, quickly", async () => {
  const frame = await canvasFrame();
  const inspected = await page.getByTestId("inspector").getAttribute("data-node");
  expect(inspected).toBeTruthy();
  // Anything on the frame's window dies with a reload: this is how one would show.
  await frame.evaluate(() => {
    (window as unknown as { marker?: string }).marker = "still here";
  });

  const original = readFileSync(counterFile(), "utf8");
  const times: number[] = [];
  let source = original;
  for (const word of ["Plus", "More", "Raise"]) {
    // Resolves inside the frame, with the frame's clock, the moment the text is there.
    const seen = frame.evaluate(
      (text) =>
        new Promise<number>((resolve) => {
          const shown = () =>
            [...document.querySelectorAll(".counter button")].some((button) =>
              button.textContent?.startsWith(text),
            );
          if (shown()) return resolve(Date.now());
          const observer = new MutationObserver(() => {
            if (!shown()) return;
            observer.disconnect();
            resolve(Date.now());
          });
          observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        }),
      word,
    );
    source = source.replace(/>\s*\w+ \{step\}/, `>${word} {step}`);
    expect(source).toContain(`${word} {step}`);
    await page.waitForTimeout(400);
    const saved = Date.now();
    writeFileSync(counterFile(), source);
    times.push((await seen) - saved);
  }
  await expect(counters().first().locator("button")).toContainText("Raise");
  times.sort((a, b) => a - b);
  console.log(
    `component save -> canvas shows it: median ${times[1]} ms, all ${times.join(", ")} ms`,
  );
  expect(times[1]).toBeLessThan(300);

  expect(await frame.evaluate(() => (window as unknown as { marker?: string }).marker)).toBe(
    "still here",
  );
  // The selection, and so the Inspector, did not move either.
  await expect(page.getByTestId("inspector")).toHaveAttribute("data-node", inspected!);
  await expect(page.getByTestId("prop-label")).toHaveValue("Votes");
  await expect(canvas(page).locator(".counter", { hasText: "Votes: 0" })).toHaveCount(1);
});

test("a file that does not build shows a card with file and line, and recovers", async () => {
  const good = readFileSync(counterFile(), "utf8");
  const lines = good.split("\n");
  const at = lines.findIndex((line) => line.includes("<output>"));
  expect(at).toBeGreaterThan(0);
  lines[at] = lines[at]!.replace("</output>", "</outpt>");
  writeFileSync(counterFile(), lines.join("\n"));

  const cards = canvas(page).locator("[data-cms-component-error]");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("Counter does not build");
  await expect(cards.first()).toContainText(`code/components/Counter.tsx:${at + 1}`);
  // The other component is not affected, and the Studio says what is wrong too.
  await expect(canvas(page).locator(".card > h2")).toHaveText("A card");
  await expect(page.getByTestId("component-error")).toContainText("Counter.tsx");

  writeFileSync(counterFile(), good);
  await expect(cards).toHaveCount(0);
  await expect(counters()).toHaveCount(2);
  await expect(canvas(page).locator(".counter", { hasText: "Votes: 0" })).toHaveCount(1);
});

test("the published page: rendered on the server, interactive after hydration", async () => {
  const html = await (await page.request.get(`${siteUrl}/`)).text();
  expect(html).toMatch(/Votes(<!-- -->)?: <output>0<\/output>/);
  expect(html.match(/<script/g)).toHaveLength(1);
  expect(html).toMatch(/<script type="module" src="\/_code\/islands-[0-9a-f]+\.js"><\/script>/);

  const preview = await page.context().newPage();
  const complaints: string[] = [];
  preview.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") complaints.push(message.text());
  });
  preview.on("pageerror", (error) => complaints.push(String(error)));
  const scripts: string[] = [];
  preview.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
  });
  await preview.goto(`${siteUrl}/`);
  const votes = preview.locator(".counter", { hasText: "Votes" });
  await expect(votes.locator("output")).toHaveText("0");
  // Clicking before hydration does nothing, so keep clicking until the count moves.
  await expect(async () => {
    await votes.locator("button").click();
    expect(Number(await votes.locator("output").innerText())).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });
  const count = Number(await votes.locator("output").innerText());
  expect(count % 5).toBe(0);
  await votes.locator("button").click();
  await expect(votes.locator("output")).toHaveText(String(count + 5));
  // The other counter has its own state, and the card kept its server-rendered child.
  await expect(preview.locator(".counter", { hasText: "Clicks" }).locator("output")).toHaveText(
    "0",
  );
  await expect(preview.locator(".card .card-body p")).toHaveCount(1);

  expect(complaints).toEqual([]);
  // Each script file is fetched once; React is in exactly one of them.
  expect(new Set(scripts).size).toBe(scripts.length);
  expect(scripts.filter((name) => name.startsWith("/_code/runtime-"))).toHaveLength(1);
  await preview.close();
});
