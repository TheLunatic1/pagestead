// Builds what a fresh clone lacks, because Git does not carry it:
//
//   packages/wasm-kit/pkg   the Rust toolbox as WebAssembly (SVG and HTML sanitizing, images)
//   apps/canvas/dist        the canvas build, served by the Engine at /_canvas/
//   apps/editor/dist        the Studio build, served by the Engine at /_studio/
//
//   bun run setup            build what is missing or older than its sources
//   bun run setup --force    build everything again
//
// Deliberately not a postinstall: the first step needs Rust, and `bun install` must keep
// working for someone who has not installed it yet.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "pkg", "target", ".cms"]);

class SetupError extends Error {}

interface Step {
  name: string;
  /** The file whose presence and age stand for the whole output. */
  output: string;
  /** Files and folders the output is built from. */
  sources: string[];
  build(): void;
}

const inRepo = (...parts: string[]) => join(repoRoot, ...parts);
const shown = (path: string) => relative(repoRoot, path) || ".";

/** When anything under `path` last changed; 0 when it does not exist. */
function newestChange(path: string): number {
  if (!existsSync(path)) return 0;
  const stats = statSync(path);
  if (!stats.isDirectory()) return stats.mtimeMs;
  let newest = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIPPED_FOLDERS.has(entry.name)) continue;
    // A test never ends up in a build.
    if (/\.test\.tsx?$/.test(entry.name)) continue;
    newest = Math.max(newest, newestChange(join(path, entry.name)));
  }
  return newest;
}

// Arguments go to the program as an array, never through a shell, so the space a
// repository path may contain needs no quoting.
function run(command: string, args: string[], cwd: string): void {
  console.log(`  > ${command === process.execPath ? "bun" : command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw new SetupError(`could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new SetupError(`the command exited with code ${result.status}`);
}

function answers(command: string, args: string[]): string | undefined {
  const result = spawnSync(command, args, { cwd: repoRoot, encoding: "utf8" });
  return result.status === 0 ? result.stdout : undefined;
}

const RUST_HELP = [
  "The WebAssembly toolbox is written in Rust and is built on this machine.",
  "  1. Install Rust from https://rustup.rs and open a new terminal.",
  "  2. rustup target add wasm32-unknown-unknown",
  "  3. bun run setup",
  "The matching wasm-bindgen-cli is installed by the build itself (cargo install, a few",
  "minutes the first time).",
].join("\n");

function requireRust(): void {
  if (answers("cargo", ["--version"]) === undefined)
    throw new SetupError(`cargo was not found.\n${RUST_HELP}`);
  // Without rustup (a distribution's own Rust) there is nothing to ask; cargo reports a
  // missing target itself.
  const targets = answers("rustup", ["target", "list", "--installed"]);
  if (targets !== undefined && !targets.split(/\r?\n/).includes("wasm32-unknown-unknown"))
    throw new SetupError(
      `Rust is installed without the WebAssembly target. Run:\n  rustup target add wasm32-unknown-unknown\nthen \`bun run setup\` again.`,
    );
}

function viteApp(name: string, app: string, packages: string[]): Step {
  const dir = inRepo("apps", app);
  return {
    name,
    output: join(dir, "dist", "index.html"),
    sources: [
      join(dir, "src"),
      join(dir, "index.html"),
      join(dir, "vite.config.ts"),
      join(dir, "package.json"),
      inRepo("bun.lock"),
      ...packages,
    ],
    build() {
      if (!existsSync(inRepo("node_modules")))
        throw new SetupError("node_modules is missing. Run `bun install` first.");
      run(process.execPath, ["run", "build"], dir);
    },
  };
}

// Which workspace packages a page imports changes too often to list by hand; any
// package's source counts, and its WebAssembly build with it.
const packageSources = [inRepo("packages")];

const steps: Step[] = [
  {
    name: "WebAssembly toolbox",
    output: inRepo("packages", "wasm-kit", "pkg", "wasm_kit_bg.wasm"),
    sources: [inRepo("crates", "wasm-kit"), inRepo("Cargo.toml"), inRepo("Cargo.lock")],
    build() {
      requireRust();
      run(process.execPath, [inRepo("crates", "wasm-kit", "build.ts")], repoRoot);
    },
  },
  viteApp("Canvas", "canvas", packageSources),
  viteApp("Studio", "editor", packageSources),
];

function reasonToBuild(step: Step, force: boolean): string | undefined {
  if (force) return "--force";
  if (!existsSync(step.output)) return "missing";
  const built = statSync(step.output).mtimeMs;
  return Math.max(...step.sources.map(newestChange)) > built ? "older than its sources" : undefined;
}

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== "--force");
if (unknown.length > 0) {
  console.error(`unknown argument ${unknown.join(" ")}\nusage: bun run setup [--force]`);
  process.exit(2);
}
const force = args.includes("--force");

const failed: string[] = [];
const started = performance.now();
for (const step of steps) {
  const reason = reasonToBuild(step, force);
  if (reason === undefined) {
    console.log(`${step.name}: up to date (${shown(dirname(step.output))})`);
    continue;
  }
  console.log(`${step.name}: building (${reason})`);
  const stepStarted = performance.now();
  try {
    step.build();
    if (!existsSync(step.output))
      throw new SetupError(`the build finished without writing ${shown(step.output)}`);
    const seconds = ((performance.now() - stepStarted) / 1000).toFixed(1);
    console.log(`${step.name}: built in ${seconds} s (${shown(dirname(step.output))})`);
  } catch (error) {
    // One failure does not stop the rest: without Rust the Studio can still be built.
    failed.push(step.name);
    console.error(`${step.name}: FAILED\n${error instanceof Error ? error.message : error}`);
  }
}

const total = ((performance.now() - started) / 1000).toFixed(1);
if (failed.length > 0) {
  console.error(`\nSetup did not finish (${total} s). Not built: ${failed.join(", ")}.`);
  process.exit(1);
}
console.log(`\nSetup finished in ${total} s. Start the Studio with: bun run dev <site folder>`);
