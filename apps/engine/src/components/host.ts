import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import {
  CODE_PATH,
  type ComponentError,
  type ComponentInfo,
  type ComponentsState,
  defaultProps,
  PropDef,
  type PropSchema,
} from "@pagestead/canvas-protocol";
import type { ComponentMap } from "@pagestead/renderer";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type Bundle,
  type BundleProblem,
  type Bytes,
  bundle,
  bundleServer,
  closure,
  contentHash,
  EMPTY_BUNDLE,
  islandsRuntime,
  type ServerModules,
} from "./bundle.ts";
import { assignTags, isComponentFile, type NamedComponent } from "./naming.ts";
import { installServerRuntime } from "./shims.ts";
import { heldFiles } from "./untrusted.ts";

export interface ComponentProblem {
  /** Site-relative POSIX path. */
  file?: string;
  line?: number;
  message: string;
}

/** What rendering published pages needs from the components of a site. */
export interface PublishKit {
  /** Server-side components by tag. */
  readonly components: ComponentMap;
  /**
   * For a page that contains these component tags: the markup that loads the islands
   * script (empty when none of them can be hydrated) and every file that markup leads
   * to, by file name under `/_code/`.
   */
  assets(tags: readonly string[]): { head: string; files: Map<string, Bytes> };
  /** A component threw while a page was rendered. */
  onError(tag: string, error: unknown): void;
}

export interface ComponentHostOptions {
  /** For one build and no more (`pagestead build`, `pagestead check`): nothing is written to disk. */
  ephemeral?: boolean;
  /** Called with the full list whenever it changes. */
  onProblems?(problems: ComponentProblem[]): void;
  /** How long to wait for a burst of file events to end. Default 15 ms. */
  debounceMs?: number;
}

interface Generation {
  components: NamedComponent[];
  /** Files served under /_code/. */
  files: Map<string, Bytes>;
  browser: Bundle;
  runtimeFile: string | undefined;
  module: string | null;
  server: ComponentMap;
  infos: ComponentInfo[];
  /** Problems that last as long as this generation does. */
  problems: ComponentProblem[];
  /** Islands entry file by the tags it was made for. */
  islands: Map<string, string>;
  kit: PublishKit;
}

const SOURCE = /\.(tsx|jsx|ts|js|mjs|cjs|json|css)$/;
/** Site files outside `code/` that change what a bundle contains. */
const BUILD_INPUTS = ["package.json", "tsconfig.json", "jsconfig.json", "bun.lock"];
const BROWSER_DIR = "browser";
/** Where builds before this one kept server modules as files; nothing reads it now. */
const LEGACY_SERVER_DIR = "server";
const encoder = new TextEncoder();

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function isComponent(value: unknown): value is ComponentType<any> {
  if (typeof value === "function") return true;
  // memo(), forwardRef() and lazy() return objects.
  return typeof value === "object" && value !== null && "$$typeof" in value;
}

/** Whether the component puts its `children` on the page: render it once with a marker. */
function drawsChildren(Component: ComponentType<any>, props: Record<string, unknown>): boolean {
  try {
    const html = renderToStaticMarkup(createElement(Component, props, createElement("cms-probe")));
    return html.includes("<cms-probe");
  } catch {
    // It cannot render with its defaults alone; rendering a page will say why.
    return false;
  }
}

function readSchema(file: string, raw: unknown, problems: ComponentProblem[]): PropSchema {
  const schema: PropSchema = {};
  if (raw === undefined) return schema;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    problems.push({ file, message: "`export const props` must be an object of prop definitions" });
    return schema;
  }
  for (const [name, value] of Object.entries(raw)) {
    const parsed = PropDef.safeParse(value);
    if (!parsed.success || name.length > 80) {
      const why = parsed.success ? "the name is too long" : (parsed.error.issues[0]?.message ?? "");
      problems.push({
        file,
        message: `prop "${name}" is not a valid definition (${why}); it is left out of the Inspector`,
      });
      continue;
    }
    const def = parsed.data;
    if (def.type === "select" && def.default !== undefined && !def.options.includes(def.default)) {
      problems.push({ file, message: `prop "${name}": the default is not one of its options` });
      delete def.default;
    }
    schema[name] = def;
  }
  return schema;
}

/**
 * The canvas half of a component's style sheets, as source for the canvas module.
 *
 * A loader resolves once its component and its sheets have arrived, so a component is
 * never drawn unstyled. Sheets are `<link>` elements marked with their file name: one
 * that is already there is not added again (two components can share a sheet), and
 * after each load the links that no build of this module knows are removed, which is
 * how a sheet that was edited (new content, new name) replaces its old version.
 */
