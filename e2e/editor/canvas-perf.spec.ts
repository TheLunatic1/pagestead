import { type Frame, type Page, test } from "@playwright/test";
import { box, canvas, center, expect, frameOf, handle, open, shot } from "./canvas-helpers.ts";

/**
 * Frame times of the direct-manipulation gestures on a 2,000-node page. Reported, and
 * asserted only against "unusable": a shared machine is not a fair judge of 16 ms.
 */
type Frames = { __frames: number[] };

async function record(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const times: number[] = [];
    let last = 0;
    (window as unknown as Frames).__frames = times;
    const tick = (now: number) => {
      if (last > 0) times.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function measure(
  page: Page,
  frame: Frame,
  name: string,
  path: (t: number) => { x: number; y: number },
): Promise<void> {
  await frame.evaluate(() => {
    (window as unknown as Frames).__frames.length = 0;
  });
  const started = Date.now();
  let i = 0;
  while (Date.now() - started < 2000) {
    const at = path(i++ / 40);
    await page.mouse.move(at.x, at.y);
  }
  const times = await frame.evaluate(() => (window as unknown as Frames).__frames.slice());
  await shot(page, `perf-${name}`);
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
  const result = {
    frames: sorted.length,
    medianMs: Number(at(0.5).toFixed(2)),
    p95Ms: Number(at(0.95).toFixed(2)),
    maxMs: Number(at(1).toFixed(2)),
  };
  console.log(`${name} frame times: ${JSON.stringify(result)}`);
  expect(sorted.length).toBeGreaterThan(30);
  expect(result.medianMs).toBeLessThan(50);
}

test("drag, resize and marquee on a 2,000-node page", async ({ page }) => {
  await open(page, 2000);
  expect(Number(await page.getByTestId("stat-nodes").innerText())).toBeGreaterThanOrEqual(2000);
  const frame = frameOf(page);
  const stage = await box(page.getByTestId("canvas-frame"));
  const view = {
    x: stage.x,
    y: stage.y,
    width: stage.width,
    height: Math.min(stage.height, (page.viewportSize()?.height ?? 900) - stage.y - 50),
  };
  const wander = (t: number) => ({
    x: view.x + view.width * (0.5 + 0.4 * Math.sin(t * 2.1)),
    y: view.y + view.height * (0.5 + 0.42 * Math.sin(t * 1.3)),
  });
  await record(frame);

  // Drag a card over the whole visible page, the auto-scroll edges included.
  const card = canvas(page).locator("section > div").nth(1);
  const from = await box(card);
  await page.mouse.move(from.x + 6, from.y + 6);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 30, { steps: 3 });
  await measure(page, frame, "drag", wander);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  // Resize the same card: every frame rewrites its size in the page's stylesheet.
  await frame.evaluate(() => window.scrollTo(0, 0));
  await card.click({ position: { x: 6, y: 6 } });
  const grip = await center(handle(page, "resize:se"));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await measure(page, frame, "resize", (t) => ({
    x: grip.x + 150 * (0.5 + 0.5 * Math.sin(t * 2.1)),
    y: grip.y + 120 * (0.5 + 0.5 * Math.sin(t * 1.3)),
  }));
  await page.keyboard.press("Escape");
  await page.mouse.up();

  // A marquee over everything in view.
  await frame.evaluate(() => window.scrollTo(0, 0));
  const section = await box(canvas(page).locator("section").first());
  await page.keyboard.down("Shift");
  await page.mouse.move(section.x + 3, section.y + 3);
  await page.mouse.down();
  await page.mouse.move(section.x + 30, section.y + 30, { steps: 3 });
  await measure(page, frame, "marquee", wander);
  await page.mouse.up();
  await page.keyboard.up("Shift");
});
