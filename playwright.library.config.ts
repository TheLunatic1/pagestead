import { defineConfig, devices } from "@playwright/test";

/**
 * The library's own browser tests: every built-in item and template rendered and
 * measured, and the Add panel in the Studio. It has its own port and output folder so
 * it can run beside the main suite.
 *
 *   bunx playwright test -c playwright.library.config.ts
 */
const PORT = 5207;

export default defineConfig({
  testDir: "e2e/editor",
  testMatch: ["library*.spec.ts", "add-panel*.spec.ts"],
  outputDir: `${process.env.LIBRARY_OUT ?? "e2e/.library-out"}/results`,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
  },
  // The render spec reads files and needs no Studio: LIBRARY_NO_STUDIO=1 skips the server.
  webServer: process.env.LIBRARY_NO_STUDIO
    ? undefined
    : {
        command: `bun run --cwd apps/editor dev -- --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
