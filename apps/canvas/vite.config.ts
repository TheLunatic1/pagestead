import { defineConfig } from "vite";

/**
 * The Engine serves this build at /_canvas/ with `Content-Security-Policy: sandbox
 * allow-scripts` and a strict source policy, so the bundle is plain external module
 * scripts: no inline script, no eval, every asset under this same path.
 */
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/_canvas/" : "/",
  server: { port: 5174, cors: true },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
}));
