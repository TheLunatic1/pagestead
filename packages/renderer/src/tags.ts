/** Wraps a code component: the unit that is isolated on error and hydrated on its own. */
export const ISLAND_TAG = "cms-island";
/** Wraps the page nodes handed to a code component as `children`. */
export const SLOT_TAG = "cms-slot";

/**
 * Both wrappers must not generate a box, so a code component lays out as if they
 * were not there. This is a stylesheet rule and not an inline style so that a
 * node's own `display` can still override it. `renderPageToHtml` inlines it; a
 * canvas that mounts `PageRenderer` itself must add it to its document.
 */
export const RUNTIME_CSS = `${ISLAND_TAG},${SLOT_TAG}{display:contents}`;
