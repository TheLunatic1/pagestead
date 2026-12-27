import { afterAll, expect, test } from "bun:test";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import type { ComponentsMessage } from "@pagestead/canvas-protocol";
import { serializeSite } from "@pagestead/source";
import { folderAssets } from "./assets.ts";
import { build } from "./build/index.ts";
import { main } from "./cli.ts";
import { ComponentHost } from "./components/host.ts";
import { assignTags, isComponentFile, tagForFile } from "./components/naming.ts";
import { SDK_SOURCE, SHIM_EXPORTS, shimSource } from "./components/shims.ts";
import { loadSite } from "./site.ts";
import { cleanup, openSync, startEngine, type TestEngine, tempDir, until } from "./testing.ts";

afterAll(cleanup);

const DEMO = join(import.meta.dir, "../../../templates/components-demo");
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/** A copy of the components demo starter that a test may change. */
async function demoSite(): Promise<string> {
  const dir = await tempDir("components");
  await cp(DEMO, dir, { recursive: true });
  return dir;
}

async function component(dir: string, name: string, source: string): Promise<string> {
  const file = join(dir, "code", "components", ...name.split("/"));
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, source);
  return file;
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

const COUNTER = (label: string) => `import { useState } from "react";
export const props = { start: { type: "number", default: 0 } };
export default function Counter({ start = 0 }) {
  const [count, setCount] = useState(start);
  return <button type="button" onClick={() => setCount(count + 1)}>${label} {count}</button>;
}
`;

test("a component's tag is c- plus its file name in kebab case", () => {
  const tag = (name: string) => tagForFile(`code/components/${name}`);
  expect(tag("Hello.tsx")).toBe("c-hello");
  expect(tag("Hero3D.tsx")).toBe("c-hero3d");
  expect(tag("HeroBanner.jsx")).toBe("c-hero-banner");
  expect(tag("HTMLBlock.tsx")).toBe("c-html-block");
  expect(tag("myCard.ts")).toBe("c-my-card");
  expect(tag("pricing_table.tsx")).toBe("c-pricing-table");
  expect(tag("pricing table.v2.tsx")).toBe("c-pricing-table-v2");
  expect(tag("Card2Up.tsx")).toBe("c-card2up");
  expect(tag("3DScene.js")).toBe("c-3d-scene");
  // A folder names its index file; the folders above it do not count.
  expect(tag("Hero/index.tsx")).toBe("c-hero");
  expect(tag("marketing/landing/PriceList.tsx")).toBe("c-price-list");
  // Nothing a tag could be made of.
  expect(tag("index.tsx")).toBeUndefined();
  expect(tag("+.tsx")).toBeUndefined();
  expect(tag("日本語.tsx")).toBeUndefined();

  expect(isComponentFile("code/components/Hello.tsx")).toBe(true);
  expect(isComponentFile("code/components/Hello.test.tsx")).toBe(false);
  expect(isComponentFile("code/components/types.d.ts")).toBe(false);
  expect(isComponentFile("code/components/_shared/Button.tsx")).toBe(false);
  expect(isComponentFile("code/components/Hello.css")).toBe(false);
  expect(isComponentFile("code/lib/Hello.tsx")).toBe(false);
});

test("two files that want the same tag: the first in path order keeps it", () => {
  const files = [
    "code/components/marketing/Hero.tsx",
    "code/components/hero.jsx",
    "code/components/Hero.tsx",
    "code/components/Card.tsx",
    "code/components/+.tsx",
  ];
  const forwards = assignTags(files);
  // Whatever order the disk lists them in.
  expect(assignTags([...files].reverse())).toEqual(forwards);
  expect(forwards.components).toEqual([
    { tag: "c-card", name: "Card", file: "code/components/Card.tsx" },
    { tag: "c-hero", name: "Hero", file: "code/components/Hero.tsx" },
  ]);
  expect(forwards.problems.map((problem) => problem.file)).toEqual([
    "code/components/+.tsx",
    "code/components/hero.jsx",
    "code/components/marketing/Hero.tsx",
  ]);
  expect(forwards.problems[1]?.message).toContain(
    "<c-hero> already belongs to code/components/Hero.tsx",
  );
});

