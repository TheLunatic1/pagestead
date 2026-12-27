import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { realDir } from "../files.ts";
import type { NamedComponent } from "./naming.ts";
import { SDK_SOURCE, SHIMMED, shimSource } from "./shims.ts";
import { untrustedCode } from "./untrusted.ts";

/** File content that can be handed to a `Response` or written to disk as it is. */
export type Bytes = Uint8Array<ArrayBuffer>;

export interface BundleProblem {
  /** Site-relative POSIX path, when the problem is in a file of the site. */
  file?: string;
  line?: number;
  message: string;
}

/** The files of one build, in memory. */
export interface Bundle {
  /** Output file name -> content. Names carry a content hash. */
  files: Map<string, Bytes>;
  /** Component tag -> the output file that default-exports it. */
  entries: Map<string, string>;
  /** Output file name -> the output files it imports. */
  imports: Map<string, string[]>;
  /**
   * Component tag -> the style sheets it needs, in the order its code imports them.
   * One output file per CSS source file, whichever components import it.
   */
  styles: Map<string, string[]>;
  /** Component tag -> the file it is made of that nobody has allowed yet. */
  held: Map<string, string>;
}

export type BundleResult = { ok: true; bundle: Bundle } | { ok: false; problems: BundleProblem[] };

export const EMPTY_BUNDLE: Bundle = {
  files: new Map(),
  entries: new Map(),
  imports: new Map(),
  styles: new Map(),
  held: new Map(),
};

const CSS_NAMESPACE = "cms-css";

/**
 * `import "./card.css"` in a component, in the JavaScript builds.
 *
 * The bundler's own handling writes one style sheet per entry point holding every CSS
 * file that entry reaches, so a sheet two components share would be in both and on a
 * page twice. Here the import is taken out of the JavaScript (it becomes an empty
 * module) and only remembered; `bundle()` then builds each CSS file once, by itself, and
 * records which components need it. A page links each sheet it needs once, and on the
 * server, where there is nothing to style, the import simply does nothing.
 *
 * CSS modules (`import styles from "./x.module.css"`) need the bundler to rewrite class
 * names in both the sheet and the script, which this cannot do, so they are refused with
 * a message instead of producing a component whose class names are all undefined.
 */
const siteCss: Bun.BunPlugin = {
  name: "cms-css",
  setup(build) {
    build.onResolve({ filter: /\.css$/ }, (args) => {
      if (/\.module\.css$/.test(args.path))
        throw new Error(
          `CSS modules are not supported in components (${args.path}). ` +
            'Import a plain style sheet instead: import "./card.css"',
        );
      const from = args.importer ? dirname(args.importer) : process.cwd();
      return { path: Bun.resolveSync(args.path, from), namespace: CSS_NAMESPACE };
    });
    build.onLoad({ filter: /.*/, namespace: CSS_NAMESPACE }, () => ({
      contents: "",
      loader: "js",
    }));
  },
};

/** See shims.ts: React and the SDK come from the host, never from the site's bundle. */
const hostModules: Bun.BunPlugin = {
  name: "cms-host-modules",
  setup(build) {
    build.onResolve({ filter: SHIMMED }, (args) => ({ path: args.path, namespace: "cms-runtime" }));
    build.onLoad({ filter: /.*/, namespace: "cms-runtime" }, (args) => ({
      contents: shimSource(args.path),
      loader: "js",
    }));
    build.onResolve({ filter: /^@(?:pagestead|cms)\/sdk$/ }, (args) => ({
      path: args.path,
      namespace: "cms-sdk",
    }));
    build.onLoad({ filter: /.*/, namespace: "cms-sdk" }, () => ({
      contents: SDK_SOURCE,
      loader: "js",
    }));
  },
};

const baseName = (path: string) => path.replaceAll("\\", "/").split("/").pop() ?? path;

function sitePath(dir: string, file: string | undefined): string | undefined {
  if (!file || !isAbsolute(file)) return undefined;
  const inside = relative(dir, file);
  if (inside.startsWith("..") || isAbsolute(inside)) return undefined;
  return inside.replaceAll(sep, "/");
}

