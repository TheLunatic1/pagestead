import { defineConfig, devices } from "@playwright/test";

// E2E_PORT gives a run a server of its own beside another run on the same machine.
const PORT = Number(process.env.E2E_PORT ?? 5199);

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
  },
  // One folder per project: Playwright empties the output folder of every project it is
  // about to run, so with a shared one a run of either project deleted the other's
  // results. test-results/canvas-shots (e2e/editor/canvas-helpers.ts) is in neither and
  // is never emptied. test-results/parity is also where the parity spec writes its
  // results.jsonl and failure images: emptied when a parity run starts, before the spec
  // writes anything, and no longer by a chromium run.
  projects: [
    {
      name: "chromium",
      testIgnore: "parity/**",
      outputDir: "test-results/chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 } },
    },
    // Canvas against published page, pixel for pixel. It serves its own pages and needs
    // neither the Studio nor an Engine; one device pixel per CSS pixel keeps the diff exact.
    {
      name: "parity",
      testMatch: "parity/**/*.spec.ts",
      outputDir: "test-results/parity",
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 1,
        // Subpixel (LCD) text is only used on opaque layers, and a top-level page and a
        // framed one are split into layers differently (a fixed, rounded element gets its
        // own in one and not the other). Greyscale text everywhere removes that artefact
        // of the browser's compositor without touching layout or anything the product draws.
        launchOptions: { args: ["--disable-lcd-text"] },
      },
    },
  ],
  // The Studio with the in-page demo transport: no backend needed.
  webServer: {
    command: `bun run --cwd apps/editor dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
