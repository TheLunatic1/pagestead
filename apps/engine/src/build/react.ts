import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { splitDeclarations } from "@pagestead/css";
import { type DefaultTreeAdapterTypes as Dom, parse, defaultTreeAdapter as tree } from "parse5";
import { isComponentFile, tagForFile } from "../components/index.ts";
import { SDK_SOURCE } from "../components/shims.ts";

/**
 * The site as a React project that has nothing to do with this program any more: for
 * somebody who wants to go on in code. Made from the published pages, so it shows what they
 * show; the site's own components are its own files again, used as components.
 */

const ISLAND = "cms-island";
const SLOT = "cms-slot";

/** HTML attributes that React spells differently. Those with a dash follow a rule. */
const SPELLED: Record<string, string> = Object.fromEntries(
  `className:class htmlFor:for tabIndex readOnly maxLength minLength colSpan rowSpan srcSet
  autoComplete autoFocus autoPlay playsInline encType formAction formMethod formNoValidate
  formTarget frameBorder allowFullScreen crossOrigin dateTime contentEditable spellCheck
  inputMode noValidate referrerPolicy fetchPriority hrefLang useMap popoverTarget
  popoverTargetAction charSet srcDoc imageSrcSet imageSizes itemProp itemScope itemType itemID
  itemRef enterKeyHint accessKey cellPadding cellSpacing noModule srcLang controlsList
  disablePictureInPicture disableRemotePlayback autoCapitalize`
    .split(/\s+/)
    .map((word) => {
      const [react, html = react!.toLowerCase()] = word.split(":");
      return [html, react!];
    }),
);
const BOOLEAN = new Set(
  `allowfullscreen async autofocus autoplay checked controls default defer disabled
  disablepictureinpicture disableremoteplayback formnovalidate hidden inert itemscope loop
  multiple muted nomodule novalidate open playsinline readonly required reversed selected`.split(
    /\s+/,
  ),
);
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
/** What they hold is not markup, or is markup React would not run or read. */
const RAW = new Set(["script", "style", "noscript", "iframe"]);

const camel = (name: string) =>
  name.replace(/[-:]([a-z])/g, (_, char: string) => char.toUpperCase());

function styleObject(css: string): string {
  const entries = splitDeclarations(css).map(({ property, value }) => {
    const key = property.startsWith("--") ? property : camel(property.replace(/^-ms-/, "ms-"));
    return `${/^\w+$/.test(key) ? key : JSON.stringify(key)}: ${JSON.stringify(value)}`;
  });
  return `{{ ${entries.join(", ")} }}`;
}