function problemsOf(
  dir: string,
  logs: readonly (BuildMessage | ResolveMessage)[],
): BundleProblem[] {
  const problems: BundleProblem[] = [];
  for (const log of logs) {
    if (log.level !== "error") continue;
    const file = sitePath(dir, log.position?.file);
    problems.push({
      message: log.message,
      ...(file === undefined ? {} : { file }),
      ...(file !== undefined && log.position ? { line: log.position.line } : {}),
    });
  }
  return problems;
}

/**
 * Bundle component files with Bun's bundler. Every component is an entry point of one
 * build with code splitting on, so what two components share (a helper, a context, an
 * npm package) exists once and they see the same instance of it.
 *
 * Imports resolve from the importing file upwards, as everywhere: a package the site
 * lists in its `package.json` is found in the site's own `node_modules` when it has
 * been installed. Nothing is installed here.
 *
 * Nothing is written to disk; the caller decides what to keep.
 */
export async function bundle(
  siteDir: string,
  components: readonly NamedComponent[],
  held: ReadonlySet<string> = new Set(),
): Promise<BundleResult> {
  if (components.length === 0) return { ok: true, bundle: EMPTY_BUNDLE };
  const dir = await realDir(siteDir);
  const entryOf = new Map(
    components.map((component) => [resolve(dir, ...component.file.split("/")), component.tag]),
  );
  let result: Bun.BuildOutput;
  try {
    result = await Bun.build({
      entrypoints: [...entryOf.keys()],
      root: dir,
      target: "browser",
      format: "esm",
      splitting: true,
      minify: true,
      sourcemap: "none",
      metafile: true,
      throw: false,
      naming: {
        entry: "[name]-[hash].[ext]",
        chunk: "chunk-[hash].[ext]",
        asset: "[name]-[hash].[ext]",
      },
      plugins: [hostModules, siteCss, untrustedCode(dir, held)],
      // Published pages always run the production build of React; so does the canvas.
      define: { "process.env.NODE_ENV": '"production"' },
      jsx: { runtime: "automatic", development: false },
      // Nothing from the Engine's environment (its tokens, for one) may end up in a
      // bundle that is served to visitors.
      env: "disable",
    });
  } catch (error) {
    // `throw: false` covers build errors; this is for what the bundler does not expect.
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [{ message }] };
  }
  if (!result.success) {
    const problems = problemsOf(dir, result.logs);
    return {
      ok: false,
      problems: problems.length > 0 ? problems : [{ message: "the bundler failed" }],
    };
  }

  const built = new Map<string, Bytes>();
  for (const output of result.outputs)
    built.set(baseName(output.path), new Uint8Array(await output.arrayBuffer()));
  const { files, imports, renamed } = stableNames(built);

  const entries = new Map<string, string>();
  const entryInputs = new Map<string, string>();
  for (const [path, output] of Object.entries(result.metafile?.outputs ?? {})) {
    const name = renamed.get(baseName(path));
    const tag =
      output.entryPoint === undefined ? undefined : entryOf.get(resolve(output.entryPoint));
    if (tag === undefined || name === undefined || output.entryPoint === undefined) continue;
    entries.set(tag, name);
    entryInputs.set(tag, output.entryPoint);
  }
  const missing = components.filter((component) => !entries.has(component.tag));
  if (missing.length > 0)
    return {
      ok: false,
      problems: missing.map((component) => ({
        file: component.file,
        message: "the bundler produced no output for this component",
      })),
    };

  const sheets = await styleSheets(dir, result.metafile?.inputs ?? {}, entryInputs);
  if (!sheets.ok) return sheets;
  for (const [name, bytes] of sheets.files) files.set(name, bytes);
  for (const [name, refs] of sheets.imports) imports.set(name, refs);
  return {
    ok: true,
    bundle: {
      files,
      entries,
      imports,
      styles: sheets.styles,
      held: heldEntries(dir, result.metafile?.inputs ?? {}, entryInputs, held),
    },
  };
}

/** The components that reach a held file, through whatever they import. */
function heldEntries(
  dir: string,
  inputs: MetaInputs,
  entryInputs: ReadonlyMap<string, string>,
  held: ReadonlySet<string>,
): Map<string, string> {
  const found = new Map<string, string>();
  if (held.size === 0) return found;
  for (const [tag, entry] of entryInputs) {
    const seen = new Set([entry]);
    for (const input of seen) {
      const path = sitePath(dir, resolve(input));
      if (path !== undefined && held.has(path)) {
        found.set(tag, path);
        break;
      }
      for (const imported of inputs[input]?.imports ?? []) seen.add(imported.path);
    }
  }
  return found;
}

