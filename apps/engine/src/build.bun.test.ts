import { afterAll, expect, test } from "bun:test";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { build } from "./build/index.ts";
import { main } from "./cli.ts";
import { loadSite } from "./site.ts";
import { cleanup, rawRequest, startEngine, type TestEngine, tempDir } from "./testing.ts";

afterAll(cleanup);

/** Home, two more pages, a class, local styles at two breakpoints, and public files. */
async function fixture(): Promise<TestEngine & { dir: string }> {
  const dir = await tempDir("fixture");
  await mkdir(join(dir, "public/img"), { recursive: true });
  await writeFile(join(dir, "public/img/logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  await writeFile(join(dir, "public/favicon.ico"), new Uint8Array([0, 0, 1, 0, 255, 254]));
  const engine = await startEngine(dir, { site: { watch: false } });
  const home = Object.values(engine.site.doc.pages)[0]!.rootNodeId;
  const card = await engine.command<{ id: string }>("class.create", {
    name: "card",
    declarations: { padding: "24px", "border-radius": "12px" },
  });
  const hero = await engine.command<{ id: string }>("node.insert", {
    parentId: home,
    node: {
      tag: "section",
      classes: [card.id],
      styles: { background: "#0f172a", color: "white" },
      children: [
        { tag: "h2", text: "Hello & <welcome>" },
        { tag: "img", props: { src: "/img/logo.svg", alt: "Logo" } },
        { tag: "a", props: { href: "/about" }, text: "About" },
      ],
    },
  });
  await engine.command("style.set", {
    sourceId: hero.id,
    breakpointId: "mobile",
    declarations: { padding: "8px" },
  });
  const about = await engine.command<{ rootNodeId: string }>("page.create", {
    path: "/about",
    title: "About",
  });
  await engine.command("node.insert", {
    parentId: about.rootNodeId,
    node: { tag: "p", text: "Who we are" },
  });
  await engine.command("page.create", { path: "/blog/first-post", title: "First post" });
  await engine.command("page.create", { path: "/blog/[slug]", title: "Post" });
  await engine.site.flush();
  return Object.assign(engine, { dir });
}

/** The site's files in a folder of their own, as a clone would hold them. */
async function copyOf(dir: string): Promise<string> {
  const copy = await tempDir("copy");
  for (const name of ["cms.config.json", "pages", "styles", "public"])
    await cp(join(dir, name), join(copy, name), { recursive: true });
  return copy;
}

async function tree(dir: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) {
      const file = join(entry.parentPath, entry.name);
      out.set(file.slice(dir.length + 1).replaceAll(sep, "/"), await readFile(file));
    }
  return out;
}

test("static build: expected files, no data-n, reproducible, and equal to the preview", async () => {
  const site = await fixture();
  const one = join(await tempDir("out"), "dist");
  const two = join(await tempDir("out"), "dist");
  const result = await build(site.site, {
    target: "static",
    outDir: one,
    siteUrl: "https://example.com/",
  });
  await build(site.site, { target: "static", outDir: two, siteUrl: "https://example.com/" });

  expect(result.pages).toBe(3);
  expect(result.files).toEqual([
    ".cms-build",
    "404.html",
    "about.md",
    "about/index.html",
    "blog/first-post.md",
    "blog/first-post/index.html",
    "favicon.ico",
    "img/logo.svg",
    "index.html",
    "index.md",
    "llms.txt",
    "robots.txt",
    "sitemap.xml",
  ]);
  expect(result.warnings.join("\n")).toContain("/blog/[slug]");

  const first = await tree(one);
  const second = await tree(two);
  expect([...first.keys()].sort()).toEqual(result.files);
  // Byte for byte the same on a second run.
  expect([...second.keys()].sort()).toEqual([...first.keys()].sort());
  for (const [path, bytes] of first) expect(second.get(path)?.equals(bytes)).toBe(true);

  for (const [path, bytes] of first) {
    if (!path.endsWith(".html")) continue;
    const html = bytes.toString("utf8");
    expect(html).not.toContain("data-n");
    expect(html).not.toContain("<script");
    expect(html).toStartWith("<!DOCTYPE html>");
  }
  expect([...first.keys()].some((path) => path.endsWith(".js"))).toBe(false);
  const home = first.get("index.html")!.toString("utf8");
  expect(home).toContain("Hello &amp; &lt;welcome&gt;");
  expect(home).toContain(".card{");
  expect(home).toContain("@media");
  expect(first.get("favicon.ico")?.equals(Buffer.from([0, 0, 1, 0, 255, 254]))).toBe(true);
  expect(first.get("sitemap.xml")!.toString()).toContain(
    "<loc>https://example.com/blog/first-post</loc>",
  );
  expect(first.get("sitemap.xml")!.toString()).not.toContain("slug");
  expect(first.get("robots.txt")!.toString()).toContain("Sitemap: https://example.com/sitemap.xml");

  // What the build wrote is what the preview serves for the same page.
  for (const [route, file] of [
    ["/", "index.html"],
    ["/about", "about/index.html"],
    ["/blog/first-post", "blog/first-post/index.html"],
    ["/no-such-page", "404.html"],
  ] as const)
    expect(await (await fetch(`${site.url}${route}`)).text()).toBe(
      first.get(file)!.toString("utf8"),
    );

  // A rebuild replaces its own output, but never someone else's folder or the site.
  await writeFile(join(one, "stale.html"), "old");
  await build(site.site, { target: "static", outDir: one, hostConfigs: ["netlify", "render"] });
  const rebuilt = await tree(one);
  expect(rebuilt.has("stale.html")).toBe(false);
  expect(rebuilt.get("netlify.toml")!.toString()).toContain('publish = "."');
  expect(rebuilt.get("render.yaml")!.toString()).toContain("runtime: static");
  const foreign = await tempDir("foreign");
  await writeFile(join(foreign, "thesis.docx"), "precious");
  await expect(build(site.site, { target: "static", outDir: foreign })).rejects.toThrow(
    /not empty/,
  );
  await expect(build(site.site, { target: "static", outDir: site.dir })).rejects.toThrow(
    /site itself/,
  );
  expect(await readFile(join(foreign, "thesis.docx"), "utf8")).toBe("precious");
});

test("vercel build follows the Build Output API layout", async () => {
  const site = await fixture();
  const out = await tempDir("vercel");
  await writeFile(join(out, "package.json"), "{}");
  const result = await build(site.site, { target: "vercel", outDir: out });
  expect(result.files).toContain(".vercel/output/config.json");
  expect(result.files).toContain(".vercel/output/static/index.html");
  expect(result.files).toContain(".vercel/output/static/about/index.html");
  expect(result.files).toContain(".vercel/output/static/404.html");
  expect(result.files).toContain(".vercel/output/static/img/logo.svg");
  // Everything lives under .vercel/output; the project folder is left alone.
  expect(result.files.every((path) => path.startsWith(".vercel/output/"))).toBe(true);
  expect(await readFile(join(out, "package.json"), "utf8")).toBe("{}");

  const config = JSON.parse(await readFile(join(out, ".vercel/output/config.json"), "utf8"));
  expect(config.version).toBe(3);
  expect(config.overrides).toEqual({
    "about/index.html": { path: "about" },
    "blog/first-post/index.html": { path: "blog/first-post" },
  });
  expect(config.routes).toContainEqual({ handle: "filesystem" });
  expect(config.routes.at(-1)).toMatchObject({ status: 404, dest: "/404.html" });
  for (const key of Object.keys(config)) expect(["version", "routes", "overrides"]).toContain(key);
});

test("server build: the site's files, a Linux Engine and the Docker files, and nothing secret", async () => {
  const site = await fixture();
  await writeFile(join(site.dir, ".env"), "CMS_TOKEN=do-not-ship\n");
  await writeFile(join(site.dir, "deploy.key"), "private\n");
  await mkdir(join(site.dir, "library"), { recursive: true });
  await writeFile(join(site.dir, "library", "hero.json"), "{}\n");
  // A stand-in: compiling the real one is `build.ts`'s job and needs the network once.
  const engine = join(await tempDir("engine"), "pagestead-linux-x64");
  await writeFile(engine, "#!ELF stand-in\n");
  // Inside the site, as `pagestead build --out dist` would put it.
  const out = join(site.dir, "dist");
  const result = await build(site.site, { target: "server", outDir: out, engineBinary: engine });

  expect(result.files).toEqual([
    ".cms-build",
    ".dockerignore",
    ".env.example",
    "Caddyfile",
    "DEPLOY.md",
    "Dockerfile",
    "docker-compose.yml",
    "pagestead",
    "site/cms.config.json",
    "site/library/hero.json",
    "site/pages/about.page.css",
    "site/pages/about.page.html",
    "site/pages/blog/[slug].page.css",
    "site/pages/blog/[slug].page.html",
    "site/pages/blog/first-post.page.css",
    "site/pages/blog/first-post.page.html",
    "site/pages/index.page.css",
    "site/pages/index.page.html",
    "site/public/favicon.ico",
    "site/public/img/logo.svg",
    "site/styles/classes.css",
    "site/styles/tokens.css",
  ]);
  expect(await readFile(join(out, "pagestead"), "utf8")).toBe("#!ELF stand-in\n");
  // The server renders from these: they are the site's own files, byte for byte.
  expect(await readFile(join(out, "site/pages/index.page.html"), "utf8")).toBe(
    await readFile(join(site.dir, "pages/index.page.html"), "utf8"),
  );
  expect(result.pages).toBe(3);
  expect(result.warnings.some((w) => w.includes("/blog/[slug]") && w.includes("collection"))).toBe(
    true,
  );

  const dockerfile = await readFile(join(out, "Dockerfile"), "utf8");
  expect(dockerfile).toContain("FROM debian:bookworm-slim");
  expect(dockerfile).toMatch(/^USER cms$/m);
  expect(dockerfile.indexOf("USER cms")).toBeLessThan(dockerfile.indexOf("ENTRYPOINT"));
  expect(dockerfile).toContain(
    'HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["/app/pagestead", "health"]',
  );
  expect(dockerfile).toContain(
    'VOLUME ["/app/site/.cms", "/app/site/public/uploads", "/app/repo"]',
  );
  expect(dockerfile).toContain("COPY --chown=cms:cms pagestead /app/pagestead");
  // Must build with the classic builder too: nothing that needs BuildKit.
  expect(dockerfile).not.toMatch(/^COPY .*--chmod/m);
  expect(dockerfile).toContain("chmod 755 /app/pagestead");
  expect(dockerfile).toContain('CMD ["start", "/app/site", "--host", "0.0.0.0"]');
  const compose = await readFile(join(out, "docker-compose.yml"), "utf8");
  expect(compose).toContain("caddy:2");
  expect(compose).toContain('"$' + '{HTTP_PORT:-80}:80"');
  expect(compose).toContain('"$' + '{HTTPS_PORT:-443}:443"');
  expect(compose).toContain("CMS_TOKEN: $" + "{CMS_TOKEN:?");
  expect(compose).toContain("CMS_ALLOWED_HOSTS: $" + "{SITE_DOMAIN:?");
  expect(compose).toContain("cms_state:/app/site/.cms");
  const guide = await readFile(join(out, "DEPLOY.md"), "utf8");
  expect(guide).toContain("docker compose up -d --build");
  expect(guide).toContain("HTTP_PORT=8080");
  // No secret of the site or of this machine is anywhere in the output.
  for (const [path, bytes] of await tree(out)) {
    expect(path).not.toMatch(/\.env$|\.key$|\.cms\//);
    expect(bytes.toString("utf8")).not.toContain("do-not-ship");
    expect(bytes.toString("utf8")).not.toContain("owner-token");
  }

  // Without an Engine to copy, an executable says what it needs; a missing file is named.
  await expect(
    build(site.site, { target: "server", outDir: out, engineBinary: join(out, "nope") }),
  ).rejects.toThrow("is not a file");
});

test("the server renders on request exactly what the static build writes, and says so in its headers", async () => {
  const site = await fixture();
  const out = join(await tempDir("static"), "out");
  // Both start from the files, as `pagestead build` and `pagestead start` do on a deployed repo.
  const copy = await copyOf(site.dir);
  const loaded = await loadSite(copy);
  await build({ dir: copy, doc: loaded.doc! }, { target: "static", outDir: out });
  const lines: string[] = [];
  // The shape `pagestead start` runs in: no Studio, pages on the Engine's own origin.
  const server = await startEngine(copy, {
    site: { watch: false, scaffold: false },
    engine: { studio: false, sandboxPreview: false, requestLog: (line) => lines.push(line) },
  });

  for (const [path, file] of [
    ["/", "index.html"],
    ["/about", "about/index.html"],
    ["/blog/first-post", "blog/first-post/index.html"],
  ] as const) {
    const response = await fetch(`${server.url}${path}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(await readFile(join(out, file), "utf8"));
  }
  const missing = await fetch(`${server.url}/nope`);
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe(await readFile(join(out, "404.html"), "utf8"));
  // The dynamic page is skipped by both, not half-rendered by one.
  expect((await fetch(`${server.url}/blog/anything`)).status).toBe(404);
  expect((await fetch(`${server.url}/blog/[slug]`)).status).toBe(404);

  const home = await fetch(`${server.url}/`);
  const etag = home.headers.get("etag")!;
  expect(etag).toMatch(/^"[A-Za-z0-9_-]{22}(-br)?"$/);
  expect(home.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  expect(home.headers.get("vary")).toBe("Accept-Encoding");
  expect(home.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
  const again = await fetch(`${server.url}/`, { headers: { "If-None-Match": etag } });
  expect(again.status).toBe(304);
  expect(await again.text()).toBe("");
  expect((await fetch(`${server.url}/`, { headers: { "If-None-Match": '"other"' } })).status).toBe(
    200,
  );

  const head = await fetch(`${server.url}/about`, { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("etag")).toBeTruthy();
  expect(Number(head.headers.get("content-length"))).toBeGreaterThan(100);
  expect(await head.text()).toBe("");
  expect((await fetch(`${server.url}/`, { method: "POST" })).status).toBe(405);

  // A page large enough to be worth compressing, in each encoding and without.
  const about = Object.values(server.site.doc.pages).find((page) => page.path === "/about")!;
  await server.command("node.insert", {
    parentId: about.rootNodeId,
    node: { tag: "p", text: "Lorem ipsum dolor sit amet. ".repeat(200) },
  });
  const plain = await fetch(`${server.url}/about`, { headers: { "Accept-Encoding": "identity" } });
  const body = await plain.text();
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(body.length).toBeGreaterThan(5000);
  // The document changed, so the page was rendered again and has a new validator.
  expect(plain.headers.get("etag")).not.toBe(head.headers.get("etag"));
  for (const encoding of ["br", "gzip"] as const) {
    const raw = await rawRequest(server.engine.port, "GET /about HTTP/1.1", {
      Host: `127.0.0.1:${server.engine.port}`,
      "Accept-Encoding": encoding,
    });
    expect(raw.head).toContain(`Content-Encoding: ${encoding}`);
    expect(raw.head).toMatch(new RegExp(`ETag: "[A-Za-z0-9_-]{22}-${encoding}"`, "i"));
    const compressed = await fetch(`${server.url}/about`, {
      headers: { "Accept-Encoding": encoding },
    });
    expect(compressed.headers.get("content-encoding")).toBe(encoding);
    expect(await compressed.text()).toBe(body);
    // The validator of a compressed body is honoured as well.
    const cached = await fetch(`${server.url}/about`, {
      headers: { "Accept-Encoding": encoding, "If-None-Match": compressed.headers.get("etag")! },
    });
    expect(cached.status).toBe(304);
  }
  expect(
    (
      await fetch(`${server.url}/about`, { headers: { "Accept-Encoding": "br;q=0, gzip" } })
    ).headers.get("content-encoding"),
  ).toBe("gzip");

  // Files from public/: revalidated by time and size, cacheable for a while.
  const logo = await fetch(`${server.url}/img/logo.svg`);
  expect(logo.headers.get("content-type")).toBe("image/svg+xml");
  expect(logo.headers.get("cache-control")).toBe("public, max-age=3600");
  const logoTag = logo.headers.get("etag")!;
  expect(logoTag).toMatch(/^W\//);
  await logo.arrayBuffer();
  expect(
    (await fetch(`${server.url}/img/logo.svg`, { headers: { "If-None-Match": logoTag } })).status,
  ).toBe(304);
  expect((await fetch(`${server.url}/%2e%2e/cms.config.json`)).status).toBe(404);
  expect((await fetch(`${server.url}/_studio/`)).status).toBe(404);

  // sitemap.xml and robots.txt are made on request, with the text a build writes.
  for (const [siteUrl, engine] of [
    [undefined, server],
    [
      "https://example.com/",
      await startEngine(await copyOf(site.dir), {
        site: { watch: false, scaffold: false },
        engine: { studio: false, sandboxPreview: false, siteUrl: "https://example.com/" },
      }),
    ],
  ] as const) {
    const built = join(await tempDir("static"), "out");
    const base = siteUrl ?? engine.url;
    const files = await loadSite(engine.site.dir);
    await build(
      { dir: engine.site.dir, doc: files.doc! },
      { target: "static", outDir: built, siteUrl: base },
    );
    for (const name of ["sitemap.xml", "robots.txt"]) {
      const response = await fetch(`${engine.url}/${name}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(await readFile(join(built, name), "utf8"));
    }
    expect((await fetch(`${engine.url}/sitemap.xml`)).headers.get("content-type")).toBe(
      "application/xml; charset=utf-8",
    );
  }

  // One line of JSON per request, with no query string in it.
  await server.site.flush();
  await fetch(`${server.url}/about?ticket=secret`);
  const last = JSON.parse(lines.at(-1)!) as Record<string, unknown>;
  expect(last).toMatchObject({ method: "GET", path: "/about", status: 200 });
  expect(typeof last.ms).toBe("number");
  expect(Date.parse(String(last.time))).not.toBeNaN();
  expect(lines.every((line) => !line.includes("secret") && !line.includes("\n"))).toBe(true);
});

test("pagestead check exits 0 for a good site and 1 with file:line for a broken one", async () => {
  const site = await fixture();
  const run = async (...argv: string[]) => {
    let out = "";
    let err = "";
    const code = await main(argv, {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      env: {},
    });
    return { code, out, err };
  };

  const good = await run("check", site.dir);
  expect(good).toMatchObject({ code: 0, err: "" });
  expect(good.out).toContain("4 page(s)");

  const broken = await tempDir("broken");
  await mkdir(join(broken, "pages"));
  await writeFile(join(broken, "cms.config.json"), '{\n  "version": 1,\n  "breakpoints": 5\n}\n');
  await writeFile(
    join(broken, "pages/index.page.html"),
    "<!doctype html><title>x</title><body></body>",
  );
  const bad = await run("check", broken);
  expect(bad.code).toBe(1);
  expect(bad.err).toMatch(/^cms\.config\.json:\d+: /);
  // Checking never writes: no database, no rewritten files.
  expect(await readdir(broken)).toEqual(["cms.config.json", "pages"]);

  expect((await run("check", await tempDir("empty"))).code).toBe(1);
  expect((await run("--version")).out).toMatch(/^\d+\.\d+\.\d+\n$/);
  expect((await run("--help")).out).toContain("pagestead build");
  expect((await run("frobnicate")).code).toBe(2);
  expect((await run("build", site.dir)).code).toBe(2);

  const built = join(await tempDir("cli-out"), "dist");
  const done = await run("build", site.dir, "--target", "static", "--out", built);
  expect(done.code).toBe(0);
  expect(await readFile(join(built, "about/index.html"), "utf8")).toContain("Who we are");
});

test("pagestead run executes one command against the site files", async () => {
  const dir = await tempDir("run");
  expect(await main(["init", dir], { stdout: () => {}, stderr: () => {}, env: {} })).toBe(0);
  let out = "";
  const code = await main(
    ["run", "page.create", dir, "--input", '{"path":"/pricing","title":"Pricing"}'],
    {
      stdout: (text) => {
        out += text;
      },
      stderr: () => {},
      env: {},
    },
  );
  expect(code).toBe(0);
  expect(JSON.parse(out).result.pageId).toBeString();
  expect(await readFile(join(dir, "pages/pricing.page.html"), "utf8")).toContain(
    "<title>Pricing</title>",
  );
  expect(
    await main(["run", "page.create", dir, "--input", '{"path":"/pricing"}'], {
      stdout: () => {},
      stderr: () => {},
      env: {},
    }),
  ).toBe(1);
});

test("the blank template in the repo is a valid site in the exact form the Engine writes", async () => {
  const { loadSite } = await import("./site.ts");
  const { serializeSite } = await import("@pagestead/source");
  const loaded = await loadSite(join(import.meta.dir, "../../../templates/blank"));
  expect(loaded.problems).toEqual([]);
  expect(serializeSite(loaded.doc!)).toEqual(loaded.files);
  expect(Object.values(loaded.doc!.pages).map((page) => page.path)).toEqual(["/"]);
});
