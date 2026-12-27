/**
 * The islands runtime of a published page: the one script that contains React. It is
 * bundled once (see `buildRuntime`), served under a hashed name, and shared by every
 * island on every page. Component chunks are loaded after it and read React from the
 * symbol it fills, so a page never holds two copies.
 *
 * Not imported by the Engine: this file is an entry point for the bundler only.
 */
import { RUNTIME_KEY, type RuntimeModules } from "@pagestead/canvas-protocol/runtime-key";
import { hydrateIslands } from "@pagestead/renderer/island";
import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";

const modules: RuntimeModules = {
  react: React as unknown as Record<string, unknown>,
  "react/jsx-runtime": JsxRuntime as unknown as Record<string, unknown>,
  "react-dom": ReactDOM as unknown as Record<string, unknown>,
  "react-dom/client": ReactDOMClient as unknown as Record<string, unknown>,
};
(globalThis as unknown as Record<symbol, RuntimeModules>)[Symbol.for(RUNTIME_KEY)] = modules;

export { hydrateIslands };
