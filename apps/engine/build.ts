// Builds the single executable.
//
//   bun apps/engine/build.ts                          this machine -> dist/pagestead(.exe)
//   bun apps/engine/build.ts --target bun-linux-x64   one other platform -> dist/pagestead-linux-x64
//   bun apps/engine/build.ts --target all             every platform in ENGINE_TARGETS
//
// What goes into the executable, and why it can be built for another platform from
// here, is described in src/build/compile-engine.ts.
import { join } from "node:path";
import {
  compileEngine,
  ENGINE_TARGETS,
  type EngineTarget,
  engineFileName,
  isEngineTarget,
} from "./src/build/compile-engine.ts";

const dist = join(import.meta.dir, "dist");
const argv = process.argv.slice(2);
const requested: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i] ?? "";
  if (arg === "--target") requested.push(...(argv[++i] ?? "").split(","));
  else if (arg.startsWith("--target=")) requested.push(...arg.slice("--target=".length).split(","));
  else {
    console.error(`unknown argument ${arg}\nusage: bun build.ts [--target <name>[,<name>…]|all]`);
    process.exit(2);
  }
}

const targets: (EngineTarget | undefined)[] = [];
for (const name of requested.filter(Boolean)) {
  if (name === "all") targets.push(...ENGINE_TARGETS);
  else if (isEngineTarget(name)) targets.push(name);
  else {
    console.error(`unknown target ${name}; known: ${ENGINE_TARGETS.join(", ")}, all`);
    process.exit(2);
  }
}
if (targets.length === 0) targets.push(undefined);

for (const target of targets) {
  const outfile = join(
    dist,
    target ? engineFileName(target) : process.platform === "win32" ? "pagestead.exe" : "pagestead",
  );
  try {
    const done = await compileEngine({ target, outfile, log: console.log });
    console.log(
      `  ${done.outfile}  ${(done.bytes / 1024 / 1024).toFixed(1)} MB  ` +
        `(${done.seconds.toFixed(1)} s; embedded: ${done.embedded.join(", ") || "no Studio"})`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
