import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, parse, relative, resolve, sep } from "node:path";
import { CODE_PATH } from "@pagestead/canvas-protocol";
import {
  CONTENT_PATH,
  collectionOf,
  contentFile,
  contentList,
  feedXml,
  formsUrl,
  isHiddenSite,
  openCollections,
  pageAccess,
  type Redirect,
  siteFeeds,
  siteForms,
  siteRedirects,
  siteStore,
  siteUrl,
} from "@pagestead/doc";
import { isSecretPath } from "@pagestead/git";
import type { Document } from "@pagestead/schema";
import { ComponentHost } from "../components/index.ts";
import { forVisitor } from "../finish.ts";
import { namedCopies, SiteImages } from "../images.ts";
import { llmsTxt, markdownPath, pageMarkdown, readable } from "../page-markdown.ts";
import {
  componentTags,
  dynamicPages,
  notFoundPage,
  publishableRoutes,
  type Route,
  renderNotFound,
  renderPage,
} from "../preview.ts";
import {
  INDEX_FILE,
  isSearchPage,
  SCRIPT_FILE,
  searchIndex,
  staticSearch,
  withSearchScript,
} from "../search.ts";
import { compileEngine, engineFileName } from "./compile-engine.ts";
import {
  CADDYFILE,
  COMPOSE,
  DOCKERFILE,
  DOCKERIGNORE,
  deployGuide,
  ENV_EXAMPLE,
} from "./docker.ts";
import {
  countFunctions,
  type FunctionHost,
  type HostedFunctions,
  hostedFunctions,
} from "./functions.ts";
import { reactProject } from "./react.ts";
import {
  netlifyRedirects,
  redirectFile,
  redirectPage,
  redirectsFile,
  renderRoutes,
  vercelRedirects,
  vercelRoutes,
} from "./redirects.ts";
import { isNoindex, robotsTxt, siteBase, sitemapXml } from "./sitemap.ts";

export type BuildTarget = "static" | "server" | "vercel" | "react";
/** `cloudflare` and `aws` need no settings file; they are named for the server functions. */
export type HostConfig = "netlify" | "render" | "vercel" | "cloudflare" | "aws";

export interface BuildSource {
  /** The site folder; `public/` is read from it. */
  dir: string;
  doc: Document;
  /** The site's components when they are already built (an open site); else built here. */
  components?: ComponentHost;
  /** Where copies of images made before are kept. Default: the site's own `.cms`, if any. */
  cacheDir?: string;
}

export interface BuildOptions {
  target: BuildTarget;
  outDir: string;
  /**
   * Public address of the site ("https://example.com"), for sitemap.xml, robots.txt and
   * feeds. Default: the address in the site's settings.
   */
  siteUrl?: string;
  /** Empty a non-empty output folder even if a previous build did not create it. */
  force?: boolean;
  /** Extra host configuration files to write next to a static build. */
  hostConfigs?: HostConfig[];
  /** Server target: the processor the server has. Default "x64". */
  arch?: ServerArch;
  /**
   * Server target: the Linux Engine executable to put in the image. Without it one is
   * looked for next to the running `pagestead` and, from a source checkout, compiled.
   */
  engineBinary?: string;
}

export type ServerArch = "x64" | "arm64";

export interface BuildResult {
  target: BuildTarget;
  outDir: string;
  /** Paths written, relative to `outDir`, POSIX, sorted. */
  files: string[];
  pages: number;
  warnings: string[];
}

/** Left in every output folder so a later build knows it may empty it. */
export const MARKER = ".cms-build";
const MARKER_TEXT = "Output of `pagestead build`. This folder is emptied by the next build.\n";

type Output = Map<string, string | Uint8Array>;