test("the React shims name every export of the installed React, and the SDK stand-in matches the SDK", async () => {
  for (const specifier of ["react", "react/jsx-runtime", "react-dom", "react-dom/client"]) {
    const real = Object.keys(await import(specifier)).filter(
      // `default` is handled apart; `browser` is the package's own build marker.
      (name) => name !== "default" && name !== "browser",
    );
    expect(real.filter((name) => !SHIM_EXPORTS[specifier]?.includes(name))).toEqual([]);
    expect(shimSource(specifier)).toContain('Symbol.for("cms.runtime")');
  }
  expect(shimSource("react/jsx-dev-runtime")).toContain("jsxDEV");

  const sdk = await import("@pagestead/sdk");
  const dir = await tempDir("sdk");
  await writeFile(join(dir, "sdk.mjs"), SDK_SOURCE);
  const standIn = await import(join(dir, "sdk.mjs"));
  expect(Object.keys(standIn).sort()).toEqual(Object.keys(sdk).sort());
  const schema = { title: { type: "text" } } as const;
  expect(standIn.defineProps(schema)).toBe(sdk.defineProps(schema));
});

test("discovery: components are the files with a default export; helpers and tests are not", async () => {
  const dir = await tempDir("discovery");
  await component(dir, "Hello.tsx", "export default function Hello() { return <p>hello</p>; }\n");
  await component(dir, "Hero/index.tsx", "export default () => <header>hero</header>;\n");
  await component(dir, "deep/er/PriceList.jsx", "export default () => <ul />;\n");
  await component(dir, "format.ts", "export const money = (n: number) => `$${n}`;\n");
  await component(dir, "_parts/Button.tsx", "export default () => <button />;\n");
  await component(dir, "Hello.test.tsx", "export default () => null;\n");
  await writeFile(join(dir, "code", "notes.txt"), "not code");

  const host = new ComponentHost(dir, { ephemeral: true });
  await host.refresh();
  expect(host.problems).toEqual([]);
  expect(host.state.components.map(({ tag, name, file }) => ({ tag, name, file }))).toEqual([
    { tag: "c-hello", name: "Hello", file: "code/components/Hello.tsx" },
    { tag: "c-hero", name: "Hero", file: "code/components/Hero/index.tsx" },
    { tag: "c-price-list", name: "PriceList", file: "code/components/deep/er/PriceList.jsx" },
  ]);
  expect(host.state.module).toMatch(/^\/_code\/canvas-[0-9a-f]+\.js$/);
  await host.close();
  // Nothing is left behind by a one-off build.
  expect(await readdir(join(dir, ".cms", "build", "server")).catch(() => [])).toEqual([]);

  // A site without code has no components and no module, and that is not a problem.
  const empty = new ComponentHost(await tempDir("empty"), { ephemeral: true });
  await empty.refresh();
  expect(empty.state).toEqual({ version: 1, module: null, components: [] });
  expect(empty.problems).toEqual([]);
  await empty.close();
});

test("the demo components: schema, children, and one React shared with the renderer", async () => {
  const dir = await demoSite();
  const host = new ComponentHost(dir);
  await host.refresh();
  expect(host.problems).toEqual([]);
  const [card, counter] = host.state.components;
  expect(card).toMatchObject({ tag: "c-card", name: "Card", slot: true });
  expect(card?.props).toEqual({
    title: { type: "text", default: "A card" },
    featured: { type: "boolean", default: false },
  });
  expect(counter).toMatchObject({ tag: "c-counter", slot: false });
  expect(counter?.props.tone).toEqual({
    type: "select",
    options: ["light", "dark"],
    default: "light",
  });
  expect(counter?.props.step).toEqual({ type: "number", default: 1, min: 1 });

  // The browser half is on disk under .cms/build; the server half exists in memory only.
  const browser = await readdir(join(dir, ".cms", "build", "browser"));
  const canvasModule = host.state.module!.split("/").pop()!;
  expect(browser).toContain(canvasModule);
  expect(browser.some((name) => /^Counter-.+\.js$/.test(name))).toBe(true);
  expect(browser.some((name) => /^runtime-.+\.js$/.test(name))).toBe(true);
  expect(await readdir(join(dir, ".cms", "build"))).toEqual(["browser"]);

  // The canvas module maps tags to loaders of the component chunks.
  const manifest = text(host.file(canvasModule));
  expect(manifest).toMatch(/"c-counter":\(\)=>import\("\.\/Counter-[a-z0-9]+\.js"\)/);
  expect(manifest).toContain('"c-card"');

  // No component chunk carries React: each reads it from the host. The runtime does.
  for (const name of browser.filter((file) => !file.startsWith("runtime-"))) {
    const code = text(host.file(name));
    expect(code).not.toContain("react.production");
    expect(code.length).toBeLessThan(6000);
  }
  const counterChunk = browser.find((name) => name.startsWith("Counter-"))!;
  const chunks = [counterChunk, ...browser.filter((name) => name.startsWith("chunk-"))];
  expect(chunks.some((name) => text(host.file(name)).includes('Symbol.for("cms.runtime")'))).toBe(
    true,
  );
  const runtime = text(host.file(browser.find((name) => name.startsWith("runtime-"))!));
  expect(runtime).toContain("hydrateIslands");
  expect(runtime.length).toBeGreaterThan(100_000);

  // Hooks run on the server because the bundle uses the Engine's own React.
  const loaded = await loadSite(dir);
  const pageId = Object.keys(loaded.doc!.pages)[0]!;
  const { renderPage } = await import("./preview.ts");
  const html = renderPage(loaded.doc!, pageId, host.publish);
  expect(html).toContain('<cms-island data-island="c-counter"');
  expect(html).toContain("<output>0</output>");
  expect(html).toContain("Add <!-- -->1");
  // Page elements inside the card are its children, rendered in the component's own markup.
  expect(html).toMatch(
    /<div class="card-body"><cms-slot><p>This paragraph is a page element inside a React component\.<\/p><\/cms-slot><\/div>/,
  );
  expect(host.problems).toEqual([]);
  await host.close();
});

