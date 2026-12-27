import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { canvas, centerOf, drag } from "./helpers.ts";

/**
 * The Studio build served by a real Engine: sign in with the one-time link, drag a
 * section onto the page, and find it in the site's page file on disk.
 * Needs `vite build` of apps/editor and apps/canvas (skipped when they are missing).
 */
const root = path.resolve(import.meta.dirname, "../..");
let engine: ChildProcess | undefined;
let siteDir = "";

test.afterAll(() => {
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

test("a section dragged in the Studio is written to the site's page file", async ({ page }) => {
  const built = (app: string) => {
    try {
      readFileSync(path.join(root, "apps", app, "dist", "index.html"));
      return true;
    } catch {
      return false;
    }
  };
  test.skip(!built("editor") || !built("canvas"), "build apps/editor and apps/canvas first");

  siteDir = mkdtempSync(path.join(tmpdir(), "cms-e2e-"));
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

  await page.goto(studioUrl);
  await expect(page).toHaveURL(/\/_studio\//);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");

  await page.getByRole("tab", { name: "Sections" }).click();
  const headings = await canvas(page).locator("h1").count();
  const stage = (await page.getByTestId("canvas-frame").boundingBox())!;
  await drag(page, await centerOf(page.getByTestId("add-hero-split")), {
    x: stage.x + stage.width / 2,
    y: stage.y + stage.height / 2,
  });
  await expect(canvas(page).locator("h1")).toHaveCount(headings + 1);
  await expect(page.getByTestId("stat-pending")).toHaveText("0");
  const text = (await canvas(page).locator("h1").last().innerText()).replace(/\s+/g, " ").trim();
  expect(text.length).toBeGreaterThan(5);

  const file = path.join(siteDir, "pages", "index.page.html");
  await expect
    .poll(() => readFileSync(file, "utf8").replace(/\s+/g, " "), { timeout: 15_000 })
    .toContain(text.slice(0, 20));
});
