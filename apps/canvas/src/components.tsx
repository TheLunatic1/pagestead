import {
  CODE_PATH,
  type ComponentInfo,
  type ComponentsState,
  RUNTIME_KEY,
  type RuntimeModules,
} from "@pagestead/canvas-protocol";
import type { ComponentMap } from "@pagestead/renderer";
import type { ComponentType, ReactNode } from "react";
import * as React from "react";
import { useSyncExternalStore } from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";

/**
 * A site's component bundles contain no React: every `import … from "react"` in them
 * reads from this symbol instead (see apps/engine/src/components/shims.ts). Handing
 * them the React this app already renders the page with is what makes a component's
 * hooks work, because there is then one React in the frame and not two.
 */
export function installRuntime(): void {
  const modules: RuntimeModules = {
    // The site's code gets React with the hooks watched (see "Refresh" below).
    react: watchedReact(),
    "react/jsx-runtime": JsxRuntime as unknown as Record<string, unknown>,
    "react-dom": ReactDOM as unknown as Record<string, unknown>,
    "react-dom/client": ReactDOMClient as unknown as Record<string, unknown>,
  };
  (globalThis as unknown as Record<symbol, RuntimeModules>)[Symbol.for(RUNTIME_KEY)] = modules;
}

// ---- Refresh ---------------------------------------------------------------------
//
// When a component's file is saved, its new code replaces the old in place and the
// component keeps its state: a counter stays where it was, an open menu stays open.
//
// React's own Fast Refresh cannot do this here. It needs the development build of
// `react-dom`, and the canvas runs the production build on purpose, because that is the
// React a published page runs. So the same thing is done from the outside, with what a
// production React does offer:
//
//   - Each component function is drawn through a wrapper whose identity does not change
//     when the code does. The wrapper calls the current function itself, so the
//     function's hooks belong to the wrapper's place in the tree and outlive the swap.
//   - That is only sound when the new code calls the same hooks in the same order.
//     React Refresh knows from a signature its compiler plugin writes; here both
//     versions are called once, outside React, with hooks that only take notes (the way
//     React DevTools reads a component's hooks). Same notes: swap in place. Anything
//     else (different hooks, a different initial state, a function that throws when
//     called like that, something that is not a plain function component) and the
//     component is mounted anew, which is what always happened before.
//   - After a swap, effects, memos and callbacks of that component run again even if
//     their dependencies did not change, since their code may have: every dependency
//     list the site's code hands to React gets one more entry, the number of swaps.
//
// What is kept is the state of the component function itself, with the custom hooks it
// calls. A component defined inside the same file and used as `<Inner />` is a new
// function after every save, so React mounts that part anew.

type Hook = (...args: any[]) => unknown;
type FunctionComponent = (props: any) => ReactNode;

/** One component tag as it is on the page now: the code, and the wrapper that draws it. */
interface Binding {
  impl: FunctionComponent;
  /** How many times `impl` was replaced in place. */
  swaps: number;
  /** The props of the last render, to call the old and new code with when comparing. */
  lastProps: object | undefined;
  /** It threw while rendering: the error boundary above only lets go for a new wrapper. */
  threw: boolean;
  readonly listeners: Set<() => void>;
  readonly Slot: ComponentType<any>;
}

const bindings = new Map<string, Binding>();
/** The version of the newest component state `loadComponents` was asked for. */
let newest = Number.NEGATIVE_INFINITY;
/** The binding whose function is being called by React right now. */
let rendering: Binding | undefined;
/** While a function is called only to see which hooks it uses: the notes so far. */
let notes: string[] | undefined;

const NOT_COMPARABLE = Symbol("not comparable");
const nothing = () => {};

function describe(value: unknown): string {
  if (typeof value === "function") return `function ${Function.prototype.toString.call(value)}`;
  if (typeof value === "object" && value !== null) {
    try {
      return `object ${JSON.stringify(value)}`;
    } catch {
      throw NOT_COMPARABLE;
    }
  }
  return `${typeof value} ${String(value)}`;
}

const contextValue = (context: unknown) => (context as { _currentValue?: unknown })._currentValue;

