import { RUNTIME_KEY, type RuntimeModules } from "@pagestead/canvas-protocol/runtime-key";
import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";

/**
 * One React per runtime
 * ---------------------
 * A component bundle must use the React that renders it. Hooks keep their state in the
 * renderer that is running, so a bundle with its own copy of React throws "Invalid hook
 * call" the moment a component calls `useState`.
 *
 * So `react`, `react/jsx-runtime`, `react-dom` and `react-dom/client` are never bundled
 * with a site's components. Each import of them is replaced, while bundling, with a few
 * lines that read the module from `globalThis[Symbol.for(RUNTIME_KEY)]`. Whoever runs
 * the bundle puts its own React there first:
 *
 *   - the canvas app (apps/canvas), which already has React loaded for the renderer;
 *   - the Engine, before it imports the server bundle to render pages;
 *   - the islands runtime of a published page, the one file that does contain React.
 *
 * Why not an import map, the browser's own answer to bare specifiers: the canvas has a
 * strict Content-Security-Policy with no inline scripts, which an import map is; its
 * React lives inside the canvas app's own hashed bundle, not at a URL a map could name;
 * and a map does nothing for the server bundle or for a page on someone else's host.
 * Rewriting the import covers all three with one mechanism and no extra request.
 *
 * The export names are written out, not read from the installed React, so the bundles
 * (and the hashes in their file names) are the same whether the Engine runs from
 * source, with React's development build, or as the executable. A test compares these
 * lists with the React that is installed, so an upgrade cannot quietly drop a name.
 */
export const SHIM_EXPORTS: Record<string, readonly string[]> = {
  react: [
    "Activity",
    "Children",
    "Component",
    "Fragment",
    "Profiler",
    "PureComponent",
    "StrictMode",
    "Suspense",
    "ViewTransition",
    "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
    "__COMPILER_RUNTIME",
    "act",
    "addTransitionType",
    "cache",
    "cacheSignal",
    "captureOwnerStack",
    "cloneElement",
    "createContext",
    "createElement",
    "createRef",
    "forwardRef",
    "isValidElement",
    "lazy",
    "memo",
    "startTransition",
    "unstable_useCacheRefresh",
    "use",
    "useActionState",
    "useCallback",
    "useContext",
    "useDebugValue",
    "useDeferredValue",
    "useEffect",
    "useEffectEvent",
    "useId",
    "useImperativeHandle",
    "useInsertionEffect",
    "useLayoutEffect",
    "useMemo",
    "useOptimistic",
    "useReducer",
    "useRef",
    "useState",
    "useSyncExternalStore",
    "useTransition",
    "version",
  ],
  "react/jsx-runtime": ["Fragment", "jsx", "jsxs"],
  "react-dom": [
    "__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
    "createPortal",
    "flushSync",
    "preconnect",
    "prefetchDNS",
    "preinit",
    "preinitModule",
    "preload",
    "preloadModule",
    "requestFormReset",
    "unstable_batchedUpdates",
    "useFormState",
    "useFormStatus",
    "version",
  ],
  "react-dom/client": ["createRoot", "hydrateRoot", "version"],
};

/** Every import a component bundle takes from its host instead of bundling. */
export const SHIMMED =
  /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom|react-dom\/client)$/;

const lookup = (specifier: string) =>
  `const m = globalThis[Symbol.for(${JSON.stringify(RUNTIME_KEY)})]?.[${JSON.stringify(specifier)}];\n` +
  `if (!m) throw new Error(${JSON.stringify(
    `${specifier} was not provided: this component bundle only runs where its host has loaded React first`,
  )});\n`;

/** The module text that stands in for `specifier` inside a component bundle. */
export function shimSource(specifier: string): string {
  if (specifier === "react/jsx-dev-runtime")
    // Bundles are built with the production JSX transform, but a dependency that was
    // published already compiled for development may still import this.
    return `${lookup("react/jsx-runtime")}export const Fragment = m.Fragment;\nexport const jsxDEV = (type, props, key) => m.jsx(type, props, key);\n`;
  const names = SHIM_EXPORTS[specifier];
  if (!names) throw new Error(`no shim for ${specifier}`);
  return `${lookup(specifier)}export default m.default ?? m;\n${names
    .map((name) => `export const ${name} = m.${name};\n`)
    .join("")}`;
}

/**
 * The whole of `@pagestead/sdk` at run time. A site does not need the package installed for
 * its components to build; installing it only adds the types to the author's editor.
 * A test checks this against the real package's exports.
 */
export const SDK_SOURCE = "export function defineProps(schema) {\n  return schema;\n}\n";

function clientOnly(name: string) {
  return () => {
    throw new Error(`${name} is not available while a component is rendered on the server`);
  };
}

/** Put the Engine's own React where server bundles look for it. Safe to call again. */
export function installServerRuntime(): void {
  const key = Symbol.for(RUNTIME_KEY);
  const host = globalThis as unknown as Record<symbol, RuntimeModules | undefined>;
  host[key] ??= {
    react: React as unknown as Record<string, unknown>,
    "react/jsx-runtime": JsxRuntime as unknown as Record<string, unknown>,
    "react-dom": ReactDOM as unknown as Record<string, unknown>,
    "react-dom/client": {
      createRoot: clientOnly("createRoot"),
      hydrateRoot: clientOnly("hydrateRoot"),
      version: React.version,
    },
  };
}
