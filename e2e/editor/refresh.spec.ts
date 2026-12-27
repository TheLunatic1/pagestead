import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

/**
 * Saving a component's file keeps the component's state on the canvas: the Studio build
 * on a real Engine, real bundles, the production React the canvas runs.
 * Needs `vite build` of apps/editor and apps/canvas (skipped when they are missing).
 */
let site: EngineSite | undefined;

test.afterEach(() => {
  site?.stop();
  site = undefined;
});

/** A component with state nobody has to click for: an id made at mount, and a clock. */
const stamp = (options: { label: string; extraHook?: boolean; broken?: boolean }) => `
import { useEffect, useState } from "react";

function useTicks() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTicks((n) => n + 1), 40);
    return () => clearInterval(timer);
  }, []);
  return ticks;
}

export default function Stamp() {
  const [id] = useState(() => Math.random().toString(36).slice(2));
  const ticks = useTicks();
  ${options.extraHook ? "const [extra] = useState(1);" : "const extra = 0;"}
  return (
    <div className="stamp" data-id={id} data-ticks={ticks} data-extra={extra}>
      ${options.label}${options.broken ? "</dvi>" : "</div>"}
  );
}
`;

test("a saved component keeps its state when its hooks did not change", async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  const file = path.join(site.dir, "code", "components", "Stamp.tsx");
  mkdirSync(path.dirname(file), { recursive: true });
  const save = (options: Parameters<typeof stamp>[0]) => writeFileSync(file, stamp(options));
  save({ label: "First words" });
  // The component is on the page from the start: put there in the page file, the way
  // someone working in a code editor would.
  const pageFile = path.join(site.dir, "pages", "index.page.html");
  const html = readFileSync(pageFile, "utf8");
  expect(html).toContain("</main>");
  writeFileSync(pageFile, html.replace("</main>", '<c-stamp data-n="stamp1"></c-stamp></main>'));

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
  await expect(canvas(page).locator("[data-cms-issue]")).toHaveCount(0);

  const shown = canvas(page).locator(".stamp");
  await expect(shown).toHaveText("First words");
  const id = await shown.getAttribute("data-id");
  expect(id).toBeTruthy();
  const ticks = () => shown.getAttribute("data-ticks").then(Number);
  await expect.poll(ticks).toBeGreaterThan(5);

  // New words, same hooks: the same instance goes on, under the new code.
  const before = await ticks();
  save({ label: "Second words" });
  await expect(shown).toHaveText("Second words");
  expect(await shown.getAttribute("data-id")).toBe(id);
  expect(await ticks()).toBeGreaterThanOrEqual(before);
  // Its effect was set up again and still counts; the old one was cleaned up, so the
  // clock runs at one speed, not two.
  const from = await ticks();
  await page.waitForTimeout(400);
  const gained = (await ticks()) - from;
  expect(gained).toBeGreaterThan(2);
  expect(gained).toBeLessThan(16);

  // And again: every save is taken over, not only the first.
  save({ label: "Third words" });
  await expect(shown).toHaveText("Third words");
  expect(await shown.getAttribute("data-id")).toBe(id);

  // One more hook: the old state does not fit the new code, so it starts over. No error.
  save({ label: "Fourth words", extraHook: true });
  await expect(shown).toHaveText("Fourth words");
  await expect(shown).toHaveAttribute("data-extra", "1");
  const second = await shown.getAttribute("data-id");
  expect(second).not.toBe(id);
  await expect(canvas(page).locator("[data-cms-issue]")).toHaveCount(0);

  // A file that does not build shows its card; fixed, the component is back.
  save({ label: "Fifth words", extraHook: true, broken: true });
  await expect(canvas(page).locator("[data-cms-component-error]")).toBeVisible();
  save({ label: "Sixth words", extraHook: true });
  await expect(shown).toHaveText("Sixth words");
  await expect(canvas(page).locator("[data-cms-issue]")).toHaveCount(0);
  await expect.poll(ticks).toBeGreaterThan(2);
  // Nothing of all this went wrong out loud, in the Studio or in the frame.
  expect(errors).toEqual([]);
});