test("the demo starter in the repo is a valid site in the exact form the Engine writes", async () => {
  const loaded = await loadSite(DEMO);
  expect(loaded.problems).toEqual([]);
  expect(serializeSite(loaded.doc!)).toEqual(loaded.files);
  const tags = Object.values(loaded.doc!.nodes)
    .filter((node) => node.kind === "code-component")
    .map((node) => node.tag);
  expect(tags.sort()).toEqual(["c-card", "c-counter"]);
  // The starter is committed without build output.
  expect(await readdir(DEMO)).not.toContain(".cms");
});

test("a build error is data: recorded with file and line, the rest stays live, the last good version keeps rendering", async () => {
  const dir = await tempDir("broken");
  const file = await component(dir, "Counter.tsx", COUNTER("Count"));
  await component(
    dir,
    "Card.tsx",
    'export default ({ children }) => <div className="card">{children}</div>;\n',
  );
  const reported: unknown[] = [];
  const host = new ComponentHost(dir, { onProblems: (problems) => reported.push(problems) });
  await host.refresh();
  const good = host.state;
  const render = async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    return renderToStaticMarkup(createElement(host.publish.components["c-counter"]!, { start: 4 }));
  };
  expect(await render()).toBe('<button type="button">Count 4</button>');

  // Line 5 is where the JSX is left open.
  await writeFile(file, COUNTER("Count").replace("</button>", "</buton>"));
  await host.refresh();
  expect(host.problems).toHaveLength(1);
  expect(host.problems[0]).toMatchObject({ file: "code/components/Counter.tsx", line: 5 });
  expect(host.problems[0]?.message).toMatch(/button|buton|closing tag/i);
  expect(reported.at(-1)).toEqual(host.problems);

  const broken = host.state;
  expect(broken.version).toBeGreaterThan(good.version);
  const counter = broken.components.find((info) => info.tag === "c-counter")!;
  expect(counter.error).toMatchObject({ file: "code/components/Counter.tsx", line: 5 });
  // Its controls stay, the other component is untouched and still loadable by the canvas.
  expect(counter.props).toEqual({ start: { type: "number", default: 0 } });
  expect(broken.components.find((info) => info.tag === "c-card")?.error).toBeUndefined();
  const manifest = text(host.file(broken.module!.split("/").pop()!));
  expect(manifest).toContain('"c-card"');
  expect(manifest).not.toContain('"c-counter"');
  // What a page already in a browser asked for is still served.
  expect(host.file(good.module!.split("/").pop()!)).toBeDefined();
  // Published pages keep the last version that built.
  expect(await render()).toBe('<button type="button">Count 4</button>');

  // An import that cannot be resolved is the same kind of error.
  await writeFile(file, `import "./no-such-file";\n${COUNTER("Count")}`);
  await host.refresh();
  expect(host.problems[0]).toMatchObject({ file: "code/components/Counter.tsx", line: 1 });
  expect(host.problems[0]?.message).toContain("no-such-file");

  await writeFile(file, COUNTER("Total"));
  await host.refresh();
  expect(host.problems).toEqual([]);
  expect(host.state.components.every((info) => info.error === undefined)).toBe(true);
  expect(await render()).toBe('<button type="button">Total 4</button>');
  await host.close();
});