/** What each hook does while notes are taken: no React, nothing kept, a plausible value. */
const NOTE_TAKERS: Record<string, Hook> = {
  useState(initial: unknown) {
    notes?.push(`useState ${describe(initial)}`);
    return [typeof initial === "function" ? initial() : initial, nothing];
  },
  useReducer(_reducer: unknown, argument: unknown, init?: (argument: unknown) => unknown) {
    notes?.push(`useReducer ${describe(argument)} ${describe(init)}`);
    return [init ? init(argument) : argument, nothing];
  },
  useRef: (initial: unknown) => ({ current: initial }),
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useEffect: nothing,
  useLayoutEffect: nothing,
  useInsertionEffect: nothing,
  useImperativeHandle: nothing,
  useDebugValue: nothing,
  useEffectEvent: (callback: unknown) => callback,
  useContext: contextValue,
  use(usable: unknown) {
    // A promise has no value to give outside React.
    if (typeof (usable as { then?: unknown } | null)?.then === "function") throw NOT_COMPARABLE;
    return contextValue(usable);
  },
  useId: () => ":probe:",
  useTransition: () => [false, nothing],
  useDeferredValue: (value: unknown) => value,
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useOptimistic: (state: unknown) => [state, nothing],
  useActionState: (_action: unknown, initial: unknown) => [initial, nothing, false],
};

/** Where each hook takes its dependency list, for the hooks that take one. */
const DEPENDENCIES: Record<string, number> = {
  useEffect: 1,
  useLayoutEffect: 1,
  useInsertionEffect: 1,
  useMemo: 1,
  useCallback: 1,
  useImperativeHandle: 2,
};

function watchedHook(name: string, real: Hook, noteTaker: Hook): Hook {
  const at = DEPENDENCIES[name];
  return (...args) => {
    if (notes) {
      // State hooks write their own, fuller note.
      if (name !== "useState" && name !== "useReducer") notes.push(name);
      return noteTaker(...args);
    }
    // Always one entry longer, so the length React sees for a hook never changes.
    if (at !== undefined && Array.isArray(args[at]))
      args[at] = [...args[at], rendering?.swaps ?? 0];
    return real(...args);
  };
}

/** `react` as the site's bundles get it: the same module, with its hooks watched. */
function watchedReact(): Record<string, unknown> {
  const real = React as unknown as Record<string, unknown>;
  const watched: Record<string, unknown> = { ...real };
  for (const [name, noteTaker] of Object.entries(NOTE_TAKERS)) {
    const hook = real[name];
    if (typeof hook === "function") watched[name] = watchedHook(name, hook as Hook, noteTaker);
  }
  // Code the React Compiler has been over keeps a cache per component that is only
  // right for the code that filled it: never swapped in place.
  const compiler = real.__COMPILER_RUNTIME as { c?: Hook } | undefined;
  if (typeof compiler?.c === "function") {
    const cache = compiler.c;
    watched.__COMPILER_RUNTIME = {
      ...compiler,
      c: (...args: unknown[]) => {
        if (notes) throw NOT_COMPARABLE;
        return cache(...args);
      },
    };
  }
  // `import React from "react"` reads the same object.
  watched.default = watched;
  return watched;
}

/** The hooks `impl` calls when rendered with `props`, or undefined when that cannot be told. */
function hooksOf(impl: FunctionComponent, props: object): string | undefined {
  const before = notes;
  notes = [];
  try {
    impl(props);
    return notes.join("\n");
  } catch {
    // Its own error, or a hook nobody here knows: either way it is not comparable.
    return undefined;
  } finally {
    notes = before;
  }
}

function isFunctionComponent(value: ComponentType<any>): value is FunctionComponent {
  return (
    typeof value === "function" &&
    !(value.prototype as { isReactComponent?: unknown } | undefined)?.isReactComponent
  );
}

function bind(tag: string, impl: FunctionComponent): Binding {
  const subscribe = (listener: () => void) => {
    binding.listeners.add(listener);
    return () => binding.listeners.delete(listener);
  };
  const swaps = () => binding.swaps;
  // biome-ignore lint/correctness/noComponentHookFactories: a new wrapper is how a remount is asked for; `adopt` hands out the same one for as long as the state can stay
  function Slot(props: object): ReactNode {
    // Its own hook comes first, always: the function's hooks follow in the same place.
    useSyncExternalStore(subscribe, swaps);
    binding.lastProps = props;
    const outer = rendering;
    rendering = binding;
    try {
      return binding.impl(props);
    } catch (error) {
      binding.threw = true;
      throw error;
    } finally {
      rendering = outer;
    }
  }
  Slot.displayName = tag;
  const binding: Binding = {
    impl,
    swaps: 0,
    lastProps: undefined,
    threw: false,
    listeners: new Set(),
    Slot,
  };
  return binding;
}

/**
 * What to draw for `tag` now that its code is `component`.
 *
 * The same code as before: the same wrapper, and nothing moves. New code that can take
 * over the state of the old: the same wrapper, drawn again with the new code. Otherwise
 * a new wrapper, which React mounts anew (and which lets an error boundary try again).
 */