const quoted = (value: string) =>
  /["\\\n&{}<>]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`;

const attrOf = (element: Dom.Element, name: string) =>
  element.attrs.find((each) => each.name === name)?.value;

function attributes(element: Dom.Element): string {
  const tag = element.tagName;
  // An element with a dash in its name takes attributes as HTML writes them.
  const custom = tag.includes("-");
  return element.attrs
    .flatMap(({ name: bare, value, prefix }) => {
      const name = prefix ? `${prefix}:${bare}` : bare;
      // Event handlers in HTML are text; React wants functions.
      if (/^on/i.test(name) || !/^[A-Za-z_][\w.:-]*$/.test(name)) return [];
      if (name === "style") return [`style=${styleObject(value)}`];
      if (name === "selected" && tag === "option") return [];
      if (name === "value" && (tag === "input" || tag === "textarea"))
        return [
          `${/^(?:submit|button|reset|hidden|radio|checkbox)$/.test(attrOf(element, "type") ?? "") ? "value" : "defaultValue"}=${quoted(value)}`,
        ];
      if (name === "checked") return ["defaultChecked"];
      if (BOOLEAN.has(name)) return [SPELLED[name] ?? name];
      const own =
        custom && name !== "class"
          ? name
          : (SPELLED[name] ?? (/^(?:data|aria)-/.test(name) ? name : camel(name)));
      return [`${own}=${quoted(value)}`];
    })
    .map((text) => ` ${text}`)
    .join("");
}

export interface JsxResult {
  jsx: string;
  /** Tags of the components that are used. */
  components: Set<string>;
}

/** Name of a component in the page's code: "c-price-tag" -> "PriceTag". */
export const importName = (tag: string) => {
  const name = camel(`-${tag.replace(/^c-/, "")}`).replace(/\W/g, "");
  return /^[A-Z]/.test(name) ? name : `C${name}`;
};

export function toJsx(nodes: readonly Dom.ChildNode[], depth = 0): JsxResult {
  const components = new Set<string>();

  const textOf = (element: Dom.Element) =>
    element.childNodes.map((node) => (tree.isTextNode(node) ? node.value : "")).join("");

  function text(value: string): string {
    // As it is where JSX reads it as it is: on a line of its own, without spaces at its ends.
    return /^[^\s{}<>&][^\n{}<>&]*$/.test(value) && !/\s$|\s{2}|^\/\//.test(value)
      ? value
      : `{${JSON.stringify(value)}}`;
  }

  function childrenOf(list: readonly Dom.ChildNode[], at: number): string[] {
    return list.flatMap((node) => {
      if (tree.isTextNode(node)) return node.value === "" ? [] : [text(node.value)];
      return tree.isElementNode(node) ? [element(node, at)] : [];
    });
  }

  function wrap(open: string, close: string, inner: string[], at: number): string {
    if (inner.length === 0) return `<${open} />`;
    const [only] = inner;
    if (inner.length === 1 && !only!.includes("\n") && only!.length + open.length < 80)
      return `<${open}>${only}</${close}>`;
    const pad = "  ".repeat(at + 1);
    return `<${open}>\n${inner.map((line) => `${pad}${line}\n`).join("")}${"  ".repeat(at)}</${close}>`;
  }

  function element(node: Dom.Element, at: number): string {
    const tag = node.tagName;
    if (tag === ISLAND) {
      const own = attrOf(node, "data-island");
      if (own !== undefined) {
        components.add(own);
        const slot = findSlot(node);
        let props: Record<string, unknown> = {};
        try {
          props = JSON.parse(attrOf(node, "data-props") ?? "{}") as Record<string, unknown>;
        } catch {
          // The page itself would have no props either.
        }
        const given = Object.entries(props)
          .map(([key, value]) =>
            /^[A-Za-z_]\w*$/.test(key)
              ? ` ${key}=${typeof value === "string" ? quoted(value) : `{${JSON.stringify(value)}}`}`
              : ` {...${JSON.stringify({ [key]: value })}}`,
          )
          .join("");
        const name = importName(own);
        const used = wrap(
          `${name}${given}`,
          name,
          slot ? childrenOf(slot.childNodes, at + 2) : [],
          at + 1,
        );
        // The box it is laid out by keeps its styles, but not what is for the page's script.
        const box = attributes({
          ...node,
          attrs: node.attrs.filter(({ name }) => !["data-island", "data-props"].includes(name)),
        });
        return wrap(`${ISLAND}${box}`, ISLAND, [used], at);
      }
    }
    if (tag === "textarea")
      return `<textarea${attributes(node)}${textOf(node) ? ` defaultValue=${quoted(textOf(node))}` : ""} />`;
    if (RAW.has(tag) && node.childNodes.length > 0)
      return `<${tag}${attributes(node)} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(textOf(node))} }} />`;
    if (VOID.has(tag)) return `<${tag}${attributes(node)} />`;
    let more = "";
    if (tag === "select") {
      const chosen = optionsOf(node).find((option) => attrOf(option, "selected") !== undefined);
      if (chosen) more = ` defaultValue=${quoted(attrOf(chosen, "value") ?? textOf(chosen))}`;
    }
    const inside = tag === "template" ? (node as Dom.Template).content.childNodes : node.childNodes;
    return wrap(`${tag}${attributes(node)}${more}`, tag, childrenOf(inside, at + 1), at);
  }

  const lines = childrenOf(nodes, depth);
  return { jsx: lines.map((line) => `${"  ".repeat(depth)}${line}`).join("\n"), components };
}

function findSlot(island: Dom.Element): Dom.Element | undefined {
  for (const child of island.childNodes) {
    if (!tree.isElementNode(child) || child.tagName === ISLAND) continue;
    const found = child.tagName === SLOT ? child : findSlot(child);
    if (found) return found;
  }
  return undefined;
}

const optionsOf = (element: Dom.Element): Dom.Element[] =>
  element.childNodes.flatMap((child) =>
    tree.isElementNode(child) ? (child.tagName === "option" ? [child] : optionsOf(child)) : [],
  );

const childNamed = (node: Dom.ParentNode, name: string) =>
  node.childNodes.find(
    (child): child is Dom.Element => tree.isElementNode(child) && child.tagName === name,
  );

export interface PageFile {
  name: string;
  tsx: string;
  css: string;
  lang: string;
  /** Scripts of the page's head, which do not run from React. */
  scripts: number;
}

/** One published page as a component, with its style sheet beside it. */
export function pageFile(html: string, name: string, files: ReadonlyMap<string, string>): PageFile {
  const root = childNamed(parse(html), "html")!;
  const head = childNamed(root, "head")!;
  const body = childNamed(root, "body")!;
  const css: string[] = [];
  let scripts = 0;
  const kept = head.childNodes.filter((node): node is Dom.Element => {
    if (!tree.isElementNode(node)) return false;
    const { tagName } = node;
    if (tagName === "style") {
      css.push(node.childNodes.map((each) => (tree.isTextNode(each) ? each.value : "")).join(""));
      return false;
    }
    if (tagName === "script") {
      if (!attrOf(node, "src")?.startsWith("/_code/") && attrOf(node, "type") !== "module")
        scripts++;
      return false;
    }
    if (tagName === "meta")
      return attrOf(node, "charset") === undefined && attrOf(node, "name") !== "viewport";
    // Component files are the project's own now, with the style sheets they import.
    return (
      tagName === "title" || (tagName === "link" && !attrOf(node, "href")?.startsWith("/_code/"))
    );
  });
  const inBody = body.childNodes.filter(
    (node) =>
      !(
        tree.isElementNode(node) &&
        node.tagName === "script" &&
        (attrOf(node, "type") === "module" || attrOf(node, "src")?.startsWith("/_code/"))
      ),
  );
  const { jsx, components } = toJsx([...kept, ...inBody], 3);
  const imports = [...components].sort().map((tag) => {
    const file = files.get(tag);
    if (!file) throw new Error(`the file of <${tag}> was not found`);
    return `import ${importName(tag)} from "../${file}";\n`;
  });
  const attrs = Object.fromEntries(body.attrs.map(({ name, value }) => [name, value]));
  return {
    name,
    css: `${css.join("\n").trim()}\n`,
    lang: attrOf(root, "lang") ?? "",
    scripts,
    tsx: `${imports.join("")}import { usePage } from "../page.ts";
import css from "./${name}.css?inline";

export default function ${name}() {
  usePage(${JSON.stringify({ lang: attrOf(root, "lang") ?? "", body: attrs })});
  return (
    <>
      <style>{css}</style>
${jsx}
    </>
  );
}
`,
  };
}

/** "/about/team" -> "AboutTeam". */
function pageName(path: string, taken: Set<string>): string {
  const words = path.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const plain = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
  const base = /^[A-Z]/.test(plain) ? plain : `Page${plain}`;
  let name = path === "/" ? "Home" : base;
  // Names of files must differ also where "About" and "ABOUT" are the same file.
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${path === "/" ? "Home" : base}${i}`;
  taken.add(name.toLowerCase());
  return name;
}

const PAGE_HOOK = `import { useLayoutEffect } from "react";

/** What belongs to a page but lies outside of what React draws. */
export function usePage({ lang, body }: { lang: string; body: Record<string, string> }) {
  useLayoutEffect(() => {
    if (lang) document.documentElement.lang = lang;
    for (const [name, value] of Object.entries(body)) document.body.setAttribute(name, value);
    return () => {
      for (const name of Object.keys(body)) document.body.removeAttribute(name);
    };
  });
}
`;

const VITE = `import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@pagestead/sdk": fileURLToPath(new URL("./src/sdk.js", import.meta.url)) } },
});
`;

export async function reactProject(
  dir: string,
  /** Path -> the published page; `null` for the page of an address there is none for. */
  pages: readonly { path: string | null; html: string }[],
  name: string,
): Promise<{ files: Map<string, string | Uint8Array>; warnings: string[] }> {
  const files = new Map<string, string | Uint8Array>();
  const warnings: string[] = [];
  const tags = new Map<string, string>();
  const code = await readdir(join(dir, "code"), { recursive: true, withFileTypes: true }).catch(
    () => [],
  );
  let functions = 0;
  for (const entry of code) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const path = relative(dir, full).replaceAll(sep, "/");
    if (path.includes("/node_modules/")) continue;
    if (path.startsWith("code/functions/")) {
      functions++;
      continue;
    }
    files.set(`src/${path}`, new Uint8Array(await readFile(full)));
    const tag = isComponentFile(path) ? tagForFile(path) : undefined;
    if (tag !== undefined) tags.set(tag, path);
  }
  if (functions > 0)
    warnings.push("the server functions are not part of the React project: it has no server");

  const taken = new Set<string>();
  const made = pages.map(({ path, html }) => {
    const page = pageFile(
      html,
      path === null ? pageName("/NotFound", taken) : pageName(path, taken),
      tags,
    );
    files.set(`src/pages/${page.name}.tsx`, page.tsx);
    files.set(`src/pages/${page.name}.css`, page.css);
    if (page.scripts > 0)
      warnings.push(
        `${path ?? "404"}: scripts in the head were left out; put them into index.html`,
      );
    return { path, name: page.name, lang: page.lang };
  });
  const missing = made.find(({ path }) => path === null)!;
  files.set(
    "src/main.tsx",
    `import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";

