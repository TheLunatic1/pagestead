import type { NodeInput } from "@pagestead/commands";
import { BASE_BREAKPOINT, type Document } from "@pagestead/schema";
import type { Family, LibraryItem } from "./build.ts";
import { ELEMENTS } from "./elements.ts";
import heights from "./preview-heights.json" with { type: "json" };
import { SECTIONS } from "./sections/index.ts";

export type { Family, LibraryItem } from "./build.ts";
export { captureNode, usesClasses } from "./capture.ts";
export {
  getStarterComponent,
  STARTER_COMPONENTS,
  type StarterComponent,
  type StarterPlacement,
  starterSteps,
} from "./components.ts";
export { ELEMENT_GROUPS, SECTION_GROUPS } from "./groups.ts";
export {
  buildTemplate,
  getTemplate,
  TEMPLATES,
  type Template,
  type TemplateBuild,
  type TemplatePage,
  type TemplateSection,
  templateSectionNode,
} from "./templates/index.ts";
export { PICTURES, type PictureName, pictureFile, picturesOf } from "./templates/pictures.ts";
export { TOKEN_NAMES, TOKENS, type TokenName, token } from "./tokens.ts";

/** The built-in starter library: elements first, then whole sections, in Add-panel order. */
export const LIBRARY: readonly LibraryItem[] = [...ELEMENTS, ...SECTIONS];

const byId = new Map(LIBRARY.map((item) => [item.id, item]));

/**
 * How tall a built-in item is, in CSS px, when laid out at its `previewWidth` in the
 * default theme: what a list reserves for its thumbnail before drawing it. Measured in a
 * browser and written by the library's render test (`UPDATE_PREVIEW_HEIGHTS=1`, see
 * e2e/editor/library-render.spec.ts), which also fails when the table falls behind.
 * Undefined for an item the table does not know (a new one, or one that is not built in).
 */
export function previewHeight(id: string): number | undefined {
  return Object.hasOwn(heights, id) ? (heights as Record<string, number>)[id] : undefined;
}

export function getLibraryItem(id: string): LibraryItem | undefined {
  return byId.get(id);
}

const BAND_TAGS = new Set(["section", "header", "footer", "main", "nav", "article"]);

/** Whether a node is a full-width band of a page (a section) rather than a piece of one. */
export function isBand(node: Pick<NodeInput, "tag">): boolean {
  return BAND_TAGS.has((node.tag ?? "div").toLowerCase());
}

/** Attributes whose value is the id of another element (some hold several, space separated). */
const ID_REFERENCES = [
  "for",
  "popovertarget",
  "commandfor",
  "aria-controls",
  "aria-labelledby",
  "aria-describedby",
  "aria-owns",
  "list",
  "form",
  "headers",
  "anchor",
];

function declaredIds(node: NodeInput, into: Set<string>): Set<string> {
  const id = node.props?.id;
  if (typeof id === "string" && id !== "") into.add(id);
  for (const child of node.children ?? []) declaredIds(child, into);
  return into;
}

/**
 * The props of a node with every id the item declares, and every reference to one, given
 * `suffix`. An item that opens its own dialog or labels its own field works by id, and an
 * id is only good once per page: without this the second copy of a modal would open the
 * first. A `name` equal to a declared id is the item's own group (the radios of one set of
 * tabs, the `<details>` of one accordion) and moves with it.
 */
function localProps(
  props: NonNullable<NodeInput["props"]>,
  ids: ReadonlySet<string>,
  suffix: string,
): NonNullable<NodeInput["props"]> {
  const fresh = (id: string) => (ids.has(id) ? `${id}-${suffix}` : id);
  const out: NonNullable<NodeInput["props"]> = {};
  for (const [key, value] of Object.entries(props)) {
    const lower = key.toLowerCase();
    if (typeof value !== "string") out[key] = value;
    else if (lower === "id" || lower === "name") out[key] = fresh(value);
    else if (ID_REFERENCES.includes(lower)) out[key] = value.split(/(\s+)/).map(fresh).join("");
    else if (lower === "href" && value.startsWith("#")) out[key] = `#${fresh(value.slice(1))}`;
    else out[key] = value;
  }
  return out;
}

function fit(node: NodeInput, doc: Document, ids: ReadonlySet<string>, suffix: string): NodeInput {
  const out: NodeInput = { ...node };
  if (node.props && ids.size > 0) out.props = localProps(node.props, ids, suffix);
  if (node.styleRules) {
    const rules = node.styleRules.filter((rule) =>
      Object.hasOwn(doc.breakpoints, rule.breakpointId ?? BASE_BREAKPOINT),
    );
    if (rules.length > 0) out.styleRules = rules;
    else delete out.styleRules;
  }
  if (node.children) out.children = node.children.map((child) => fit(child, doc, ids, suffix));
  return out;
}

const randomSuffix = (): string => Math.random().toString(36).slice(2, 6).padEnd(4, "0");

/**
 * An item's node as input for one `node.insert` into `doc`. Items are written for the
 * default breakpoints; a site may have renamed or removed one, and its rules then have
 * nowhere to go, so they are left out instead of failing the whole insert. Element ids the
 * item declares get `suffix` (random unless given), so two copies never share one.
 */
export function libraryNode(
  item: Pick<LibraryItem, "node">,
  doc: Document,
  suffix: string = randomSuffix(),
): NodeInput {
  return fit(item.node, doc, declaredIds(item.node, new Set()), suffix);
}

export interface LibraryFamily extends Pick<Family, "id" | "name"> {
  /** The variants, default first. A lone item is a family of one. */
  items: LibraryItem[];
  /** Axis name -> its options, in the order the variants introduce them. */
  axes: [axis: string, options: string[]][];
}

/** Items grouped into the tiles the Add panel shows: variants of one thing share a tile. */
export function families(items: readonly LibraryItem[]): LibraryFamily[] {
  const out = new Map<string, LibraryFamily>();
  for (const item of items) {
    const key = item.family ? `${item.category}/${item.family.id}` : `item/${item.id}`;
    let entry = out.get(key);
    if (!entry) {
      entry = {
        id: item.family?.id ?? item.id,
        name: item.family?.name ?? item.name,
        items: [],
        axes: [],
      };
      out.set(key, entry);
    }
    entry.items.push(item);
    for (const [axis, option] of Object.entries(item.family?.axes ?? {})) {
      let options = entry.axes.find(([name]) => name === axis)?.[1];
      if (!options) {
        options = [];
        entry.axes.push([axis, options]);
      }
      if (!options.includes(option)) options.push(option);
    }
  }
  return [...out.values()];
}

/** The variant of `family` nearest to `axes`: an exact match when there is one. */
export function variantOf(family: LibraryFamily, axes: Record<string, string>): LibraryItem {
  let best = family.items[0]!;
  let score = -1;
  for (const item of family.items) {
    const own = item.family?.axes ?? {};
    const matched = Object.entries(axes).filter(([axis, option]) => own[axis] === option).length;
    if (matched > score) {
      best = item;
      score = matched;
    }
  }
  return best;
}