export function adopt(tag: string, component: ComponentType<any>): ComponentType<any> {
  if (!isFunctionComponent(component)) {
    // A class, memo(), forwardRef(), lazy(): React draws it as it is.
    bindings.delete(tag);
    return component;
  }
  const current = bindings.get(tag);
  if (current?.impl === component) return current.Slot;
  if (current?.lastProps && !current.threw) {
    const before = hooksOf(current.impl, current.lastProps);
    if (before !== undefined && before === hooksOf(component, current.lastProps)) {
      current.impl = component;
      current.swaps++;
      for (const listener of [...current.listeners]) listener();
      return current.Slot;
    }
  }
  const fresh = bind(tag, component);
  bindings.set(tag, fresh);
  return fresh.Slot;
}

/** Forget every component: the next ones are mounted anew. For tests. */
export function resetRefresh(): void {
  bindings.clear();
}

function ProblemCard(problem: { title: string; detail: string }): ReactNode {
  return (
    <div
      data-cms-issue=""
      data-cms-component-error=""
      role="alert"
      style={{
        boxSizing: "border-box",
        padding: "12px 14px",
        border: "1px dashed #d92d20",
        borderRadius: "6px",
        background: "#fef3f2",
        color: "#7a271a",
        font: "13px/1.4 system-ui, sans-serif",
        textAlign: "left",
      }}
    >
      <strong>{problem.title}</strong>
      <pre
        style={{
          margin: "6px 0 0",
          font: "12px/1.4 ui-monospace, monospace",
          whiteSpace: "pre-wrap",
        }}
      >
        {problem.detail}
      </pre>
    </div>
  );
}

/**
 * What stands on the page in place of a component that cannot be shown: a component
 * that ignores the node's props and draws the problem.
 */
function problemCard(title: string, detail: string): ComponentType {
  return ProblemCard.bind(null, { title, detail });
}

function buildError(info: ComponentInfo): ComponentType {
  const error = info.error!;
  const where = error.line === undefined ? error.file : `${error.file}:${error.line}`;
  return problemCard(`${info.name} does not build`, `${where}\n${error.message}`);
}

function isComponent(value: unknown): value is ComponentType<any> {
  if (typeof value === "function") return true;
  return typeof value === "object" && value !== null && "$$typeof" in value;
}

const MODULE = /^\/_code\/[A-Za-z0-9._-]+\.js$/;
type Loaders = Record<string, () => Promise<{ default?: unknown }>>;

/**
 * Import the site's components. The module named by the Engine maps each tag to a
 * loader for that component's own chunk, and chunk names are content hashes: a
 * component that did not change resolves to the module the frame already has (so it
 * keeps its state), a changed one is fetched fresh, and no cache has to be defeated.
 *
 * A component whose code did change takes over from its old version in place when it
 * can (see "Refresh" above), and is mounted anew when it cannot.
 *
 * Never rejects. A component that does not build, load or export a component becomes
 * a card that says so, and the others are unaffected.
 */
export async function loadComponents(state: ComponentsState): Promise<ComponentMap> {
  newest = Math.max(newest, state.version);
  let loaders: Loaders = {};
  let failure = "";
  if (state.module !== null) {
    // Only ever from the Engine's component route, whatever the message says.
    if (!state.module.startsWith(CODE_PATH) || !MODULE.test(state.module))
      failure = `refusing to load ${state.module}`;
    else
      try {
        const loaded = (await import(/* @vite-ignore */ state.module)) as { loaders?: Loaders };
        loaders = loaded.loaders ?? {};
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
  }
  const map: ComponentMap = {};
  const working = new Map<string, ComponentType<any>>();
  await Promise.all(
    state.components.map(async (info) => {
      if (info.error) {
        map[info.tag] = buildError(info);
        return;
      }
      try {
        const load = Object.hasOwn(loaders, info.tag) ? loaders[info.tag] : undefined;
        if (!load) throw new Error(failure || "it is missing from the component module");
        const component = (await load()).default;
        if (!isComponent(component)) throw new Error("its default export is not a component");
        working.set(info.tag, component);
      } catch (error) {
        map[info.tag] = problemCard(
          `${info.name} could not be loaded`,
          `${info.file}\n${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
  );
  // Builds can finish loading out of order. Only the newest one may replace what is on
  // the page; the caller drops the result of an older one.
  if (state.version < newest) return Object.assign(map, Object.fromEntries(working));
  // A component that is gone or broken has no state to hand on when it comes back.
  for (const tag of [...bindings.keys()]) if (!working.has(tag)) bindings.delete(tag);
  for (const [tag, component] of working) map[tag] = adopt(tag, component);
  return map;
}