test("a site that is broken from the start still serves, and says what is wrong", async () => {
  const dir = await demoSite();
  await component(dir, "Counter.tsx", "export default function Counter() { return <div>; }\n");
  const engine = await startEngine(dir, { site: { watch: false } });
  const problems = engine.site.problems.filter((problem) => problem.kind === "component");
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatchObject({ file: "code/components/Counter.tsx", line: 1 });

  const page = await fetch(`${engine.url}/`);
  expect(page.status).toBe(200);
  const html = await page.text();
  // The card works; the counter has never built, so there is nothing of it to show.
  expect(html).toContain('data-island="c-card"');
  expect(html).not.toContain('data-island="c-counter"');
  const site = (await (await engine.api("/_api/site")).json()) as { problems: unknown[] };
  expect(site.problems).toHaveLength(1);

  // `pagestead check` is how CI finds it.
  const errors: string[] = [];
  const code = await main(["check", dir], {
    stdout: () => {},
    stderr: (line) => errors.push(line),
    env: {},
  });
  expect(code).toBe(1);
  expect(errors.join("")).toContain("code/components/Counter.tsx:1:");
});

test("a component that throws while rendering costs only itself, and is reported", async () => {
  const dir = await demoSite();
  await component(
    dir,
    "Counter.tsx",
    'export default function Counter() { throw new Error("no data today"); }\n',
  );
  const engine = await startEngine(dir, { site: { watch: false } });
  expect(engine.site.problems).toEqual([]);
  const html = await (await fetch(`${engine.url}/`)).text();
  expect(html).toContain("Components demo");
  expect(html).toContain('data-island="c-card"');
  expect(html).not.toContain('data-island="c-counter"');
  const [problem] = engine.site.problems;
  expect(problem).toMatchObject({ kind: "component", file: "code/components/Counter.tsx" });
  expect(problem?.message).toContain("no data today");
});

test("imports resolve from the site's own node_modules, and nothing of the Engine's environment leaks in", async () => {
  const dir = await tempDir("deps");
  await mkdir(join(dir, "node_modules", "tiny-greeting"), { recursive: true });
  await writeFile(
    join(dir, "node_modules", "tiny-greeting", "package.json"),
    JSON.stringify({ name: "tiny-greeting", version: "1.0.0", main: "index.js" }),
  );
  await writeFile(
    join(dir, "node_modules", "tiny-greeting", "index.js"),
    'const React = require("react");\nexports.greet = (name) => React.createElement("b", null, "hello " + name);\n',
  );
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ dependencies: { "tiny-greeting": "1.0.0" } }),
  );
  await component(
    dir,
    "Greeting.tsx",
    'import { greet } from "tiny-greeting";\nexport default function Greeting({ name = "you" }) {\n  return <p data-secret={process.env.CMS_TEST_SECRET}>{greet(name)}</p>;\n}\n',
  );
  process.env.CMS_TEST_SECRET = "s3cr3t-engine-value";
  const host = new ComponentHost(dir, { ephemeral: true });
  try {
    await host.refresh();
  } finally {
    delete process.env.CMS_TEST_SECRET;
  }
  expect(host.problems).toEqual([]);
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  // The package's own `require("react")` got the Engine's React too: one instance.
  expect(
    renderToStaticMarkup(createElement(host.publish.components["c-greeting"]!, { name: "Ada" })),
  ).toBe("<p><b>hello Ada</b></p>");
  const { files } = host.publish.assets(["c-greeting"]);
  expect(files.size).toBeGreaterThan(2);
  for (const bytes of files.values()) expect(text(bytes)).not.toContain("s3cr3t-engine-value");
  await host.close();
});

