import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { canvas, openStudio } from "./helpers.ts";

/**
 * Drag performance on a large page. The numbers are reported, not asserted against
 * the 16 ms target: a shared CI machine is not a fair judge, but a regression to
 * "unusable" should still fail.
 */
test("dragging across a 2,000-node page", async ({ page }) => {
  await openStudio(page, { query: "?stress=2000" });
  const nodes = Number(await page.getByTestId("stat-nodes").innerText());
  expect(nodes).toBeGreaterThanOrEqual(2000);
  const frame = page.frames().find((f) => f.url().includes("/_canvas/"))!;
  const stage = (await page.getByTestId("canvas-frame").boundingBox())!;
  const card = canvas(page).locator("section > div").nth(1);
  const from = (await card.boundingBox())!;

  await frame.evaluate(() => {
    const times: number[] = [];
    let last = 0;
    const tick = (now: number) => {
      if (last > 0) times.push(now - last);
      last = now;
      (window as unknown as { __frames: number[] }).__frames = times;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
  await frame.evaluate(() => {
    (window as unknown as { __frames: number[] }).__frames.length = 0;
  });
  const started = Date.now();
  let i = 0;
  while (Date.now() - started < 2000) {
    // A wandering path over the whole visible page, including the auto-scroll edge.
    const t = i++ / 40;
    const x = stage.x + stage.width * (0.5 + 0.4 * Math.sin(t * 2.1));
    const y = stage.y + stage.height * (0.5 + 0.42 * Math.sin(t * 1.3));
    await page.mouse.move(x, y);
  }
  const times = await frame.evaluate(() =>
    (window as unknown as { __frames: number[] }).__frames.slice(),
  );
  await expect(page.getByTestId("stat-fps")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();

  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  const result = {
    nodes,
    frames: sorted.length,
    medianMs: Number(at(0.5).toFixed(2)),
    p95Ms: Number(at(0.95).toFixed(2)),
    maxMs: Number(at(1).toFixed(2)),
  };
  console.log(`drag frame times: ${JSON.stringify(result)}`);
  writeFileSync(
    path.join(import.meta.dirname, "perf-result.json"),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  expect(sorted.length).toBeGreaterThan(30);
  expect(result.medianMs).toBeLessThan(50);
});