type MetaInputs = Record<string, { imports: { path: string }[] }>;

/**
 * Build every CSS file the components import, each once, and work out which component
 * needs which: a walk over the bundler's own record of what imports what, from each
 * component's file, in import order (the order the rules have to be in on the page).
 */
async function styleSheets(
  dir: string,
  inputs: MetaInputs,
  entryInputs: ReadonlyMap<string, string>,
): Promise<
  | {
      ok: true;
      files: Map<string, Bytes>;
      imports: Map<string, string[]>;
      styles: Map<string, string[]>;
    }
  | { ok: false; problems: BundleProblem[] }
> {
  const prefix = `${CSS_NAMESPACE}:`;
  const sources = new Map<string, string[]>();
  for (const [tag, entry] of entryInputs) {
    const seen = new Set<string>();
    const found: string[] = [];
    const visit = (input: string) => {
      if (seen.has(input)) return;
      seen.add(input);
      if (input.startsWith(prefix)) {
        found.push(input.slice(prefix.length));
        return;
      }
      for (const imported of inputs[input]?.imports ?? []) visit(imported.path);
    };
    visit(entry);
    if (found.length > 0) sources.set(tag, found);
  }

  const files = new Map<string, Bytes>();
  const imports = new Map<string, string[]>();
  const built = new Map<string, string>();
  const problems: BundleProblem[] = [];
  for (const source of [...new Set([...sources.values()].flat())].sort()) {
    let result: Bun.BuildOutput;
    try {
      result = await Bun.build({
        entrypoints: [resolve(source)],
        root: dir,
        target: "browser",
        minify: true,
        sourcemap: "none",
        throw: false,
        naming: { asset: "[name]-[hash].[ext]" },
        env: "disable",
      });
    } catch (error) {
      problems.push({
        file: sitePath(dir, resolve(source)),
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const sheet = result.outputs.find((output) => output.path.endsWith(".css"));
    if (!result.success || !sheet) {
      const found = problemsOf(dir, result.logs);
      problems.push(
        ...(found.length > 0
          ? found
          : [{ file: sitePath(dir, resolve(source)), message: "this style sheet did not build" }]),
      );
      continue;
    }
    const bytes: Bytes = new Uint8Array(await sheet.arrayBuffer());
    const stem = baseName(source).replace(/\.css$/, "");
    // Two files with the same name and the same content are the same sheet; with
    // different content the hash tells them apart.
    const name = `${stem}-${contentHash(bytes)}.css`;
    files.set(name, bytes);
    // What the sheet points at (a font, an image too large to inline) travels with it.
    const assets: string[] = [];
    for (const output of result.outputs) {
      if (output === sheet) continue;
      const asset = baseName(output.path);
      files.set(asset, new Uint8Array(await output.arrayBuffer()));
      assets.push(asset);
    }
    imports.set(name, assets);
    built.set(source, name);
  }
  if (problems.length > 0) return { ok: false, problems };

  const styles = new Map<string, string[]>();
  for (const [tag, list] of sources)
    styles.set(
      tag,
      list.map((source) => built.get(source)!),
    );
  return { ok: true, files, imports, styles };
}

/** A component module as the server sees it. */
export interface ServerModule {
  default?: unknown;
  props?: unknown;
}

/** Component tag -> a function that runs that component's module and returns it. */
export type ServerModules = Record<string, () => Promise<ServerModule>>;

export type ServerBundleResult =
  /** `hash` names the script: two builds with the same hash are the same code. */
  { ok: true; modules: ServerModules; hash: string } | { ok: false; problems: BundleProblem[] };

const SERVER_ENTRY = "cms-server-entry";
const WRAPPER_START = "(function(exports, require, module, __filename, __dirname) {";

/**
 * The components for rendering on the server: one script, run in memory.
 *
 * Why not files that are `import()`ed, which is what this did before: a module that has
 * been imported stays in the runtime's module table for the life of the process, with
 * everything it holds, and there is no way to take it out again. An Engine that rebuilt
 * on every save therefore grew by one copy of the site's components each time. A script
 * evaluated as a function is an ordinary value: when a newer build replaces it and the
 * last page rendered with it is done, the garbage collector takes all of it back.
 *
 * So the build is CommonJS in one piece (no code splitting; within one script every
 * shared helper exists once anyway), which the bundler writes as a single function
 * expression. The entry does not import the components directly but through `import()`:
 * that makes the bundler wrap each one's module code in its own start function, so a
 * component that throws while it loads fails alone, as it did when each was a file.
 */
export async function bundleServer(
  siteDir: string,
  components: readonly NamedComponent[],
  held: ReadonlySet<string> = new Set(),
): Promise<ServerBundleResult> {
  if (components.length === 0) return { ok: true, modules: {}, hash: "" };
  const dir = await realDir(siteDir);
  const entry = `export const modules = {${components
    .map(
      (component) =>
        `${JSON.stringify(component.tag)}: () => import(${JSON.stringify(
          resolve(dir, ...component.file.split("/")),
        )})`,
    )
    .join(",")}};\n`;
  const entryPlugin: Bun.BunPlugin = {
    name: "cms-server-entry",
    setup(build) {
      build.onResolve({ filter: new RegExp(`^${SERVER_ENTRY}$`) }, (args) => ({
        path: args.path,
        namespace: SERVER_ENTRY,
      }));
      build.onLoad({ filter: /.*/, namespace: SERVER_ENTRY }, () => ({
        contents: entry,
        loader: "js",
      }));
    },
  };
  let result: Bun.BuildOutput;
  try {
    result = await Bun.build({
      entrypoints: [SERVER_ENTRY],
      root: dir,
      target: "bun",
      format: "cjs",
      splitting: false,
      minify: true,
      sourcemap: "none",
      throw: false,
      plugins: [entryPlugin, hostModules, siteCss, untrustedCode(dir, held, true)],
      define: { "process.env.NODE_ENV": '"production"' },
      jsx: { runtime: "automatic", development: false },
      env: "disable",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [{ message }] };
  }
  const output = result.outputs.find((candidate) => candidate.kind === "entry-point");
  if (!result.success || !output) {
    const problems = problemsOf(dir, result.logs);
    return {
      ok: false,
      problems: problems.length > 0 ? problems : [{ message: "the bundler failed" }],
    };
  }
  try {
    const code = await output.text();
    return { ok: true, modules: evaluate(code, dir), hash: contentHash(code) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [{ message: `the server bundle could not be run: ${message}` }] };
  }
}

function evaluate(code: string, dir: string): ServerModules {
  const start = code.indexOf(WRAPPER_START);
  // The shape of the bundler's CommonJS output is relied on here; a Bun that writes it
  // differently must fail loudly, not run something else.
  if (start === -1 || !code.trimEnd().endsWith("})"))
    throw new Error("the bundler's CommonJS output is not in the expected form");
  const wrapper = new Function(`return ${code.slice(start)}`)() as (
    exports: object,
    require: NodeJS.Require,
    module: { exports: object },
    filename: string,
    dirname: string,
  ) => void;
  const module = { exports: {} as { modules?: ServerModules } };
  const file = join(dir, "code", "components", "server-bundle.cjs");
  // Node's built-in modules, which is all a bundle for the server still asks for.
  wrapper(module.exports, createRequire(file), module, file, dirname(file));
  if (typeof module.exports.modules !== "object" || module.exports.modules === null)
    throw new Error("the server bundle exports no components");
  return module.exports.modules;
}

/**
 * Name every output after what it contains, and nothing else.
 *
 * The bundler's own `[hash]` also depends on where the site folder is, so the same site
 * built in two places would get different file names (and different HTML). Here a name
 * is a hash of the file and of everything it imports, with the references between
 * files taken out first; the references are then rewritten to the new names. Following
 * imports in the order they appear makes this work for files that import each other.
 */
function stableNames(built: Map<string, Bytes>): {
  files: Map<string, Bytes>;
  imports: Map<string, string[]>;
  renamed: Map<string, string>;
} {
  const decoder = new TextDecoder();
  const text = new Map<string, string>();
  const refs = new Map<string, string[]>();
  for (const [name, bytes] of built) {
    if (!name.endsWith(".js")) {
      refs.set(name, []);
      continue;
    }
    const source = decoder.decode(bytes);
    text.set(name, source);
    const found: [number, string][] = [];
    for (const other of built.keys()) {
      const at = other === name ? -1 : source.indexOf(`/${other}`);
      if (at >= 0) found.push([at, other]);
    }
    refs.set(
      name,
      found.sort((a, b) => a[0] - b[0]).map(([, other]) => other),
    );
  }

  const rewrite = (name: string, to: (ref: string) => string): string => {
    let source = text.get(name) ?? "";
    for (const ref of refs.get(name) ?? []) source = source.replaceAll(`/${ref}`, `/${to(ref)}`);
    return source;
  };

  const renamed = new Map<string, string>();
  for (const name of built.keys()) {
    const order = new Map<string, number>();
    const visit = (file: string) => {
      if (order.has(file)) return;
      order.set(file, order.size);
      for (const ref of refs.get(file) ?? []) visit(ref);
    };
    visit(name);
    const hasher = new Bun.CryptoHasher("sha256");
    for (const file of order.keys()) {
      if (text.has(file)) hasher.update(rewrite(file, (ref) => `\0${order.get(ref)}`));
      else hasher.update(built.get(file) ?? "");
      hasher.update("\0\0");
    }
    const dot = name.lastIndexOf(".");
    const dash = name.lastIndexOf("-", dot);
    const stem = dash > 0 ? name.slice(0, dash) : name.slice(0, dot);
    renamed.set(name, `${stem}-${hasher.digest("hex").slice(0, 10)}${name.slice(dot)}`);
  }

  const encoder = new TextEncoder();
  const files = new Map<string, Bytes>();
  const imports = new Map<string, string[]>();
  for (const [name, bytes] of built) {
    const final = renamed.get(name) ?? name;
    files.set(
      final,
      text.has(name) ? encoder.encode(rewrite(name, (ref) => renamed.get(ref) ?? ref)) : bytes,
    );
    imports.set(
      final,
      (refs.get(name) ?? []).map((ref) => renamed.get(ref) ?? ref),
    );
  }
  return { files, imports, renamed };
}

/** `name` and everything it imports, transitively. */
export function closure(bundled: Bundle, names: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name) || !bundled.files.has(name)) return;
    seen.add(name);
    for (const imported of bundled.imports.get(name) ?? []) visit(imported);
  };
  for (const name of names) visit(name);
  return seen;
}

/** A short, stable name part for generated files: the same text always hashes the same. */
export function contentHash(content: string | Bytes): string {
  return new Bun.CryptoHasher("sha256").update(content).digest("hex").slice(0, 10);
}

const RUNTIME_ASSET = join("runtime", "islands-runtime.js");
let runtime: Promise<string> | undefined;

/** Bundle the islands runtime (runtime-entry.ts): React, its DOM client, `hydrateIslands`. */
export async function buildRuntime(): Promise<string> {
  const entry = join(import.meta.dir, "runtime-entry.ts");
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    sourcemap: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    jsx: { runtime: "automatic", development: false },
    env: "disable",
  });
  const output = result.outputs.find((candidate) => candidate.kind === "entry-point");
  if (!output) throw new Error("the islands runtime could not be bundled");
  return output.text();
}

/**
 * The islands runtime as text. The executable has no `node_modules` to bundle React
 * from, so `build.ts` bundles the runtime ahead of time and embeds it next to the
 * Studio; from source it is bundled on first use.
 */
export function islandsRuntime(): Promise<string> {
  runtime ??= (async () => {
    const embedded = [
      join(import.meta.dir, RUNTIME_ASSET),
      join(import.meta.dir, "..", RUNTIME_ASSET),
    ].find((candidate) => existsSync(candidate));
    if (embedded) return Bun.file(embedded).text();
    if (Bun.isStandaloneExecutable)
      throw new Error(
        "this executable was built without the islands runtime; rebuild it with apps/engine/build.ts",
      );
    return buildRuntime();
  })();
  // A failure must not be remembered: the next build tries again.
  runtime.catch(() => {
    runtime = undefined;
  });
  return runtime;
}
