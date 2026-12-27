// Builds crates/wasm-kit to WebAssembly and writes the JavaScript glue to packages/wasm-kit/pkg.
// Run from anywhere: bun crates/wasm-kit/build.ts

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const crateDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(crateDir, "..", "..");
const outDir = join(repoRoot, "packages", "wasm-kit", "pkg");
const wasmFile = join(repoRoot, "target", "wasm32-unknown-unknown", "release", "wasm_kit.wasm");

// Arguments go to the program as an array, never through a shell, so the space in the
// repository path needs no quoting.
function run(command: string, args: string[]): void {
  console.log(`> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: repoRoot, stdio: "inherit" });
  if (result.error) throw new Error(`could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status}`);
}

function capture(command: string, args: string[]): string | null {
  const result = spawnSync(command, args, { cwd: repoRoot, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

// The glue generator must be the exact version of the wasm-bindgen crate that was compiled in.
function lockedWasmBindgenVersion(): string {
  const lock = readFileSync(join(repoRoot, "Cargo.lock"), "utf8");
  const match = /name = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock);
  if (!match?.[1]) throw new Error("wasm-bindgen is not in Cargo.lock; run a cargo build first");
  return match[1];
}

function ensureWasmBindgenCli(version: string): void {
  const installed = capture("wasm-bindgen", ["--version"]);
  if (installed === `wasm-bindgen ${version}`) return;
  console.log(
    `wasm-bindgen-cli ${version} is needed (found: ${installed ?? "none"}); installing, this takes a few minutes`,
  );
  run("cargo", ["install", "wasm-bindgen-cli", "--version", version, "--locked"]);
}

run("cargo", [
  "build",
  "--release",
  "--locked",
  "--target",
  "wasm32-unknown-unknown",
  "-p",
  "wasm-kit",
  // Unwinding tables are dead weight in wasm. Set here so native release builds
  // (the desktop shell) keep their own panic behaviour.
  "--config",
  'profile.release.panic="abort"',
]);

ensureWasmBindgenCli(lockedWasmBindgenVersion());

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
// "web" output has an explicit init that takes bytes or a URL, so one build serves
// Node, Bun and browsers; packages/wasm-kit/src/index.ts hides the difference.
run("wasm-bindgen", [
  wasmFile,
  "--target",
  "web",
  "--out-dir",
  outDir,
  "--out-name",
  "wasm_kit",
  "--remove-name-section",
  "--remove-producers-section",
]);

const size = statSync(join(outDir, "wasm_kit_bg.wasm")).size;
console.log(`wrote ${outDir} (wasm_kit_bg.wasm: ${size} bytes, ${(size / 1024).toFixed(0)} KiB)`);
