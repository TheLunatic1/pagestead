// Puts the Engine executable where Tauri looks for a sidecar:
//   apps/engine/dist/pagestead(.exe)             ->  src-tauri/binaries/pagestead-<target triple>(.exe)
//   apps/engine/dist/pagestead-<os>-<arch>(.exe) ->  the same, when the target is another machine
//
//   bun scripts/prepare-sidecar.ts                    copy; build the Engine first if it is missing
//   bun scripts/prepare-sidecar.ts --rebuild          always build the Engine first
//   bun scripts/prepare-sidecar.ts --target <triple>  for another target (a Rust target triple)
//
// The Engine embeds the Studio and canvas builds that exist when it is built, so after
// changing the Studio, build it and run this with --rebuild.
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";

const desktop = join(import.meta.dir, "..");
const repo = join(desktop, "..", "..");
const args = process.argv.slice(2);

/** Rust target triple -> the name Bun gives the same machine when it compiles for it. */
const BUN_TARGETS: Record<string, string> = {
  "x86_64-pc-windows-msvc": "bun-windows-x64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "aarch64-apple-darwin": "bun-darwin-arm64",
};

function hostTriple(): string {
  const run = Bun.spawnSync(["rustc", "-vV"]);
  const host = /^host:\s*(\S+)$/m.exec(run.stdout.toString())?.[1];
  if (run.exitCode !== 0 || !host) {
    console.error("Could not ask rustc for the target triple. Is Rust installed?");
    process.exit(1);
  }
  return host;
}

const targetFlag = args.indexOf("--target");
const host = hostTriple();
const triple =
  (targetFlag === -1 ? undefined : args[targetFlag + 1]) ??
  process.env.TAURI_ENV_TARGET_TRIPLE ??
  host;
const suffix = triple.includes("windows") ? ".exe" : "";

// For this machine a plain build is used: it needs no download of another Bun runtime.
const cross = triple !== host;
const bunTarget = BUN_TARGETS[triple];
if (cross && !bunTarget) {
  console.error(
    `There is no Engine build for ${triple}. Known targets: ${Object.keys(BUN_TARGETS).join(", ")}`,
  );
  process.exit(1);
}
const source = join(
  repo,
  "apps",
  "engine",
  "dist",
  cross ? `pagestead-${bunTarget?.replace(/^bun-/, "")}${suffix}` : `pagestead${suffix}`,
);
const target = join(desktop, "src-tauri", "binaries", `pagestead-${triple}${suffix}`);

if (args.includes("--rebuild") || !existsSync(source)) {
  for (const app of ["editor", "canvas"]) {
    if (!existsSync(join(repo, "apps", app, "dist", "index.html")))
      console.warn(
        `  warning: apps/${app} has no build, so the Engine will not contain it (bun run --cwd apps/${app} build)`,
      );
  }
  console.log(`  building the Engine executable${cross ? ` for ${bunTarget}` : ""}`);
  const build = Bun.spawnSync(
    [
      process.execPath,
      join(repo, "apps", "engine", "build.ts"),
      ...(cross && bunTarget ? ["--target", bunTarget] : []),
    ],
    { cwd: repo, stdout: "inherit", stderr: "inherit" },
  );
  if (build.exitCode !== 0) process.exit(build.exitCode || 1);
}

const from = await stat(source);
const to = await stat(target).catch(() => undefined);
if (to && to.size === from.size && to.mtimeMs >= from.mtimeMs) {
  console.log(`  sidecar is up to date: ${target}`);
} else {
  await mkdir(join(desktop, "src-tauri", "binaries"), { recursive: true });
  await copyFile(source, target);
  // A copy made on Windows for another system has no execute bit to carry over.
  if (suffix === "") await chmod(target, 0o755);
  console.log(`  sidecar: ${target}  (${(from.size / 1024 / 1024).toFixed(1)} MB)`);
}
