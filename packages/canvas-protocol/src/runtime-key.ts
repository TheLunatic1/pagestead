/**
 * Component bundles do not carry React. They read it from this well-known symbol on
 * `globalThis` (`Symbol.for(RUNTIME_KEY)`), which whoever runs them has filled with its
 * own copy first: the canvas app, the Engine when it renders on the server, and the
 * islands runtime on a published page. That is what keeps every runtime at exactly one
 * React, which hooks require.
 *
 * In a file of its own, with no imports, because the islands runtime of a published
 * page imports it and must not drag the rest of this package along.
 */
export const RUNTIME_KEY = "cms.runtime";

/** What sits under the symbol: module specifier -> that module's exports. */
export type RuntimeModules = Record<string, Record<string, unknown>>;