const CANVAS_STYLES = [
  "const link=(file)=>document.querySelector('link[data-cms-code=\"'+file+'\"]')?Promise.resolve():",
  'new Promise((done)=>{const el=document.createElement("link");el.rel="stylesheet";',
  'el.href=new URL("./"+file,import.meta.url).href;el.dataset.cmsCode=file;',
  "el.onload=el.onerror=()=>done();document.head.append(el)});\n",
  'const sweep=()=>{for(const el of document.querySelectorAll("link[data-cms-code]"))',
  "if(!sheets.has(el.dataset.cmsCode))el.remove()};\n",
  "const styled=(files,load)=>async()=>{",
  "const[module]=await Promise.all([load(),...files.map(link)]);sweep();return module};\n",
].join("");

/**
 * The code components of one site: found under `code/components/`, bundled, loaded for
 * server rendering, and described to the Studio.
 *
 * Two things come from each build:
 *
 *   browser    one module per component plus shared chunks and the style sheets the
 *              components import, each named by its content hash, served at
 *              `/_code/<name>` and kept under `.cms/build/browser/` (never committed).
 *              Next to them: `canvas-<hash>.js`, the module the canvas imports (tag ->
 *              loader), the islands runtime, and `islands-<hash>.js`, the script of a
 *              published page, which loads and hydrates only the components that page
 *              contains.
 *   server     the same components as one script, run in memory, which the Engine uses
 *              to render pages and to read each component's `props` schema. A build that
 *              is replaced is let go of with everything it loaded (see `bundleServer`).
 *
 * A build that fails changes nothing that works. The components that still build are
 * built without the broken one and stay live; the broken one is listed with its error
 * (the canvas draws that in its place) and keeps being rendered on the server by its
 * last version that did build, so a typo never takes a page down.
 *
 * Because file names are content hashes, a component that did not change keeps its
 * URL across rebuilds: the canvas gets the very same module again and React keeps
 * that component's state, while a changed one is imported fresh.
 *
 * A changed component takes over from its old version in place and keeps its state when
 * the new code uses the same hooks; otherwise it is mounted anew. That is done in the
 * canvas (apps/canvas/src/components.tsx, "Refresh"), from the outside, and needs nothing
 * from here: the bundles are the ones a published page gets, byte for byte.
 *
 * Why not React Refresh itself. It works only with the development build of `react-dom`
 * (the production build has no `scheduleRefresh` for it to call), and its runtime has to
 * be installed into the page before `react-dom` is evaluated. Both are properties of the
 * canvas app, which loads the one React every bundle shares, and that app runs the
 * production build on purpose: it is the React published pages run, which is what keeps
 * the canvas and the published page the same. Compiling bundles with the refresh
 * transform here would also make the canvas run other code than the page that ships.
 */
export class ComponentHost {
  private current: Generation;
  private previous: Generation | undefined;
  private version = 0;
  private lastInputs: string | undefined;
  private lastOutputs: string | undefined;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private forced = false;
  private closed = false;
  private cleaned = false;
  private readonly listeners = new Set<(state: ComponentsState) => void>();
  private readonly renderProblems = new Map<string, ComponentProblem>();
  private readonly defaultExport = new Map<string, { stamp: string; yes: boolean }>();
  /** How long the last build took, from the first look at the disk to the new state. */
  lastBuildMs = 0;

  constructor(
    readonly dir: string,
    private readonly options: ComponentHostOptions = {},
  ) {
    this.current = this.emptyGeneration();
  }

  private get buildDir(): string {
    return join(this.dir, ".cms", "build");
  }

  get state(): ComponentsState {
    return {
      version: this.version,
      module: this.current.module,
      components: this.current.infos,
    };
  }

  get problems(): ComponentProblem[] {
    return [...this.current.problems, ...this.renderProblems.values()];
  }

  /** For rendering published pages. A new object whenever the output would differ. */
  get publish(): PublishKit {
    return this.current.kit;
  }

  /** A file served under `/_code/`. The previous build's files stay available for a page still loading. */
  file(name: string): Bytes | undefined {
    return this.current.files.get(name) ?? this.previous?.files.get(name);
  }

