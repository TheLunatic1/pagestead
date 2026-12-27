import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { buildRuntime } from "../components/bundle.ts";

/**
 * Compiling the Engine into one executable, for this machine or for another platform.
 * Used by `apps/engine/build.ts` and, from a source checkout, by `pagestead build --target
 * server`, which needs a Linux Engine to put in the image.
 *
 * Cross-compiling works because nothing in the Engine is native code of its own: SQLite
 * is Bun's built-in `bun:sqlite`, the bundler and the HTTP server are Bun's, and every
 * dependency is JavaScript. Bun takes the runtime for the other platform (downloading it
 * once into its cache) and appends the same bundle to it.
 */
export const ENGINE_TARGETS = [
  "bun-windows-x64",
  "bun-linux-x64",
  "bun-linux-arm64",
  "bun-darwin-x64",
  "bun-darwin-arm64",
] as const;
export type EngineTarget = (typeof ENGINE_TARGETS)[number];

export function isEngineTarget(value: string): value is EngineTarget {
  return (ENGINE_TARGETS as readonly string[]).includes(value);
}

/** `pagestead-linux-x64`, `pagestead-windows-x64.exe`: the file a cross-compiled Engine is written to. */
export function engineFileName(target: EngineTarget): string {
  const rest = target.slice("bun-".length);
  return `pagestead-${rest}${target.includes("windows") ? ".exe" : ""}`;
}

/** The target that is this machine, or undefined where Bun has no such build. */
export function nativeTarget(): EngineTarget | undefined {
  const os =
    process.platform === "win32"
      ? "windows"
      : process.platform === "darwin"
        ? "darwin"
        : process.platform;
  const target = `bun-${os}-${process.arch}`;
  return isEngineTarget(target) ? target : undefined;
}

export interface CompileOptions {
  /** Omit for an executable for this machine. */
  target?: EngineTarget;
  outfile: string;
  /** Embed the Studio and canvas builds when they exist. Default true. */
  studio?: boolean;
  log?: (line: string) => void;
}

export interface Compiled {
  outfile: string;
  bytes: number;
  seconds: number;
  /** Which of "studio" and "canvas" are inside. */
  embedded: string[];
}

const ENGINE_DIR = join(import.meta.dir, "..", "..");

/**
 * Packages that find their own data files at run time (`createRequire(import.meta.url)`
 * and a relative path), which a bundle cannot follow: inside an executable there is no
 * `node_modules` for that path to lead to. Each also ships one self-contained file with
 * the data inside; the executable is built from that instead.
 */
const SELF_CONTAINED: Record<string, string> = {
  "css-tree": "dist/csstree.esm.js",
};

const selfContained: Bun.BunPlugin = {
  name: "cms-self-contained",
  setup(build) {
    for (const [name, file] of Object.entries(SELF_CONTAINED))
      build.onResolve({ filter: new RegExp(`^${name}$`) }, (args) => {
        const from = args.importer ? dirname(args.importer) : ENGINE_DIR;
        const entry = Bun.resolveSync(name, from);
        const marker = `${sep}node_modules${sep}${name}${sep}`;
        const at = entry.lastIndexOf(marker);
        if (at === -1) throw new Error(`cannot locate the ${name} package from ${entry}`);
        return { path: join(entry.slice(0, at + marker.length), ...file.split("/")) };
      });
  },
};

/**
 * The Engine and everything it imports as one JavaScript file. Done as a step of its
 * own, before compiling, because the command-line compiler takes no plugins.
 */
async function bundleEngine(outdir: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(ENGINE_DIR, "src", "main.ts")],
    outdir,
    target: "bun",
    format: "esm",
    minify: true,
    sourcemap: "none",
    plugins: [selfContained],
    throw: false,
  });
  const entry = result.outputs.find((output) => output.kind === "entry-point");
  if (!result.success || !entry)
    throw new Error(
      `bundling the Engine failed:\n${result.logs.map((log) => log.message).join("\n")}`,
    );
  return entry.path;
}

/**
 * The Studio and canvas builds are embedded when they exist (`--asset` puts each folder
 * at the root of the executable, where src/assets.ts looks for `studio/` and `canvas/`);
 * without them the executable still serves sites, the API and MCP, and answers 503 with
 * the build command at /_studio/.
 *
 * The islands runtime (React and `hydrateIslands`, for published pages that contain code
 * components) is always embedded, as `runtime/islands-runtime.js`. The executable bundles
 * a site's components itself at run time, with the bundler that is part of Bun, but it
 * has no `node_modules` to take React from, so that one file is bundled here. It is
 * browser code, the same for every target.
 */
export async function compileEngine(options: CompileOptions): Promise<Compiled> {
  if (Bun.isStandaloneExecutable)
    throw new Error("the Engine can only be compiled from a source checkout");
  const log = options.log ?? (() => {});
  const staging = await mkdtemp(join(tmpdir(), "cms-engine-build-"));
  try {
    const assets: string[] = [];
    const embedded: string[] = [];
    if (options.studio ?? true)
      for (const [name, app] of [
        ["studio", "editor"],
        ["canvas", "canvas"],
      ] as const) {
        const dist = join(ENGINE_DIR, "..", app, "dist");
        if (!existsSync(join(dist, "index.html"))) {
          log(`  ${name}: no build at apps/${app}/dist, not embedded`);
          continue;
        }
        // Both folders are called "dist"; embedded folders keep their own name, so copy
        // each to the name the Engine expects.
        await cp(dist, join(staging, name), { recursive: true });
        assets.push("--asset", join(staging, name));
        embedded.push(name);
      }
    await mkdir(join(staging, "runtime"), { recursive: true });
    await writeFile(join(staging, "runtime", "islands-runtime.js"), await buildRuntime());
    // The SVG sanitizer's WebAssembly (media.ts reads it from here). Without a build of
    // it the executable still runs, and refuses SVG uploads instead of storing them raw.
    const sanitizer = join(
      ENGINE_DIR,
      "..",
      "..",
      "packages",
      "wasm-kit",
      "pkg",
      "wasm_kit_bg.wasm",
    );
    if (existsSync(sanitizer)) await cp(sanitizer, join(staging, "runtime", "wasm_kit_bg.wasm"));
    else log("  SVG sanitizer: no build at packages/wasm-kit/pkg, SVG uploads will be refused");
    assets.push("--asset", join(staging, "runtime"));

    await mkdir(dirname(options.outfile), { recursive: true });
    const started = performance.now();
    const entry = await bundleEngine(join(staging, "app"));
    const build = Bun.spawn(
      [
        process.execPath,
        "build",
        "--compile",
        "--minify",
        "--sourcemap=none",
        ...(options.target ? [`--target=${options.target}`] : []),
        ...assets,
        `--outfile=${options.outfile}`,
        entry,
      ],
      { cwd: ENGINE_DIR, stdout: "pipe", stderr: "pipe" },
    );
    const [code, stdout, stderr] = await Promise.all([
      build.exited,
      new Response(build.stdout).text(),
      new Response(build.stderr).text(),
    ]);
    if (code !== 0)
      throw new Error(
        `compiling the Engine${options.target ? ` for ${options.target}` : ""} failed:\n${stderr || stdout}`,
      );
    const { size } = await stat(options.outfile);
    return {
      outfile: options.outfile,
      bytes: size,
      seconds: (performance.now() - started) / 1000,
      embedded,
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
