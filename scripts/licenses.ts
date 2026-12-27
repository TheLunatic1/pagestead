import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

/** Writes THIRD-PARTY-LICENSES.txt: the packages and crates of the builds, with their licences. */

const root = dirname(import.meta.dir);
interface Part {
  name: string;
  license: string;
  dir: string;
}
interface Manifest {
  name: string;
  version: string;
  license?: string | { type?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const manifest = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;

function resolve(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, "node_modules", name);
    if (existsSync(join(at, "package.json"))) return realpathSync(at);
    if (dir === dirname(dir)) return undefined;
  }
}

function packages(): Part[] {
  const found = new Map<string, Part>();
  const visited = new Set<string>();
  const walk = (dir: string) => {
    const { dependencies, optionalDependencies } = manifest(dir);
    for (const name of Object.keys({ ...dependencies, ...optionalDependencies })) {
      const at = resolve(name, dir);
      if (!at || visited.has(at)) continue;
      visited.add(at);
      const { version, license } = manifest(at);
      const said = typeof license === "string" ? license : license?.type;
      if (!name.startsWith("@pagestead/"))
        found.set(`${name} ${version}`, {
          name: `${name} ${version}`,
          license: said ?? "see the text",
          dir: at,
        });
      walk(at);
    }
  };
  for (const group of ["apps", "packages"])
    for (const entry of readdirSync(join(root, group)))
      if (existsSync(join(root, group, entry, "package.json"))) walk(join(root, group, entry));
  return [...found.values()];
}

function crates(): Part[] {
  const { stdout, exitCode, stderr } = Bun.spawnSync(
    ["cargo", "metadata", "--format-version", "1", "--locked"],
    { cwd: root },
  );
  if (exitCode !== 0) throw new Error(stderr.toString());
  const { packages } = JSON.parse(stdout.toString()) as {
    packages: {
      name: string;
      version: string;
      license: string | null;
      source: string | null;
      manifest_path: string;
    }[];
  };
  return packages
    .filter(({ source }) => source !== null)
    .map(({ name, version, license, manifest_path }) => ({
      name: `${name} ${version}`,
      license: license ?? "see the text",
      dir: dirname(manifest_path),
    }));
}

function textsOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(entry.name))
    .map(({ name }) => readFileSync(join(dir, name), "utf8").replaceAll("\r\n", "\n").trim())
    .filter((text) => text !== "");
}

function section(title: string, parts: Part[]): string {
  const sorted = parts.sort((a, b) => (a.name < b.name ? -1 : 1));
  const users = new Map<string, string[]>();
  for (const part of sorted)
    for (const text of new Set(textsOf(part.dir)))
      users.set(text, [...(users.get(text) ?? []), part.name]);
  const line = "=".repeat(80);
  return [
    `${line}\n${title}\n${line}`,
    sorted
      .map(
        ({ name, license, dir }) =>
          `${name}: ${license}${textsOf(dir).length === 0 ? " (comes without a text)" : ""}`,
      )
      .join("\n"),
    ...[...users].map(([text, names]) => `${"-".repeat(80)}\n${names.join(", ")}\n\n${text}`),
  ].join("\n\n");
}

const out = join(root, "THIRD-PARTY-LICENSES.txt");
const [npm, rust] = [packages(), crates()];
await Bun.write(out, `${section("npm packages", npm)}\n\n${section("Rust crates", rust)}\n`);
console.log(`${npm.length} npm packages, ${rust.length} crates: ${out}`);