test("GET /_api/components, the sync socket and /_code serve what the Studio and canvas need", async () => {
  const dir = await demoSite();
  const canvas = await tempDir("canvas");
  await writeFile(join(canvas, "index.html"), "<!doctype html><title>Canvas</title>");
  const engine = await startEngine(dir, {
    engine: { canvasAssets: folderAssets(canvas) },
  });

  expect((await engine.api("/_api/components", { token: null })).status).toBe(401);
  const listed = (await (await engine.api("/_api/components")).json()) as ComponentsMessage;
  expect(listed.components.map((info) => info.tag)).toEqual(["c-card", "c-counter"]);
  expect(listed.components[1]).toMatchObject({
    name: "Counter",
    file: "code/components/Counter.tsx",
    slot: false,
  });
  expect(Object.keys(listed.components[1]!.props)).toEqual(["label", "start", "step", "tone"]);
  expect(listed.module).toMatch(/^\/_code\/canvas-/);

  // The module and what it imports are public, cacheable, and readable cross-origin
  // (the canvas has an opaque origin).
  const module = await fetch(`${engine.url}${listed.module}`, { headers: { Origin: "null" } });
  expect(module.status).toBe(200);
  expect(module.headers.get("content-type")).toContain("text/javascript");
  expect(module.headers.get("access-control-allow-origin")).toBe("*");
  expect(module.headers.get("cache-control")).toContain("immutable");
  expect(module.headers.get("x-content-type-options")).toBe("nosniff");
  const chunk = /import\("\.\/(Counter-[a-z0-9]+\.js)"\)/.exec(await module.text())![1]!;
  expect((await fetch(`${engine.url}/_code/${chunk}`)).status).toBe(200);
  expect((await fetch(`${engine.url}/_code/nope.js`)).status).toBe(404);
  expect((await fetch(`${engine.url}/_code/..%2f..%2fsite.db`)).status).toBe(404);

  // The canvas policy allows scripts from this origin only, which covers /_code/, and
  // still nothing inline, no eval, and no network access for the code that runs there.
  const policy = (await fetch(`${engine.url}/_canvas/`)).headers.get("content-security-policy")!;
  const scripts = policy.split("; ").find((part) => part.startsWith("script-src"))!;
  expect(scripts).toBe(`script-src 'self' ${engine.url}`);
  expect(policy).toContain("sandbox allow-scripts;");
  expect(policy).toContain("connect-src 'none'");

  // Over the socket: once after `welcome`, and again when a component file changes.
  const socket = await openSync(engine.url, { Authorization: `Bearer ${engine.token}` });
  const news = (match: (message: ComponentsMessage) => boolean) =>
    socket.next((message) => {
      const candidate = message as unknown as ComponentsMessage;
      return candidate.type === "components" && match(candidate);
    }) as unknown as Promise<ComponentsMessage>;
  const first = await news(() => true);
  expect(socket.messages[0]?.type).toBe("welcome");
  expect(first.version).toBe(listed.version);
  expect(first.module).toBe(listed.module);

  const source = await readFile(join(dir, "code/components/Counter.tsx"), "utf8");
  await writeFile(
    join(dir, "code/components/Counter.tsx"),
    source.replace(
      'label: { type: "text", default: "Clicks" }',
      'label: { type: "text", default: "Taps" }',
    ),
  );
  const second = await news((message) => message.version > first.version);
  expect(second.components[1]?.props.label).toEqual({ type: "text", default: "Taps" });
  expect(second.module).not.toBe(first.module);
  // The card did not change, so the canvas is pointed at the very same chunk for it.
  const cardChunk = (manifest: string) =>
    /"c-card":\(\)=>import\("\.\/([^"]+)"\)/.exec(manifest)![1];
  const before = await (await fetch(`${engine.url}${first.module}`)).text();
  const after = await (await fetch(`${engine.url}${second.module}`)).text();
  expect(cardChunk(after)).toBe(cardChunk(before)!);
  socket.close();
});

test("hot rebuild: from saving a component file to the new module being served", async () => {
  const dir = await demoSite();
  const engine = await startEngine(dir);
  const file = join(dir, "code/components/Counter.tsx");
  const source = await readFile(file, "utf8");
  // Let the watcher settle on the files the copy just created.
  await new Promise((done) => setTimeout(done, 300));

  const samples: number[] = [];
  for (let round = 0; round < 8; round++) {
    const version = engine.site.components.state.version;
    const marker = `Add-${round}`;
    const arrived = new Promise<number>((resolve) => {
      const stop = engine.site.components.subscribe((state) => {
        if (state.version <= version) return;
        stop();
        resolve(performance.now());
      });
    });
    const saved = performance.now();
    await writeFile(file, source.replace("Add {step}", `${marker} {step}`));
    const told = await arrived;
    // What the canvas does next: fetch the module, then the chunk that changed.
    const state = engine.site.components.state;
    const manifest = await (await fetch(`${engine.url}${state.module}`)).text();
    const chunk = /"c-counter":\(\)=>import\("\.\/([^"]+)"\)/.exec(manifest)![1]!;
    const code = await (await fetch(`${engine.url}/_code/${chunk}`)).text();
    const served = performance.now();
    expect(code).toContain(marker);
    expect(state.components.every((info) => info.error === undefined)).toBe(true);
    samples.push(served - saved);
    if (round === 0) expect(told - saved).toBeLessThan(1000);
    await new Promise((done) => setTimeout(done, 60));
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  console.log(
    `component save -> new module served: median ${median.toFixed(0)} ms, worst ${sorted.at(-1)!.toFixed(0)} ms ` +
      `(bundling alone: ${engine.site.components.lastBuildMs.toFixed(0)} ms)`,
  );
  // The canvas still has to import and draw within the 300 ms budget.
  expect(median).toBeLessThan(200);
});