// Characters no file name may hold on Windows, where a site must also build.
const UNSAFE_SEGMENT = /[<>:"|?*\\]|[. ]$|^\.{1,2}$/;
const hasControl = (text: string) => [...text].some((char) => char.charCodeAt(0) < 0x20);
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

async function publicFiles(dir: string): Promise<Map<string, Uint8Array>> {
  const root = join(dir, "public");
  const out = new Map<string, Uint8Array>();
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(root, { recursive: true, withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return out;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(root, file).replaceAll(sep, "/");
    // Dot files are not served by the preview either.
    if (path.split("/").some((segment) => segment.startsWith("."))) continue;
    out.set(path, await readFile(file));
  }
  return out;
}

/**
 * The static site as a set of files. Pure in its inputs: the same document and the same
 * `public/` give the same bytes, with no clock, random value or machine path in them.
 *
 * CSS is inlined in each page rather than shared in one hashed file. The renderer
 * already emits exactly the rules a page uses (its own nodes plus classes and tokens),
 * minified, so a page arrives complete in one request with nothing blocking its first
 * paint, and the bytes are the very ones the preview serves, which is what keeps
 * "what you edit is what ships" checkable. A shared sheet would save bytes only on
 * sites with large class libraries; that trade can be revisited when sites have them.
 *
 * A page is plain HTML with no JavaScript unless it contains a code component. Such a
 * page has its components rendered into the HTML and one module script that hydrates
 * them; that script, the islands runtime (React, once) and the component chunks are
 * written under `_code/`, named by content hash, and only when some page needs them.
 */
export async function staticFiles(
  source: BuildSource,
  address: string | undefined,
): Promise<{ files: Output; pages: number; warnings: string[] }> {
  const files: Output = new Map();
  const warnings: string[] = [];
  const own = source.components === undefined;
  const host = source.components ?? new ComponentHost(source.dir, { ephemeral: true });
  try {
    if (own) await host.refresh();
    return await pagesAndAssets(source, address, host, files, warnings);
  } finally {
    if (own) await host.close();
  }
}

async function pagesAndAssets(
  source: BuildSource,
  address: string | undefined,
  host: ComponentHost,
  files: Output,
  warnings: string[],
): Promise<{ files: Output; pages: number; warnings: string[] }> {
  const { doc } = source;
  const kit = host.publish;
  const code = new Map<string, Uint8Array>();
  const collect = (pageId: string) => {
    for (const [name, bytes] of kit.assets(componentTags(doc, pageId, kit)).files)
      code.set(`${CODE_PATH.slice(1)}${name}`, bytes);
  };

  for (const [path, bytes] of await publicFiles(source.dir)) files.set(path, bytes);

  const photos = new SiteImages(source.dir, source.cacheDir);
  const images = await photos.current();
  const copies = new Set<string>();
  const written = (html: string) => {
    for (const path of namedCopies(html)) copies.add(path);
    return html;
  };

  const listed: string[] = [];
  /** The pages search engines are told about: the written ones that do not ask to be left out. */
  const indexed: string[] = [];
  const rendered = new Map<string, string>();
  const routes: Route[] = [];
  for (const route of publishableRoutes(doc)) {
    const { path, doc: version, page, entry } = route;
    const segments = path.split("/").filter(Boolean);
    if (
      segments.some(
        (segment) => UNSAFE_SEGMENT.test(segment) || DEVICE.test(segment) || hasControl(segment),
      )
    ) {
      warnings.push(`page ${path} was skipped: its path cannot be a folder name`);
      continue;
    }
    const file = [...segments, "index.html"].join("/");
    if (files.has(file)) warnings.push(`public/${file} is replaced by the page ${path}`);
    const drawn = written(forVisitor(renderPage(version, page.id, kit, entry?.id, images)));
    const html = isSearchPage(drawn) ? withSearchScript(drawn) : drawn;
    files.set(file, html);
    rendered.set(path, html);
    routes.push(route);
    collect(page.id);
    listed.push(path);
    if (!isNoindex(page)) indexed.push(path);
  }
  if ([...rendered.values()].some(isSearchPage))
    for (const [file, text] of staticSearch(
      searchIndex(routes, ({ path }) => rendered.get(path)!),
    )) {
      if (files.has(file))
        warnings.push(
          `public/${file} is replaced: the search needs ${INDEX_FILE} and ${SCRIPT_FILE}`,
        );
      files.set(file, text);
    }
  const dynamic = dynamicPages(doc);
  if (dynamic.length > 0) warnings.push(dynamicPagesWarning(dynamic));
  const closed = Object.values(doc.pages).filter((page) => pageAccess(page));
  if (closed.length > 0)
    warnings.push(
      `pages for members are left out, because static hosting cannot ask who is there: ${closed.map(({ path }) => path).join(", ")}`,
    );

  if (siteStore(doc))
    warnings.push(
      "the store shows its products, but the cart and paying only work where the site runs as a server (pagestead start)",
    );

  const forms = siteForms(doc);
  if (forms.length > 0 && !formsUrl(doc))
    warnings.push(
      `${forms.length === 1 ? "1 form" : `${forms.length} forms`} (${forms.map(({ name }) => name).join(", ")}) only work where the site runs as a server. For static hosting, name the server that takes messages in Site settings`,
    );

  files.set("404.html", written(renderNotFound(doc, kit, images)));
  const missing = notFoundPage(doc);
  if (missing) collect(missing.id);

  for (const path of [...copies].sort()) {
    const bytes = await photos.copy(path);
    if (bytes) files.set(path.slice(1), bytes);
  }

  for (const [path, bytes] of code) {
    if (files.has(path)) warnings.push(`public/${path} is replaced by a component file`);
    files.set(path, bytes);
  }
  const unknown = new Set<string>();
  for (const node of Object.values(doc.nodes))
    if (node.kind === "code-component" && !Object.hasOwn(kit.components, node.tag ?? ""))
      unknown.add(node.tag ?? "");
  for (const tag of [...unknown].sort())
    warnings.push(
      `a page uses <${tag}>, but no component with that tag builds; it is left out of the page`,
    );
  // After rendering, so a component that threw on a page is in the list.
  for (const problem of host.problems)
    warnings.push(
      `${problem.file ? `${problem.file}${problem.line ? `:${problem.line}` : ""}: ` : ""}${problem.message}`,
    );

  for (const id of openCollections(doc)) {
    const collection = collectionOf(doc, id);
    if (collection)
      files.set(
        contentFile(id).slice(1),
        `${JSON.stringify(contentList(doc, collection), null, 2)}\n`,
      );
  }

  const base = siteBase(address) ?? siteUrl(doc);
  if (!base)
    warnings.push(
      "the site's address is not known (Site settings, or --site-url), so sitemap.xml lists paths instead of full addresses" +
        (siteFeeds(doc).length > 0 ? " and there are no feeds" : ""),
    );
  files.set("sitemap.xml", sitemapXml(isHiddenSite(doc) ? [] : indexed, base));
  if (base)
    for (const feed of siteFeeds(doc)) {
      const file = feed.path.slice(1);
      if (!files.has(file)) files.set(file, feedXml(doc, feed, base));
    }
  for (const { from, to } of siteRedirects(doc)) {
    const file = redirectFile(from);
    if (
      file !== undefined &&
      !files.has(file) &&
      !file.split("/").some((segment) => UNSAFE_SEGMENT.test(segment) || DEVICE.test(segment))
    )
      files.set(file, redirectPage(to));
  }
  const icon = doc.site.site?.settings.favicon;
  // A site icon that is a file of the site has to be among the files written.
  if (typeof icon === "string" && /^\/(?!\/)/.test(icon)) {
    const raw = icon.slice(1).split(/[?#]/)[0] ?? "";
    let file = raw;
    try {
      file = decodeURI(raw);
    } catch {
      // Not percent-encoding after all: the name is looked up as it is written.
    }
    if (!files.has(file))
      warnings.push(
        `the site icon ${icon} is not in public/, so pages link to a file that is missing`,
      );
  }
  if (!isHiddenSite(doc)) {
    // Files of these names the person put in public/ are theirs.
    const add = (file: string, text: string) => {
      if (!files.has(file)) files.set(file, text);
    };
    for (const { path } of readable(routes))
      add(markdownPath(path).slice(1), pageMarkdown(rendered.get(path)!, base));
    add(
      "llms.txt",
      llmsTxt(doc, routes, ({ path }) => rendered.get(path)!, base),
    );
  }
  // A robots.txt the person put in public/ is theirs.
  if (!files.has("robots.txt")) files.set("robots.txt", robotsTxt(base));
  return { files, pages: listed.length, warnings };
}

async function isEmptyOrOurs(dir: string): Promise<boolean> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
  return names.length === 0 || names.includes(MARKER);
}

/**
 * Empty the output folder, but only when that is certainly what was meant: never the
 * site itself, a folder containing it, a drive root, or a folder with someone's files.
 */
async function prepare(outDir: string, siteDir: string, force: boolean): Promise<void> {
  const out = resolve(outDir);
  const site = resolve(siteDir);
  if (out === parse(out).root) throw new Error(`refusing to build into ${out}`);
  if (out === site || site.startsWith(out + sep))
    throw new Error(`the output folder ${out} contains the site itself; choose another`);
  if (!force && !(await isEmptyOrOurs(out)))
    throw new Error(
      `the output folder ${out} is not empty and was not made by a build. ` +
        "Choose another folder, or pass --force to empty it.",
    );
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
}

async function writeAll(outDir: string, files: Output): Promise<string[]> {
  const paths = [...files.keys()].sort();
  for (const path of paths) {
    const file = join(outDir, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, files.get(path)!);
  }
  return paths;
}

async function copyAll(outDir: string, copies: Map<string, string>): Promise<string[]> {
  const paths = [...copies.keys()].sort();
  for (const path of paths) {
    const file = join(outDir, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await copyFile(copies.get(path)!, file);
  }
  // Where the file system has such a thing. Docker is told again in the Dockerfile,
  // because a build context made on Windows carries no mode.
  if (copies.has("pagestead")) await chmod(join(outDir, "pagestead"), 0o755).catch(() => {});
  return paths;
}

function prefixedPaths(files: Map<string, string>, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, file] of files) out.set(`${prefix}${path}`, file);
  return out;
}

function prefixed(files: Output, prefix: string): Output {
  const out: Output = new Map();
  for (const [path, body] of files) out.set(`${prefix}${path}`, body);
  return out;
}

/**
 * Why a page with a parameter in its path is left out, said once and by name. Such a
 * page shows the entries of a collection, and this one has none; skipping it without a word would look like a page that was lost.
 */
export function dynamicPagesWarning(paths: readonly string[]): string {
  return (
    `${paths.length === 1 ? "1 dynamic page is" : `${paths.length} dynamic pages are`} not published: ` +
    `${paths.join(", ")}. A path with a [parameter] is a page for each entry of a collection: ` +
    "choose the collection in the page's settings. Every other page is unaffected."
  );
}

/**
 * The site as its source files, for the server target: everything a fresh clone holds.
 * Left out are what a clone would not have either (`.cms/`, `.git/`), dot files (editor
 * and CI settings, and `.env`), anything that looks like a credential, and the output
 * folder itself when it lies inside the site.
 *
 * `node_modules/` is copied when it exists: a component that imports a package is
 * bundled on the server at start, where nothing can be installed.
 */
async function sourceFiles(dir: string, outDir: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const out = resolve(outDir);
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    if (file === out || file.startsWith(out + sep)) continue;
    const path = relative(dir, file).replaceAll(sep, "/");
    if (path.split("/").some((segment) => segment.startsWith(".")) || isSecretPath(path)) continue;
    found.set(path, file);
  }
  return found;
}

/**
 * The Linux Engine for the image. In order: the file the caller named; one already built
 * next to the running `pagestead` (a release ships them side by side) or in the checkout's
 * `dist/`; this very executable when it is the right one; and, from source, a fresh
 * compile. An executable cannot compile another Engine: it does not carry the source.
 */
async function linuxEngine(arch: ServerArch, explicit: string | undefined): Promise<string> {
  const target = `bun-linux-${arch}` as const;
  const name = engineFileName(target);
  if (explicit !== undefined) {
    if (!(await stat(explicit).catch(() => undefined))?.isFile())
      throw new Error(`${explicit} is not a file (expected the Linux Engine executable)`);
    return explicit;
  }
  if (Bun.isStandaloneExecutable) {
    if (process.platform === "linux" && process.arch === arch) return process.execPath;
    const beside = join(dirname(process.execPath), name);
    if (existsSync(beside)) return beside;
    throw new Error(
      `the server target puts a Linux Engine in the image, and this program cannot make one. ` +
        `Put ${name} from the same release next to ${process.execPath}, or pass --engine <path to it>.`,
    );
  }
  // A folder of its own: `dist/` itself holds the release executables under the same names.
  const outfile = join(import.meta.dir, "..", "..", "dist", "server", name);
  await compileEngine({ target, outfile });
  return outfile;
}

/** Content that is open may be read from pages of other sites, which hosts have to be told. */
const ANY_ORIGIN = "Access-Control-Allow-Origin";

/** Vercel Build Output API v3: `.vercel/output/config.json` plus `static/`. */
function vercelConfig(
  pagePaths: string[],
  redirects: readonly Redirect[],
  openContent: boolean,
  functions?: HostedFunctions,
): string {
  const overrides: Record<string, { path: string }> = {};
  // Serve about/index.html at /about, whatever the platform's default for folders is.
  for (const path of pagePaths)
    if (path !== "/") overrides[`${path.slice(1)}/index.html`] = { path: path.slice(1) };
  return `${JSON.stringify(
    {
      version: 3,
      routes: [
        ...(openContent
          ? [{ src: `^${CONTENT_PATH}.*$`, headers: { [ANY_ORIGIN]: "*" }, continue: true }]
          : []),
        { src: "^/(.+)/$", status: 308, headers: { Location: "/$1" } },
        { handle: "filesystem" },
        ...(functions ? [{ src: "^/api/.*$", dest: "/api" }] : []),
        ...vercelRoutes(redirects),
        { handle: "error" },
        { status: 404, src: "^/.*$", dest: "/404.html" },
      ],
      overrides,
      ...(functions && functions.schedules.length > 0
        ? {
            crons: functions.schedules.map(([route, schedule]) => ({
              path: `/api/_scheduled?route=${encodeURIComponent(route)}`,
              schedule,
            })),
          }
        : {}),
    },
    null,
    2,
  )}\n`;
}

/** For deploying a finished static build folder; nothing is built on the host. */
export function hostConfig(
  kind: "netlify" | "render" | "vercel",
  redirects: readonly Redirect[] = [],
  openContent = false,
): { path: string; text: string } {
  if (kind === "netlify")
    return {
      path: "netlify.toml",
      text: `# Generated by \`pagestead build\`. This folder is the finished site: publish it as it is.\n[build]\n  publish = "."\n${netlifyRedirects(redirects)}`,
    };
  if (kind === "vercel")
    return {
      path: "vercel.json",
      // Vercel cannot be told in a comment that this is generated: it refuses unknown keys.
      text: `${JSON.stringify(
        {
          framework: null,
          buildCommand: null,
          installCommand: null,
          outputDirectory: ".",
          cleanUrls: true,
          trailingSlash: false,
          redirects: vercelRedirects(redirects),
          ...(openContent
            ? {
                headers: [
                  {
                    source: `${CONTENT_PATH}(.*)`,
                    headers: [{ key: ANY_ORIGIN, value: "*" }],
                  },
                ],
              }
            : {}),
        },
        null,
        2,
      )}\n`,
    };
  return {
    path: "render.yaml",
    text: `# Generated by \`pagestead build\`. This folder is the finished site: publish it as it is.\nservices:\n  - type: web\n    name: site\n    runtime: static\n    buildCommand: "true"\n    staticPublishPath: .\n${renderRoutes(redirects)}${
      openContent
        ? `    headers:\n      - path: ${CONTENT_PATH}*\n        name: ${ANY_ORIGIN}\n        value: "*"\n`
        : ""
    }`,
  };
}

/** Turn a site into something a host can serve. */
export async function build(source: BuildSource, options: BuildOptions): Promise<BuildResult> {
  const outDir = resolve(options.outDir);
  const rendered = await staticFiles(source, options.siteUrl);
  const { files: site, pages } = rendered;
  // The server works out its own address for sitemap.xml from each request (or from
  // CMS_SITE_URL), so a missing --site-url is nothing to warn about there.
  const warnings =
    options.target === "server"
      ? rendered.warnings.filter(
          (warning) => !warning.includes("--site-url") && !warning.includes("static hosting"),
        )
      : rendered.warnings;
  const listed = publishableRoutes(source.doc)
    .map(({ path }) => path)
    .filter((path) => site.has(path === "/" ? "index.html" : `${path.slice(1)}/index.html`));

  // An address with a page or a file keeps it, on every host alike.
  const redirects = siteRedirects(source.doc).filter(({ from, to }) => {
    const file = redirectFile(from);
    if (file === undefined) return true;
    return !site.has(file) || site.get(file) === redirectPage(to);
  });

  const openContent = openCollections(source.doc).length > 0;
  let output: Output;
  /** Files copied from disk rather than held in memory: output path -> source file. */
  let copies = new Map<string, string>();
  let clear = outDir;
  const withFunctions = async (host: FunctionHost) => {
    const made = await hostedFunctions(source.dir, source.doc, host);
    for (const [path, text] of made?.files ?? []) output.set(path, text);
    warnings.push(...(made?.warnings ?? []));
    return made;
  };
  if (options.target === "static") {
    output = new Map(site);
    const hosts = (options.hostConfigs ?? []).filter(
      (kind) => kind === "netlify" || kind === "cloudflare" || kind === "aws",
    );
    for (const host of hosts) await withFunctions(host);
    const left = hosts.length === 0 ? await countFunctions(source.dir) : 0;
    if (left > 0)
      warnings.push(
        `${left === 1 ? "1 server function is" : `${left} server functions are`} left out: static hosting runs no code. ` +
          "Use --with netlify, cloudflare or aws, --target vercel, or run the site as a server",
      );
    for (const kind of options.hostConfigs ?? []) {
      if (kind === "cloudflare" || kind === "aws") continue;
      const config = hostConfig(kind, redirects, openContent);
      // Their code lies in the folder that is published, and is nobody's to read.
      const guard = output.has("netlify/functions/api.mjs")
        ? '\n[[redirects]]\n  from = "/netlify/*"\n  to = "/404.html"\n  status = 404\n  force = true\n'
        : "";
      output.set(config.path, kind === "netlify" ? config.text + guard : config.text);
    }
    // Netlify was told above, with rules that go before the pages made for old addresses.
    const told = options.hostConfigs?.includes("netlify") ?? false;
    if (redirects.length > 0 && !told && !output.has("_redirects"))
      output.set("_redirects", redirectsFile(redirects));
    // Read by Netlify and Cloudflare Pages.
    if (openContent && !output.has("_headers"))
      output.set("_headers", `${CONTENT_PATH}*\n  ${ANY_ORIGIN}: *\n`);
    // GitHub Pages runs static folders through Jekyll, which drops every folder whose
    // name starts with an underscore; this file switches that off.
    if ([...site.keys()].some((path) => path.startsWith("_"))) output.set(".nojekyll", "");
    output.set(MARKER, MARKER_TEXT);
  } else if (options.target === "server") {
    // The pages were rendered above only to learn what a build has to say about them
    // (a component that does not build, a page that cannot be published). The server
    // gets the site's files, not that output, and renders each page when it is asked for.
    output = new Map();
    copies = prefixedPaths(await sourceFiles(source.dir, outDir), "site/");
    copies.set("pagestead", await linuxEngine(options.arch ?? "x64", options.engineBinary));
    output.set("Dockerfile", DOCKERFILE);
    output.set("docker-compose.yml", COMPOSE);
    output.set("Caddyfile", CADDYFILE);
    output.set(".dockerignore", DOCKERIGNORE);
    output.set(".env.example", ENV_EXAMPLE);
    output.set("DEPLOY.md", deployGuide(options.arch ?? "x64"));
    output.set(MARKER, MARKER_TEXT);
  } else if (options.target === "react") {
    const htmlOf = (path: string) =>
      String(site.get(path === "/" ? "index.html" : `${path.slice(1)}/index.html`));
    const project = await reactProject(
      source.dir,
      [
        ...listed.map((path) => ({ path, html: htmlOf(path) })),
        { path: null, html: String(site.get("404.html")) },
      ],
      source.doc.site.site?.name ?? "site",
    );
    warnings.push(...project.warnings);
    const own = [...(await publicFiles(source.dir)).keys()];
    output = prefixed(
      new Map([...site].filter(([path]) => own.includes(path) || path.startsWith("_img/"))),
      "public/",
    );
    for (const [path, text] of project.files) output.set(path, text);
    output.set(MARKER, MARKER_TEXT);
  } else {
    // Only Vercel's own folder is emptied: `outDir` is usually the project root.
    clear = join(outDir, ".vercel", "output");
    // Vercel answers with a real redirect, but only where there is no file.
    const files = new Map(site);
    for (const { from } of redirects) files.delete(redirectFile(from) ?? "");
    output = prefixed(files, "static/");
    const functions = await withFunctions("vercel");
    output.set("config.json", vercelConfig(listed, redirects, openContent, functions));
    output.set(MARKER, MARKER_TEXT);
  }

  if (!(await stat(source.dir).catch(() => undefined))?.isDirectory())
    throw new Error(`${source.dir} is not a folder`);
  await prepare(clear, source.dir, options.force ?? false);
  const written = [...(await writeAll(clear, output)), ...(await copyAll(clear, copies))].sort();
  const prefix = relative(outDir, clear).replaceAll(sep, "/");
  return {
    target: options.target,
    outDir,
    files: written.map((path) => (prefix ? `${prefix}/${path}` : path)),
    pages,
    warnings,
  };
}
