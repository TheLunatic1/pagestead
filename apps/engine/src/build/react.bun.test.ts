import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TEMPLATES } from "@pagestead/library";
import { type DefaultTreeAdapterTypes as Dom, parse, defaultTreeAdapter as tree } from "parse5";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSite } from "../site.ts";
import { cleanup, isolateGit, tempDir } from "../testing.ts";
import { build } from "./index.ts";

setDefaultTimeout(60_000);
beforeAll(isolateGit);
afterAll(cleanup);

/** What a browser would make of it: no order of attributes, no two ways to write one thing. */
function shape(nodes: readonly Dom.ChildNode[]): unknown[] {
  const found: unknown[] = [];
  for (const node of nodes) {
    if (tree.isTextNode(node)) {
      // React puts comments between pieces of text.
      if (typeof found.at(-1) === "string") found.push(`${found.pop()}${node.value}`);
      else if (node.value !== "") found.push(node.value);
      continue;
    }
    if (!tree.isElementNode(node)) continue;
    if (["style", "script", "link", "meta", "title"].includes(node.tagName)) continue;
    const attrs = Object.fromEntries(
      node.attrs
        .filter(({ name }) => !["data-island", "data-props"].includes(name))
        .map(({ name, value }) => [
          name,
          name === "style"
            ? value.replace(/\s*([:;,])\s*/g, "$1").replace(/;$/, "")
            : value === "true" && !name.includes("-")
              ? ""
              : value,
        ])
        .sort(([a], [b]) => (a! < b! ? -1 : 1)),
    );
    const inside = node.tagName === "template" ? (node as Dom.Template).content : node;
    found.push([node.tagName, attrs, shape(inside.childNodes)]);
  }
  return found;
}
const bodyOf = (html: string) => {
  const root = parse(html).childNodes.find((node) => tree.isElementNode(node)) as Dom.Element;
  return (
    root.childNodes.find((node) => "tagName" in node && node.tagName === "body") as Dom.Element
  ).childNodes;
};

/** Draw a page of the project with React, the way its own build would. */
async function draw(project: string, name: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(project, "src", "pages", `${name}.tsx`)],
    target: "bun",
    format: "esm",
    external: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
    plugins: [
      {
        name: "project",
        setup(builder) {
          builder.onResolve({ filter: /\?inline$/ }, () => ({ path: "css", namespace: "css" }));
          builder.onLoad({ filter: /.*/, namespace: "css" }, () => ({
            contents: `export default ""`,
            loader: "js",
          }));
          builder.onResolve({ filter: /^@(?:pagestead|cms)\/sdk$/ }, () => ({
            path: resolve(project, "src", "sdk.js"),
          }));
        },
      },
    ],
  });
  const file = resolve(
    import.meta.dirname,
    "..",
    "..",
    "node_modules",
    `.react-export-${crypto.randomUUID()}.mjs`,
  );
  await writeFile(file, await result.outputs[0]!.text());
  try {
    const { default: Page } = (await import(file)) as { default: () => never };
    return renderToStaticMarkup(createElement(Page));
  } finally {
    await Bun.file(file).delete();
  }
}

async function both(dir: string) {
  const { doc } = await loadSite(dir);
  const [plain, project] = [join(await tempDir("plain"), "o"), join(await tempDir("react"), "o")];
  await build({ dir, doc: doc! }, { target: "static", outDir: plain });
  const { warnings } = await build({ dir, doc: doc! }, { target: "react", outDir: project });
  return { plain, project, warnings };
}

test("every page of every template is the same page drawn by React", async () => {
  let pages = 0;
  for (const { id } of TEMPLATES) {
    const { plain, project } = await both(
      resolve(import.meta.dirname, "../../../../templates", id),
    );
    const main = await readFile(join(project, "src", "main.tsx"), "utf8");
    for (const [, path, name] of main.matchAll(
      /"([^"]+)": lazy\(\(\) => import\("\.\/pages\/(\w+)/g,
    )) {
      const html = await readFile(join(plain, ...path!.split("/"), "index.html"), "utf8");
      const drawn = bodyOf(`<body>${await draw(project, name!)}</body>`);
      expect({ id, path, body: shape(drawn) }).toEqual({ id, path, body: shape(bodyOf(html)) });
      pages++;
    }
  }
  expect(pages).toBeGreaterThan(TEMPLATES.length);
});

test("components are used as components, with what they are given and what is inside", async () => {
  const dir = await tempDir("react-site");
  await mkdir(join(dir, "code", "components"), { recursive: true });
  await mkdir(join(dir, "pages"), { recursive: true });
  await mkdir(join(dir, "public"), { recursive: true });
  await writeFile(join(dir, "public", "a.txt"), "a");
  await writeFile(
    join(dir, "code", "components", "PriceTag.tsx"),
    `import { defineProps } from "@pagestead/sdk";
export const props = defineProps({ price: { type: "number", default: 1 }, label: { type: "text", default: "" } });
export default function PriceTag({ price, label, children }) { return <div className="tag">{label}: {price}{children}</div>; }`,
  );
  await writeFile(
    join(dir, "pages", "index.page.html"),
    `<body data-n="r" class="x"><c-price-tag data-n="a" label='He said "9 &lt; 10" {x}' price="9"><em data-n="b">net</em></c-price-tag>
<select data-n="s"><option data-n="o1" value="1">1</option><option data-n="o2" value="2" selected>2</option></select>
<svg data-n="v" viewBox="0 0 1 1"><path data-n="p" stroke-width="2" d="M0 0"></path></svg></body>`,
  );
  const { plain, project } = await both(dir);
  const text = await readFile(join(project, "src", "pages", "Home.tsx"), "utf8");
  expect(text).toContain(`import PriceTag from "../code/components/PriceTag.tsx";`);
  expect(text).toContain("<PriceTag");
  expect(text).toContain('defaultValue="2"');
  expect(text).toContain('strokeWidth="2"');
  const html = await readFile(join(plain, "index.html"), "utf8");
  expect(html).toContain("cms-island");
  // The slot is the page's own wrapper; in a React project the children are simply children.
  const loose = (nodes: unknown) =>
    JSON.stringify(nodes).replace(/\["cms-slot",\{\},\[(.*?)\]\]\]/g, "$1]");
  expect(loose(shape(bodyOf(`<body>${await draw(project, "Home")}</body>`)))).toBe(
    loose(shape(bodyOf(html))),
  );
  expect(await readFile(join(project, "public", "a.txt"), "utf8")).toBe("a");
  expect((await readdir(project)).sort()).toEqual(
    [
      ".cms-build",
      ".gitignore",
      "README.md",
      "index.html",
      "package.json",
      "public",
      "src",
      "vite.config.js",
    ].sort(),
  );
});
