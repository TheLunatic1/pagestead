import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const canvasDir = path.resolve(here, "../canvas");
const CANVAS_BASE = "/_canvas/";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json",
};

/**
 * Serves the canvas app under /_canvas/, the path the Engine uses in production.
 * dev: the canvas source, compiled by this same dev server.
 * preview: the canvas build (apps/canvas/dist).
 * The frame has an opaque origin, so everything it loads needs a CORS header.
 */
function canvasApp(): Plugin {
  return {
    name: "cms-canvas-app",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (url !== CANVAS_BASE && url !== `${CANVAS_BASE}index.html`) return next();
        const entry = `/@fs/${path.join(canvasDir, "src/main.tsx").replaceAll("\\", "/")}`;
        const raw = readFileSync(path.join(canvasDir, "index.html"), "utf8").replace(
          "/src/main.tsx",
          entry,
        );
        // Through the dev server's own HTML pipeline, so the frame gets the same
        // module preamble as the Studio page.
        server
          .transformIndexHtml(`${CANVAS_BASE}index.html`, raw)
          .then((html) => {
            res.setHeader("Content-Type", TYPES[".html"]!);
            res.setHeader("Cache-Control", "no-store");
            res.end(html);
          })
          .catch(next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0] ?? "";
        if (!url.startsWith(CANVAS_BASE)) return next();
        const relative = url.slice(CANVAS_BASE.length) || "index.html";
        const file = path.resolve(canvasDir, "dist", relative);
        const inside = file.startsWith(path.resolve(canvasDir, "dist") + path.sep);
        if (!inside || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
        res.setHeader("Access-Control-Allow-Origin", "*");
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  // The Engine serves the build at /_studio/; the dev server and demo run at the root.
  base: command === "build" ? "/_studio/" : "/",
  plugins: [react(), canvasApp()],
  server: {
    port: 5173,
    strictPort: false,
    // The sandboxed frame requests its modules with `Origin: null`.
    cors: true,
    fs: { allow: [path.resolve(here, "../..")] },
  },
  preview: { port: 4173, cors: true },
  optimizeDeps: {
    entries: ["index.html", path.join(canvasDir, "src/main.tsx").replaceAll("\\", "/")],
  },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
}));