test("static build of the demo: islands only on the page that needs them, reproducible, equal to the preview", async () => {
  const dir = await demoSite();
  const engine: TestEngine = await startEngine(dir, { site: { watch: false } });
  const about = await engine.command<{ rootNodeId: string }>("page.create", {
    path: "/about",
    title: "About",
  });
  await engine.command("node.insert", {
    parentId: about.rootNodeId,
    node: { tag: "p", text: "No components here." },
  });
  await engine.site.flush();

  const one = join(await tempDir("out"), "dist");
  const two = join(await tempDir("out"), "dist");
  const result = await build(engine.site, {
    target: "static",
    outDir: one,
    siteUrl: "https://example.com",
  });
  // The second build starts from the files alone, as `pagestead build` does.
  const loaded = await loadSite(dir);
  const again = await build(
    { dir, doc: loaded.doc! },
    { target: "static", outDir: two, siteUrl: "https://example.com" },
  );
  expect(result.warnings).toEqual([]);
  expect(again.warnings).toEqual([]);
  expect(again.files).toEqual(result.files);

  const first = await tree(one);
  const second = await tree(two);
  for (const [path, bytes] of first) expect(second.get(path)?.equals(bytes)).toBe(true);

  const scripts = result.files.filter((path) => path.endsWith(".js"));
  expect(scripts.every((path) => /^_code\/[A-Za-z0-9]+-[a-z0-9]+\.js$/.test(path))).toBe(true);
  expect(scripts.filter((path) => path.startsWith("_code/islands-"))).toHaveLength(1);
  expect(scripts.filter((path) => path.startsWith("_code/runtime-"))).toHaveLength(1);
  expect(scripts.some((path) => path.startsWith("_code/Counter-"))).toBe(true);
  expect(scripts.some((path) => path.startsWith("_code/Card-"))).toBe(true);
  // The module the canvas uses is not part of a published site.
  expect(scripts.some((path) => path.startsWith("_code/canvas-"))).toBe(false);
  expect(result.files).toContain(".nojekyll");

  const home = first.get("index.html")!.toString("utf8");
  const islands = scripts.find((path) => path.startsWith("_code/islands-"))!;
  expect(home.match(/<script/g)).toHaveLength(1);
  expect(home).toContain(`<script type="module" src="/${islands}"></script>`);
  expect(home).toContain('<cms-island data-island="c-counter" data-props="{&quot;');
  expect(home).toContain("&quot;label&quot;:&quot;Clicks&quot;");
  expect(home).toContain("<output>0</output>");
  expect(home).not.toContain("data-n");
  // React is in the runtime and nowhere else: one copy for every island.
  const withReact = scripts.filter((path) => first.get(path)!.includes("hydrateRoot"));
  expect(withReact).toEqual([scripts.find((path) => path.startsWith("_code/runtime-"))!]);
  // The islands script loads the runtime, then only the components a page has.
  const entry = first.get(islands)!.toString("utf8");
  expect(entry).toMatch(/^import\{hydrateIslands\}from"\.\/runtime-[0-9a-f]+\.js";/);
  expect(entry).toContain("document.querySelectorAll");

  // A page without a code component ships no JavaScript at all.
  for (const path of ["about/index.html", "404.html"]) {
    const html = first.get(path)!.toString("utf8");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("modulepreload");
  }

  // What the build wrote is what the preview serves, scripts included.
  expect(await (await fetch(`${engine.url}/`)).text()).toBe(home);
  expect(await (await fetch(`${engine.url}/about`)).text()).toBe(
    first.get("about/index.html")!.toString("utf8"),
  );
  for (const path of scripts) {
    const served = await fetch(`${engine.url}/${path}`);
    expect(Buffer.from(await served.arrayBuffer()).equals(first.get(path)!)).toBe(true);
  }

  // A site whose pages use no component gets no script files either.
  await rm(join(dir, "pages", "index.page.html"));
  await rm(join(dir, "pages", "index.page.css"));
  const bare = await loadSite(dir);
  const three = join(await tempDir("out"), "dist");
  const plain = await build({ dir, doc: bare.doc! }, { target: "static", outDir: three });
  expect(plain.files.some((path) => path.endsWith(".js") || path === ".nojekyll")).toBe(false);
});

test("where the site folder is does not change what a build writes", async () => {
  const trees: Map<string, Buffer>[] = [];
  for (const name of ["here", "somewhere-else/deeper"]) {
    const dir = join(await tempDir("place"), ...name.split("/"));
    await cp(DEMO, dir, { recursive: true });
    const loaded = await loadSite(dir);
    const out = join(await tempDir("out"), "dist");
    await build({ dir, doc: loaded.doc! }, { target: "static", outDir: out });
    trees.push(await tree(out));
  }
  const [first, second] = trees as [Map<string, Buffer>, Map<string, Buffer>];
  expect([...second.keys()].sort()).toEqual([...first.keys()].sort());
  expect([...first.keys()].some((path) => path.startsWith("_code/Counter-"))).toBe(true);
  for (const [path, bytes] of first) expect(second.get(path)?.equals(bytes)).toBe(true);
});