const pages: Record<string, ReturnType<typeof lazy>> = {
${made
  .filter(({ path }) => path !== null)
  .map(
    ({ path, name }) => `  ${JSON.stringify(path)}: lazy(() => import("./pages/${name}.tsx")),\n`,
  )
  .join("")}};
const NotFound = lazy(() => import("./pages/${missing.name}.tsx"));

// Links load the page they lead to, as on the original site. Put a router here if you want one.
const path = decodeURIComponent(location.pathname).replace(/(.)\\/+$/, "$1");
const Page = Object.hasOwn(pages, path) ? pages[path]! : NotFound;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense>
      <Page />
    </Suspense>
  </StrictMode>,
);
`,
  );
  files.set("src/page.ts", PAGE_HOOK);
  files.set("src/sdk.js", SDK_SOURCE);
  files.set("vite.config.js", VITE);
  files.set(
    "index.html",
    `<!doctype html>
<html lang="${/^[\w-]+$/.test(made[0]?.lang ?? "") ? made[0]!.lang : "en"}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>#root, ${ISLAND} { display: contents; }</style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
  );
  const own = JSON.parse(await readFile(join(dir, "package.json"), "utf8").catch(() => "{}")) as {
    dependencies?: Record<string, string>;
  };
  files.set(
    "package.json",
    `${JSON.stringify(
      {
        name:
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "site",
        private: true,
        type: "module",
        scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
        dependencies: { ...own.dependencies, react: "^19.0.0", "react-dom": "^19.0.0" },
        devDependencies: { "@vitejs/plugin-react": "^6.4.0", vite: "^8.4.0" },
      },
      null,
      2,
    )}\n`,
  );
  files.set(".gitignore", "node_modules\ndist\n");
  files.set(
    "README.md",
    `# ${name.replace(/\s+/g, " ")}

A React project made from the published site.

    npm install
    npm run dev

- \`src/pages/\` has one component and one style sheet for each page, \`src/main.tsx\` the list of addresses.
- \`src/code/\` has the components that were written as code, \`public/\` the images, fonts and other files.
- Lists and entries of collections are written out as they were at the time.
- Your host has to answer every address with \`index.html\` ("single-page app").
- Forms still send to the address they had; point them at a server of yours.
`,
  );
  return { files, warnings };
}
