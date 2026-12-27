import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};

export interface ParityServerOptions {
  /** Output of build.ts: published/ and code/. */
  built: string;
  /** apps/canvas/dist */
  canvasDist: string;
  harness: string;
  font: string;
}

export interface ParityServer {
  origin: string;
  close(): Promise<void>;
}

/**
 * One origin for both renderings. The published pages are served as plain files. The
 * canvas app is served the way the Engine serves it (apps/engine/src/app.ts): under
 * /_canvas/ with the same content security policy and CORS header, with component
 * modules under /_code/, so the canvas runs here under the rules it runs under for real.
 */
export async function startParityServer(options: ParityServerOptions): Promise<ParityServer> {
  let origin = "";

  const resolve = (url: string): { file: string; headers: Record<string, string> } | null => {
    const cors = { "Access-Control-Allow-Origin": "*" };
    const inside = (root: string, rest: string) => {
      const file = path.resolve(root, ...rest.split("/"));
      // Nothing outside the folder, whatever the path spells.
      return file.startsWith(path.resolve(root) + path.sep) ? file : null;
    };
    if (url === "/harness.html") return { file: options.harness, headers: {} };
    if (url === "/parity-assets/geist.woff2") return { file: options.font, headers: cors };
    if (url.startsWith("/published/")) {
      const file = inside(path.join(options.built, "published"), url.slice("/published/".length));
      return file ? { file, headers: {} } : null;
    }
    if (url.startsWith("/_code/")) {
      const file = inside(path.join(options.built, "code"), url.slice("/_code/".length));
      return file ? { file, headers: cors } : null;
    }
    if (url.startsWith("/_canvas/")) {
      const rest = url.slice("/_canvas/".length) || "index.html";
      const file = inside(options.canvasDist, rest);
      if (!file) return null;
      if (!file.endsWith(".html")) return { file, headers: cors };
      return {
        file,
        headers: {
          ...cors,
          "Content-Security-Policy": [
            "sandbox allow-scripts",
            "default-src 'none'",
            `script-src 'self' ${origin}`,
            `style-src 'self' ${origin} 'unsafe-inline'`,
            "img-src * data: blob:",
            "font-src * data:",
            "media-src * data: blob:",
            "connect-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
            `frame-ancestors 'self' ${origin}`,
          ].join("; "),
        },
      };
    }
    return null;
  };

  const server: Server = createServer((request, response) => {
    const url = (request.url ?? "/").split("?")[0]!;
    const found = resolve(url);
    if (!found) {
      response.writeHead(404).end("not found");
      return;
    }
    readFile(found.file).then(
      (body) => {
        response.writeHead(200, {
          "Content-Type": TYPES[path.extname(found.file)] ?? "application/octet-stream",
          "Cache-Control": "no-store",
          ...found.headers,
        });
        response.end(body);
      },
      () => response.writeHead(404).end("not found"),
    );
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