test("a style sheet a component imports is built once, linked once, and follows edits", async () => {
  const dir = await tempDir("styles");
  await mkdir(join(dir, "code", "components"), { recursive: true });
  await writeFile(join(dir, "code", "components", "shared.css"), ".shared { margin: 0 }\n");
  await writeFile(
    join(dir, "code", "components", "card.css"),
    '@import "./tokens.css";\n.card { color: var(--ink); padding: 12px }\n',
  );
  await writeFile(join(dir, "code", "components", "tokens.css"), ":root { --ink: #123456 }\n");
  await component(
    dir,
    "Card.tsx",
    'import "./shared.css";\nimport "./card.css";\nexport default () => <div className="card shared">card</div>;\n',
  );
  await component(
    dir,
    "Badge.tsx",
    'import "./shared.css";\nexport default () => <b className="shared">badge</b>;\n',
  );
  await component(dir, "Plain.tsx", "export default () => <i>plain</i>;\n");
  const host = new ComponentHost(dir);
  await host.refresh();
  expect(host.problems).toEqual([]);

  const kit = host.publish;
  const page = kit.assets(["c-card", "c-badge", "c-plain"]);
  const links = [...page.head.matchAll(/<link rel="stylesheet" href="\/_code\/([^"]+)"\/>/g)].map(
    (match) => match[1]!,
  );
  // The shared sheet is on the page once although two of its components import it, and
  // in import order: shared before card.
  expect(links).toHaveLength(2);
  expect(links[0]).toMatch(/^shared-[a-z0-9]{10}\.css$/);
  expect(links[1]).toMatch(/^card-[a-z0-9]{10}\.css$/);
  expect(page.head.indexOf("stylesheet")).toBeLessThan(page.head.indexOf("<script"));
  for (const link of links) expect(page.files.has(link)).toBe(true);
  expect(text(page.files.get(links[0]!))).toBe(".shared{margin:0}\n");
  // An @import is resolved at build time: one request, not a chain.
  const card = text(page.files.get(links[1]!));
  expect(card).toContain("--ink:#123456");
  expect(card).toContain(".card{");
  expect(card).not.toContain("@import");
  // A page gets only the sheets of the components it holds; one without CSS gets none.
  expect(kit.assets(["c-badge"]).head.match(/stylesheet/g)).toHaveLength(1);
  expect(kit.assets(["c-plain"]).head).not.toContain("stylesheet");
  // No CSS ends up in a script, on either side.
  for (const [name, bytes] of page.files)
    if (name.endsWith(".js") && !name.startsWith("runtime-"))
      expect(text(bytes)).not.toContain("margin");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  expect(renderToStaticMarkup(createElement(kit.components["c-card"]!))).toBe(
    '<div class="card shared">card</div>',
  );

  // The canvas loads the same files: a loader waits for its sheets, and only the
  // components that have any are wrapped.
  const canvas = text(host.file(host.state.module!.split("/").pop()!));
  expect(canvas).toContain(`"c-card":styled(${JSON.stringify(links)},()=>import(`);
  expect(canvas).toContain(`"c-badge":styled(${JSON.stringify([links[0]])},()=>import(`);
  expect(canvas).toMatch(/"c-plain":\(\)=>import\(/);
  expect(canvas).toContain(`new Set(${JSON.stringify([...links].sort())})`);
  const served = await readdir(join(dir, ".cms", "build", "browser"));
  for (const link of links) expect(served).toContain(link);

  // Editing a sheet gives it a new name; the untouched one keeps its own.
  await writeFile(join(dir, "code", "components", "tokens.css"), ":root { --ink: #654321 }\n");
  host.touch();
  await until(() => host.publish !== kit);
  const after = host.publish.assets(["c-card"]);
  const now = [...after.head.matchAll(/href="\/_code\/([^"]+\.css)"/g)].map((match) => match[1]!);
  expect(now[0]).toBe(links[0]!);
  expect(now[1]).not.toBe(links[1]!);
  expect(text(after.files.get(now[1]!))).toContain("#654321");

  // A CSS module cannot work this way, and says so instead of rendering without classes.
  await writeFile(join(dir, "code", "components", "x.module.css"), ".a { color: red }\n");
  await component(
    dir,
    "Modular.tsx",
    'import styles from "./x.module.css";\nexport default () => <i className={styles.a}>m</i>;\n',
  );
  await host.refresh();
  const modular = host.state.components.find((info) => info.tag === "c-modular");
  expect(modular?.error?.message).toContain("CSS modules are not supported");
  expect(host.state.components.find((info) => info.tag === "c-card")?.error).toBeUndefined();

  // A sheet that cannot be built is an error of the component that imports it.
  await rm(join(dir, "code", "components", "Modular.tsx"));
  await writeFile(join(dir, "code", "components", "card.css"), '@import "./no-such.css";\n');
  await host.refresh();
  expect(host.state.components.find((info) => info.tag === "c-card")?.error?.message).toContain(
    "no-such.css",
  );
  expect(host.state.components.find((info) => info.tag === "c-badge")?.error).toBeUndefined();
  await host.close();
});