  subscribe(listener: (state: ComponentsState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A file under the site changed: rebuild once the burst of events has passed. */
  touch(): void {
    if (this.closed) return;
    this.forced = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, this.options.debounceMs ?? 15);
  }

  /**
   * Look at the disk and rebuild if anything a bundle is made of has changed.
   * Never rejects: what goes wrong becomes a problem.
   */
  refresh(): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.closed) return;
      try {
        await this.build();
      } catch (error) {
        this.current.problems = [{ message: `components could not be built: ${messageOf(error)}` }];
        this.options.onProblems?.(this.problems);
      }
    });
    return this.chain;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    await this.chain;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------

  private emptyGeneration(): Generation {
    const generation: Generation = {
      components: [],
      files: new Map(),
      browser: EMPTY_BUNDLE,
      runtimeFile: undefined,
      module: null,
      server: {},
      infos: [],
      problems: [],
      islands: new Map(),
      kit: undefined as never,
    };
    generation.kit = this.kitFor(generation);
    return generation;
  }

  /** Every file a bundle could be made of, with its time and size; and the component candidates. */
  private async scan(): Promise<{ inputs: string; candidates: string[] }> {
    const stamps: string[] = [];
    const candidates: string[] = [];
    const note = async (path: string, file: string) => {
      const info = await stat(file).catch(() => undefined);
      if (!info?.isFile()) return undefined;
      const stamp = `${info.mtimeMs}:${info.size}`;
      stamps.push(`${path}:${stamp}`);
      return stamp;
    };
    for (const path of BUILD_INPUTS) await note(path, join(this.dir, path));

    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await readdir(join(this.dir, "code"), { recursive: true, withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !SOURCE.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const path = relative(this.dir, file).replaceAll(sep, "/");
      if (path.includes("/node_modules/")) continue;
      const stamp = await note(path, file);
      if (stamp === undefined || !isComponentFile(path)) continue;
      if (await this.hasDefaultExport(path, file, stamp)) candidates.push(path);
    }
    return { inputs: stamps.sort().join("\n"), candidates };
  }

  /**
   * A file under `code/components/` is a component when it has a default export; a file
   * of shared helpers is not. A file that cannot be parsed counts, so its error is shown.
   */
  private async hasDefaultExport(path: string, file: string, stamp: string): Promise<boolean> {
    const known = this.defaultExport.get(path);
    if (known?.stamp === stamp) return known.yes;
    let yes = true;
    try {
      const loader = extname(path).slice(1) as "tsx" | "jsx" | "ts" | "js";
      const scanned = new Bun.Transpiler({ loader }).scan(await readFile(file, "utf8"));
      yes = scanned.exports.includes("default");
    } catch {
      yes = true;
    }
    this.defaultExport.set(path, { stamp, yes });
    return yes;
  }

  private async bundleBoth(
    components: readonly NamedComponent[],
    held: ReadonlySet<string>,
  ): Promise<
    | { ok: true; browser: Bundle; server: ServerModules; serverHash: string }
    | { ok: false; problems: BundleProblem[] }
  > {
    const [browser, server] = await Promise.all([
      bundle(this.dir, components, held),
      bundleServer(this.dir, components, held),
    ]);
    if (browser.ok && server.ok)
      return {
        ok: true,
        browser: browser.bundle,
        server: server.modules,
        serverHash: server.hash,
      };
    return {
      ok: false,
      problems: [...(browser.ok ? [] : browser.problems), ...(server.ok ? [] : server.problems)],
    };
  }

  private async build(): Promise<void> {
    const started = performance.now();
    const forced = this.forced;
    this.forced = false;
    const { inputs: files, candidates } = await this.scan();
    const held = new Set(Object.keys(await heldFiles(this.dir)));
    const inputs = [files, ...[...held].sort()].join("\n");
    if (!forced && inputs === this.lastInputs) return;
    this.lastInputs = inputs;

    const named = assignTags(candidates);
    const problems: ComponentProblem[] = [...named.problems];
    const errors = new Map<string, ComponentError>();
    const fail = (component: NamedComponent, found: readonly BundleProblem[]) => {
      // The first error is the one to fix; the rest usually follow from it.
      const first = found[0];
      const error: ComponentError = {
        file: first?.file ?? component.file,
        ...(first?.file !== undefined && first.line !== undefined ? { line: first.line } : {}),
        message: first?.message ?? "this component could not be built",
      };
      errors.set(component.tag, error);
      problems.push(error);
    };

    let good = named.components;
    let built = await this.bundleBoth(good, held);
    if (!built.ok && good.length > 1) {
      // One build holds every component, so one broken file fails them all. Build each
      // alone to learn which are broken, then build the rest together.
      const alone = await Promise.all(good.map((component) => this.bundleBoth([component], held)));
      alone.forEach((result, index) => {
        if (!result.ok) fail(good[index]!, result.problems);
      });
      if (errors.size === 0) for (const component of good) fail(component, built.problems);
      good = good.filter((component) => !errors.has(component.tag));
      built = await this.bundleBoth(good, held);
    }
    if (!built.ok) {
      for (const component of good) fail(component, built.problems);
      good = [];
      built = await this.bundleBoth(good, held);
    }
    if (!built.ok) throw new Error("an empty build failed");

    const outputs = JSON.stringify([
      named,
      [...errors],
      [...built.browser.files.keys()].sort(),
      [...built.browser.held],
      built.serverHash,
    ]);
    if (outputs === this.lastOutputs) return;

    const generation = await this.assemble(named.components, good, built, errors, problems);
    this.lastOutputs = outputs;
    this.previous = this.current;
    this.current = generation;
    this.renderProblems.clear();
    this.version++;
    await this.persist(generation);
    this.lastBuildMs = performance.now() - started;
    this.options.onProblems?.(this.problems);
    const state = this.state;
    for (const listener of [...this.listeners]) listener(state);
  }

  private async assemble(
    all: readonly NamedComponent[],
    good: readonly NamedComponent[],
    built: { browser: Bundle; server: ServerModules },
    errors: ReadonlyMap<string, ComponentError>,
    problems: ComponentProblem[],
  ): Promise<Generation> {
    const before = new Map(this.current.infos.map((info) => [info.tag, info]));
    const server: ComponentMap = {};
    const loaded = new Map<string, { props: PropSchema; slot: boolean }>();

    if (good.length > 0) {
      installServerRuntime();
      for (const component of good) {
        const file = built.browser.held.get(component.tag);
        if (file !== undefined) {
          problems.push({
            file,
            message: `${component.name} is left out of published pages until somebody allows this code: an AI wrote it`,
          });
          continue;
        }
        try {
          const load = Object.hasOwn(built.server, component.tag)
            ? built.server[component.tag]
            : undefined;
          if (!load) throw new Error("the server bundle does not contain it");
          const module = await load();
          if (!isComponent(module.default))
            throw new Error("the default export is not a React component");
          server[component.tag] = module.default;
          const props = readSchema(component.file, module.props, problems);
          loaded.set(component.tag, {
            props,
            slot: drawsChildren(module.default, defaultProps(props)),
          });
        } catch (error) {
          problems.push({
            file: component.file,
            message: `this component could not be loaded on the server, so it is left out of published pages: ${messageOf(error)}`,
          });
        }
      }
    }

    const infos: ComponentInfo[] = [];
    for (const component of all) {
      const now = loaded.get(component.tag);
      const was = before.get(component.tag);
      const error = errors.get(component.tag);
      // While a component is broken its controls and its last good server version stay.
      const last = this.current.server[component.tag];
      // Not while it is held: its new code for the browser would go out with it.
      if (!Object.hasOwn(server, component.tag) && last && !built.browser.held.has(component.tag))
        server[component.tag] = last;
      infos.push({
        tag: component.tag,
        name: component.name,
        file: component.file,
        props: now?.props ?? was?.props ?? {},
        slot: now?.slot ?? was?.slot ?? false,
        ...(error ? { error } : {}),
      });
    }

    const files = new Map(built.browser.files);
    let runtimeFile: string | undefined;
    let module: string | null = null;
    if (good.length > 0) {
      const runtime = encoder.encode(await islandsRuntime());
      runtimeFile = `runtime-${contentHash(runtime)}.js`;
      files.set(runtimeFile, runtime);
      const sheets = [...new Set([...built.browser.styles.values()].flat())].sort();
      const loaders = good
        .map((c) => {
          const load = `()=>import("./${built.browser.entries.get(c.tag)}")`;
          const styles = built.browser.styles.get(c.tag);
          return `${JSON.stringify(c.tag)}:${styles ? `styled(${JSON.stringify(styles)},${load})` : load}`;
        })
        .join(",");
      // A site without style sheets gets the module it always got, byte for byte.
      const styling =
        sheets.length > 0
          ? `const sheets=new Set(${JSON.stringify(sheets)});\n${CANVAS_STYLES}`
          : "";
      const text = `${styling}export const loaders={${loaders}};\n`;
      const name = `canvas-${contentHash(text)}.js`;
      files.set(name, encoder.encode(text));
      module = `${CODE_PATH}${name}`;
    }

    const generation: Generation = {
      components: [...good],
      files,
      browser: built.browser,
      runtimeFile,
      module,
      server,
      infos,
      problems,
      islands: new Map(),
      kit: undefined as never,
    };
    generation.kit = this.kitFor(generation);
    return generation;
  }

  private kitFor(generation: Generation): PublishKit {
    return {
      components: generation.server,
      assets: (tags) => this.assets(generation, tags),
      onError: (tag, error) => {
        const file = generation.infos.find((info) => info.tag === tag)?.file;
        const problem: ComponentProblem = {
          ...(file === undefined ? {} : { file }),
          message: `<${tag}> threw while a page was rendered, so it was left out: ${messageOf(error)}`,
        };
        if (this.renderProblems.get(tag)?.message === problem.message) return;
        this.renderProblems.set(tag, problem);
        this.options.onProblems?.(this.problems);
      },
    };
  }

  /**
   * The islands script for a page with these components. It imports the runtime (which
   * holds React), then only the chunks of components that are on the page, and hydrates
   * them. One script per set of tags, named by its content, so pages share it.
   */
  private assets(
    generation: Generation,
    tags: readonly string[],
  ): { head: string; files: Map<string, Bytes> } {
    const files = new Map<string, Bytes>();
    const runtime = generation.runtimeFile;
    const used = [...new Set(tags)].filter((tag) => generation.browser.entries.has(tag)).sort();
    if (used.length === 0 || runtime === undefined) return { head: "", files };

    // Each sheet once, however many of the page's components import it, and before the
    // script: the server-rendered markup is styled from the first paint, and stays
    // styled if the script never runs.
    const sheets = [...new Set(used.flatMap((tag) => generation.browser.styles.get(tag) ?? []))];
    const styles = sheets
      .map((file) => `<link rel="stylesheet" href="${CODE_PATH}${file}"/>`)
      .join("");

    const key = used.join(" ");
    let name = generation.islands.get(key);
    if (name === undefined) {
      const loaders = used
        .map(
          (tag) => `${JSON.stringify(tag)}:()=>import("./${generation.browser.entries.get(tag)}")`,
        )
        .join(",");
      const text =
        `import{hydrateIslands}from"./${runtime}";\n` +
        `const loaders={${loaders}};\n` +
        "const components={};\n" +
        'const tags=new Set([...document.querySelectorAll("[data-island]")].map((el)=>el.getAttribute("data-island")));\n' +
        "await Promise.all([...tags].map(async(tag)=>{if(!Object.hasOwn(loaders,tag))return;" +
        "try{components[tag]=(await loaders[tag]()).default}catch(error){console.error(error)}}));\n" +
        "hydrateIslands(components);\n";
      name = `islands-${contentHash(text)}.js`;
      const bytes = encoder.encode(text);
      generation.files.set(name, bytes);
      generation.islands.set(key, name);
      if (!this.options.ephemeral)
        void writeFile(join(this.buildDir, BROWSER_DIR, name), bytes).catch(() => {});
    }

    const chunks = used.map((tag) => generation.browser.entries.get(tag)!);
    for (const file of [name, runtime, ...closure(generation.browser, [...chunks, ...sheets])])
      files.set(file, generation.files.get(file)!);
    // Preloading starts the downloads the script would otherwise only discover one
    // after another: runtime first, then each component.
    const preload = [runtime, ...chunks]
      .map((file) => `<link rel="modulepreload" href="${CODE_PATH}${file}"/>`)
      .join("");
    return {
      head: `${styles}${preload}<script type="module" src="${CODE_PATH}${name}"></script>`,
      files,
    };
  }

  /** Keep `.cms/build/browser` in step with this build and the one before it. */
  private async persist(generation: Generation): Promise<void> {
    if (this.options.ephemeral) return;
    if (!this.cleaned) {
      this.cleaned = true;
      await rm(join(this.buildDir, LEGACY_SERVER_DIR), { recursive: true, force: true }).catch(
        () => {},
      );
    }
    const browserRoot = join(this.buildDir, BROWSER_DIR);
    await mkdir(browserRoot, { recursive: true });
    const wanted = new Set([...generation.files.keys(), ...(this.previous?.files.keys() ?? [])]);
    const present = new Set(await readdir(browserRoot).catch(() => [] as string[]));
    for (const [name, bytes] of generation.files)
      if (!present.has(name)) await writeFile(join(browserRoot, name), bytes);
    for (const name of present)
      if (!wanted.has(name)) await rm(join(browserRoot, name), { force: true }).catch(() => {});
  }
}