test("a static build writes the style sheets and links them from the pages that use them", async () => {
  const dir = await demoSite();
  await writeFile(join(dir, "code", "components", "card.css"), ".card { border: 1px solid }\n");
  const cardFile = join(dir, "code", "components", "Card.tsx");
  await writeFile(cardFile, `import "./card.css";\n${await readFile(cardFile, "utf8")}`);
  const loaded = await loadSite(dir);
  const out = join(await tempDir("out"), "static");
  const result = await build({ dir, doc: loaded.doc! }, { target: "static", outDir: out });
  const sheet = result.files.find((path) => /^_code\/card-[a-z0-9]{10}\.css$/.test(path));
  expect(sheet).toBeDefined();
  expect(await readFile(join(out, sheet!), "utf8")).toContain(".card{border:1px solid}");
  const html = await readFile(join(out, "index.html"), "utf8");
  expect(html.split(`<link rel="stylesheet" href="/${sheet}"/>`)).toHaveLength(2);
});

test("a component that stops building leaves the page's other islands hydrating", async () => {
  const dir = await tempDir("islands");
  const file = await component(dir, "Counter.tsx", COUNTER("Count"));
  await component(dir, "Badge.tsx", "export default () => <b>badge</b>;\n");
  const host = new ComponentHost(dir);
  await host.refresh();
  const before = host.publish.assets(["c-badge", "c-counter"]);
  expect(before.head).toMatch(/Counter-[a-z0-9]+\.js/);

  await writeFile(file, COUNTER("Count").replace("</button>", "</buton>"));
  await host.refresh();
  const kit = host.publish;
  // The server still renders the last version that built, so the page shows it...
  expect(Object.keys(kit.components).sort()).toEqual(["c-badge", "c-counter"]);
  const page = kit.assets(["c-badge", "c-counter"]);
  const script = [...page.files.keys()].find((name) => name.startsWith("islands-"))!;
  const source = text(page.files.get(script));
  // ...and the script hydrates what it can: the broken component has no loader, and the
  // script skips an island it has no loader for instead of failing on it.
  expect(source).toContain('"c-badge":()=>import(');
  expect(source).not.toContain('"c-counter"');
  expect(source).toContain("if(!Object.hasOwn(loaders,tag))return;");
  // A chunk that fails to load or run is caught per component, before anything hydrates.
  expect(source).toMatch(/try\{components\[tag\]=\(await loaders\[tag\]\(\)\)\.default\}catch/);
  // Nothing the page links is missing from what is served.
  for (const name of page.head.matchAll(/\/_code\/([^"]+)"/g))
    expect(host.file(name[1]!)).toBeDefined();
  expect(page.head).not.toMatch(/Counter-/);
  await host.close();
});

test("rebuilding 200 times does not keep 200 builds: superseded server modules are released", async () => {
  const dir = await tempDir("leak");
  // A megabyte per build, held by the module itself, so a build that is kept shows.
  const source = (n: number) =>
    `const ballast = "x".repeat(1024 * 1024) + ${n};\n` +
    `export default function Big() { return <i>{ballast.length} ${n}</i>; }\n`;
  const file = await component(dir, "Big.tsx", source(0));
  const host = new ComponentHost(dir, { ephemeral: true });
  await host.refresh();
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");

  const builds: WeakRef<object>[] = [];
  const rounds = 200;
  for (let n = 1; n <= rounds; n++) {
    await writeFile(file, source(n));
    host.touch();
    await host.refresh();
    const Component = host.publish.components["c-big"]!;
    // Each build really is a new module, and it is used, as a page render would.
    expect(renderToStaticMarkup(createElement(Component))).toBe(
      `<i>${1024 * 1024 + String(n).length} ${n}</i>`,
    );
    builds.push(new WeakRef(Component as object));
  }
  expect(host.problems).toEqual([]);

  let alive = builds.length;
  for (let attempt = 0; attempt < 20 && alive > 3; attempt++) {
    Bun.gc(true);
    await new Promise((done) => setTimeout(done, 10));
    alive = builds.filter((ref) => ref.deref() !== undefined).length;
  }
  // The host holds the current build and the one before it (for a page still loading
  // its files); every other one is gone, with its megabyte.
  expect(alive).toBeLessThanOrEqual(3);
  expect(alive).toBeGreaterThanOrEqual(1);
  await host.close();
}, 120_000);
