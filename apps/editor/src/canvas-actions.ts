import {
  CLIPBOARD_VERSION,
  type ClipboardPayload,
  copyPayload,
  type DropTarget,
  type FreeLayout,
  type FreeSizes,
  type FromCanvas,
  isFree,
  isTextEditable,
  moveSteps,
  pasteSteps,
  payloadHtml,
  payloadText,
  positionOf,
  readPayload,
  sanitizeClipNodes,
  topNodes,
} from "@pagestead/canvas-protocol";
import { type BatchStep, NodeInput } from "@pagestead/commands";
import { children, isLeafKind } from "@pagestead/doc";
import { type ImportNode, importHtml } from "@pagestead/mcp/import-html";
import { BASE_BREAKPOINT, type Document, type JsonValue } from "@pagestead/schema";
import { z } from "zod";
import { showPanel } from "./App.tsx";
import { can } from "./access/access.ts";
import { ai, mentionNodes, nodeMention, overAi } from "./ai/state.ts";
import { errorText, hasEngine } from "./engine.ts";
import { t } from "./i18n.ts";
import type { PickedImage } from "./media/library.ts";
import { imageSteps, type UploadedImage, uploadImage } from "./media.ts";
import {
  leaveSteps,
  phoneSizeSteps,
  placementAfter,
  placementSteps,
  unfreeSteps,
  unsetSteps,
  wrapNode,
} from "./placement.ts";
import {
  bridge,
  dispatch,
  dispatchAll,
  frameToViewport,
  getDoc,
  insertSpot,
  insideMaster,
  localSource,
  notify,
  removeSelection,
  rootIdOf,
  select,
  setContent,
  ui,
} from "./session.ts";
import { createStore, useSelector } from "./store.ts";

/**
 * What the canvas and the menus around it do to the selection: move, copy, paste, wrap,
 * free position. Every one of them ends in one command or one batch, so it is one undo step.
 */

interface CanvasState {
  /** Distances from the selection to its parent are drawn on the page. */
  measure: boolean;
  /** A spot picked with a "+": the next thing added goes there. */
  insertAt: DropTarget | null;
  /** Things land exactly where they are dropped; off, they take a place in the layout. */
  free: boolean;
}

const PLACEMENT_KEY = "cms.placement";

function storedPlacement(): boolean {
  try {
    return localStorage.getItem(PLACEMENT_KEY) !== "layout";
  } catch {
    return true;
  }
}

export const canvasState = createStore<CanvasState>({
  measure: false,
  insertAt: null,
  free: storedPlacement(),
});

/** Choose what a drop on the page does; remembered for the next visit. */
export function setFreePlacement(free: boolean): void {
  canvasState.set({ free });
  bridge.post({ type: "placement", free });
  try {
    localStorage.setItem(PLACEMENT_KEY, free ? "free" : "layout");
  } catch {
    // Not remembered, then.
  }
}

export function useCanvasState<R>(selector: (state: CanvasState) => R): R {
  return useSelector(canvasState.subscribe, canvasState.get, selector);
}

const idOf = (result: JsonValue | undefined): string | undefined =>
  typeof result === "object" && result !== null && !Array.isArray(result)
    ? typeof result.id === "string"
      ? result.id
      : undefined
    : undefined;

/** The selected nodes an action applies to, in page order: no root, nothing inside another. */
export function actionIds(): string[] {
  return topNodes(getDoc(), ui.get().selection).map((node) => node.id);
}

function where(): { breakpointId: string; state: string } {
  const { breakpointId, styleState } = ui.get();
  return { breakpointId, state: styleState };
}

// ---------------------------------------------------------------------------
// Moving and copying

/** What a drop by position brings along, as the canvas reports it. */
interface Position {
  placements?: Record<string, Record<string, string>> | undefined;
  freeze?: FreeLayout[] | undefined;
  sizes?: FreeSizes | undefined;
  wrap?: Record<string, string> | undefined;
}

/** Whether the container is, or becomes with this drop, one that places by position. */
const landsFree = (doc: Document, parentId: string, position: Position) =>
  position.wrap !== undefined ||
  isFree(doc, parentId) ||
  (position.freeze ?? []).some((layout) => layout.id === parentId);

/** Move nodes to a place in the tree, as one step. */
export function moveNodes(
  ids: readonly string[],
  target: DropTarget,
  position: Position = {},
): void {
  const doc = getDoc();
  const tops = topNodes(doc, ids).map((node) => node.id);
  if (tops.length === 0) return;
  const { wrap, placements, freeze = [] } = position;
  const free = landsFree(doc, target.parentId, position);
  const steps: BatchStep[] = [];
  let container: string | { $ref: string } = target.parentId;
  if (wrap) {
    container = { $ref: "steps[0].result.id" };
    steps.push({ name: "node.insert", input: { ...target, node: wrapNode(wrap) } });
    tops.forEach((id, index) => {
      steps.push({ name: "node.move", input: { id, parentId: container, index } });
    });
  } else {
    // Moved about inside a free container it keeps its turn: only its position changes.
    const entering = free ? tops.filter((id) => doc.nodes[id]?.parentId !== target.parentId) : tops;
    steps.push(...moveSteps(doc, entering, target));
  }
  for (const id of tops)
    if (!free && isFree(doc, doc.nodes[id]?.parentId)) steps.push(...leaveSteps(doc, id));
  if (free || freeze.length > 0)
    steps.push(
      ...placementSteps(doc, {
        breakpointId: ui.get().breakpointId,
        containerId: container,
        freeze,
        sizes: position.sizes,
        placed: free
          ? tops.flatMap((id) => {
              const declarations = placements?.[id];
              return declarations ? [{ source: localSource(id), declarations }] : [];
            })
          : [],
        leaving: tops,
        sourceOf: localSource,
      }),
    );
  if (dispatchAll(steps) !== undefined) select(tops, false);
  // Refused: the page must not keep showing what was not saved.
  else bridge.post({ type: "stylePreviewClear" });
}

/** Copy nodes to a place in the tree, as one step, and select the copies. */
export function duplicateNodes(
  ids: readonly string[],
  target: DropTarget,
  position: Position = {},
): void {
  const doc = getDoc();
  const tops = topNodes(doc, ids).map((node) => node.id);
  const { wrap, placements, freeze = [] } = position;
  const steps: BatchStep[] = [];
  let container: string | { $ref: string } = target.parentId;
  if (wrap) {
    container = { $ref: "steps[0].result.id" };
    steps.push({ name: "node.insert", input: { ...target, node: wrapNode(wrap) } });
  }
  const first = steps.length;
  tops.forEach((id, i) => {
    steps.push({
      name: "node.duplicate",
      input: { id, parentId: container, index: wrap ? i : target.index + i },
    });
  });
  if (landsFree(doc, target.parentId, position)) {
    const { breakpointId } = ui.get();
    // A copy brings along where the original was put on smaller screens: right on top of it.
    tops.forEach((id, i) => {
      for (const step of unsetSteps(
        doc,
        localSource(id),
        ["margin", "margin-top", "margin-left", "margin-right", "justify-self"],
        (bp) => breakpointId === BASE_BREAKPOINT && bp !== breakpointId,
      ))
        steps.push({
          ...step,
          input: {
            ...(step.input as object),
            sourceId: { $ref: `steps[${first + i}].result.id` },
          },
        });
    });
    steps.push(
      ...placementSteps(doc, {
        breakpointId: ui.get().breakpointId,
        containerId: container,
        freeze,
        sizes: position.sizes,
        placed: tops.flatMap((id, i) => {
          const declarations = placements?.[id];
          return declarations
            ? [
                {
                  source: { $ref: `steps[${first + i}].result.id` },
                  declarations,
                  size: position.sizes?.children[id],
                },
              ]
            : [];
        }),
        sourceOf: localSource,
      }),
    );
  }
  const results = dispatchAll(steps);
  const copies = (results ?? [])
    .slice(first, first + tops.length)
    .flatMap((result) => idOf(result) ?? []);
  if (copies.length > 0) select(copies, false);
}

/** Move the selection one place up or down among its siblings, as one step. */
export function moveSelectionBy(delta: -1 | 1): void {
  const doc = getDoc();
  const ids = actionIds();
  const selected = new Set(ids);
  const steps: BatchStep[] = [];
  // Upwards from the top, downwards from the bottom, so the nodes never jump over each other.
  for (const id of delta === -1 ? ids : [...ids].reverse()) {
    const at = positionOf(doc, id);
    if (!at) continue;
    const siblings = children(doc, at.parentId);
    const neighbour = siblings[at.index + delta];
    // A selected neighbour moves too; at the end of the list there is nowhere to go.
    if (!neighbour || selected.has(neighbour.id)) continue;
    steps.push({
      name: "node.move",
      input: { id, parentId: at.parentId, index: at.index + delta },
    });
  }
  dispatchAll(steps);
}

// ---------------------------------------------------------------------------
// Structure

export function wrapSelection(): void {
  const ids = actionIds();
  if (ids.length === 0) return;
  const id = idOf(dispatch("node.wrap", { ids }));
  if (id) select([id]);
}

export function canUnwrap(doc: Document, id: string | undefined): boolean {
  const node = id ? doc.nodes[id] : undefined;
  return !!node && node.parentId !== null && node.kind === "element";
}

export function unwrapSelection(): void {
  const doc = getDoc();
  const id = actionIds()[0];
  if (!canUnwrap(doc, id)) return;
  const kids = children(doc, id!)
    .filter((kid) => !isLeafKind(kid.kind))
    .map((kid) => kid.id);
  const parentId = doc.nodes[id!]!.parentId!;
  if (dispatch("node.unwrap", { id }) !== undefined) select(kids.length > 0 ? kids : [parentId]);
}

/**
 * The link of a text element: the element itself when it is a link, else the link that
 * holds everything in it.
 */
export function linkOf(doc: Document, id: string): { id: string; href: string } | null {
  const node = doc.nodes[id];
  if (!node) return null;
  const read = (target: typeof node) => ({
    id: target.id,
    href: typeof target.props.href === "string" ? target.props.href : "",
  });
  if (node.tag?.toLowerCase() === "a") return read(node);
  const kids = children(doc, id).filter(
    (kid) => kid.kind !== "comment" && !(kid.kind === "text" && (kid.text ?? "").trim() === ""),
  );
  const only = kids.length === 1 ? kids[0] : undefined;
  return only?.kind === "element" && only.tag?.toLowerCase() === "a" ? read(only) : null;
}

/** Make an element's text a link, change where it goes, or (with "") take the link away. */
export function setLink(id: string, href: string): void {
  const doc = getDoc();
  const link = linkOf(doc, id);
  const value = href.trim();
  if (link) {
    if (value !== "") setContent(link.id, { href: value });
    else if (link.id === id) setContent(id, { href: null });
    else dispatch("node.unwrap", { id: link.id });
    return;
  }
  const kids = children(doc, id).map((kid) => kid.id);
  if (value === "" || kids.length === 0) return;
  dispatchAll([
    { name: "node.wrap", input: { ids: kids, tag: "a" } },
    {
      name: "node.setProps",
      input: { id: { $ref: "steps[0].result.id" }, set: { href: value } },
    },
  ]);
}

// ---------------------------------------------------------------------------
// Adding at a chosen spot

export function setInsertAt(target: DropTarget | null): void {
  const current = canvasState.get().insertAt;
  if (current === target) return;
  canvasState.set({ insertAt: target });
  bridge.post({ type: "insertAt", target });
}

/** Open the Add panel with the next thing added going to `target`. */
export function addAt(target: DropTarget): void {
  setInsertAt(target);
  showPanel("add");
  notify(t("canvas.addHere"));
}

/** Add inside a container, at its end. */
export function addChildTo(id: string): void {
  addAt({ parentId: id, index: children(getDoc(), id).length });
}

// ---------------------------------------------------------------------------
// Free position

/** Switch a container between normal layout and free position. */
export function toggleFree(id: string): void {
  const doc = getDoc();
  if (!isFree(doc, id)) {
    // The canvas knows where everything is: it answers with what keeps it all in place.
    bridge.post({ type: "freeLayout", id });
    return;
  }
  dispatchAll(unfreeSteps(doc, id));
}

function makeFree({ sizes, ...layout }: FreeLayout & { sizes?: FreeSizes | undefined }): void {
  const doc = getDoc();
  if (!doc.nodes[layout.id] || isFree(doc, layout.id)) return;
  dispatchAll(
    placementSteps(doc, {
      breakpointId: ui.get().breakpointId,
      containerId: layout.id,
      freeze: [layout],
      placed: [],
      sizes,
      sourceOf: localSource,
    }),
  );
}

// ---------------------------------------------------------------------------
// Measurements

export function toggleMeasure(): void {
  const measure = !canvasState.get().measure;
  canvasState.set({ measure });
  bridge.post({ type: "measure", on: measure });
}

// ---------------------------------------------------------------------------
// Clipboard

const Payload = z.object({
  cms: z.literal(CLIPBOARD_VERSION),
  nodes: z.array(NodeInput).min(1).max(2000),
  classes: z.record(
    z.string(),
    z.object({
      name: z.string().max(200),
      rules: z.array(
        z.object({
          breakpointId: z.string().optional(),
          state: z.string().optional(),
          declarations: z.record(z.string().min(1), z.string().min(1)),
        }),
      ),
    }),
  ),
});

/** What was last copied here, for when the browser keeps the system clipboard closed. */
let memory: { html: string; text: string } | null = null;

function clipboardData(): { html: string; text: string } | null {
  const payload = copyPayload(getDoc(), ui.get().selection);
  if (!payload) return null;
  memory = { html: payloadHtml(payload), text: payloadText(payload) };
  return memory;
}

/** Copy the selection: from a menu or button, through the browser's clipboard API. */
export async function copySelection(): Promise<boolean> {
  const data = clipboardData();
  if (!data) return false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([data.html], { type: "text/html" }),
        "text/plain": new Blob([data.text], { type: "text/plain" }),
      }),
    ]);
  } catch {
    // Kept in memory: pasting in this window still works.
  }
  return true;
}

export async function cutSelection(): Promise<void> {
  if (await copySelection()) removeSelection();
}

/** Paste from a menu or button. The browser may ask before it lets the clipboard be read. */
export async function pasteClipboard(): Promise<void> {
  let html = "";
  let text = "";
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("text/html")) html ||= await (await item.getType("text/html")).text();
      if (item.types.includes("text/plain"))
        text ||= await (await item.getType("text/plain")).text();
    }
  } catch {
    if (!memory) {
      notify(t("canvas.paste.denied"), "error");
      return;
    }
    ({ html, text } = memory);
  }
  pasteContent(html, text);
}

/** Where a paste goes: the spot picked with a "+", else right after the selection. */
function pasteTarget(): DropTarget | undefined {
  const spot = canvasState.get().insertAt;
  const doc = getDoc();
  if (spot && doc.nodes[spot.parentId]) return spot;
  const rootId = rootIdOf(doc, ui.get().pageId);
  if (!rootId) return undefined;
  const tops = topNodes(doc, ui.get().selection);
  const last = tops[tops.length - 1];
  const at = last && last.pageId === ui.get().pageId ? positionOf(doc, last.id) : undefined;
  return insideMaster(
    at
      ? { parentId: at.parentId, index: at.index + 1 }
      : { parentId: rootId, index: children(doc, rootId).length },
  );
}

function runPaste(steps: BatchStep[], inserts: readonly number[]): boolean {
  if (steps.length === 0) return false;
  const results = dispatchAll(steps);
  if (results === undefined) return true;
  setInsertAt(null);
  const ids = inserts.flatMap((at) => idOf(results[at]) ?? []);
  if (ids.length > 0) select(ids);
  return true;
}

const KEY_BASE = `${BASE_BREAKPOINT}\n`;

/** HTML from anywhere, read and made safe by the same importer `insert_html` uses. */
function pasteHtml(html: string, target: DropTarget): boolean {
  const doc = getDoc();
  const imported = importHtml(html, doc);
  const steps: BatchStep[] = [];
  const classIds = new Map<string, unknown>(imported.siteClasses);
  for (const cls of imported.classes) {
    const ref = { $ref: `steps[${steps.length}].result.id` };
    steps.push({
      name: "class.create",
      input: { name: cls.name, declarations: Object.fromEntries(cls.styles.get(KEY_BASE) ?? []) },
    });
    for (const [key, bucket] of cls.styles) {
      if (key === KEY_BASE || bucket.size === 0) continue;
      const [breakpointId, state] = key.split("\n") as [string, string];
      steps.push({
        name: "style.set",
        input: { sourceId: ref, breakpointId, state, declarations: Object.fromEntries(bucket) },
      });
    }
    classIds.set(cls.name, ref);
  }
  const toInput = (node: ImportNode): NodeInput => {
    const input: NodeInput = { ...node.input };
    const classes = (node.classNames ?? []).flatMap((name) =>
      classIds.has(name) ? [classIds.get(name)] : [],
    );
    if (classes.length > 0) input.classes = classes as string[];
    const rules: NonNullable<NodeInput["styleRules"]> = [];
    for (const [key, bucket] of node.styles) {
      if (bucket.size === 0) continue;
      const declarations = Object.fromEntries([...bucket].map(([p, won]) => [p, won.value]));
      const [breakpointId, state] = key.split("\n") as [string, string];
      if (key === KEY_BASE) input.styles = declarations;
      else rules.push({ breakpointId, state, declarations });
    }
    if (rules.length > 0) input.styleRules = rules;
    if (node.children.length > 0) input.children = node.children.map(toInput);
    return input;
  };
  const inserts: number[] = [];
  imported.roots.forEach((root, i) => {
    const node = toInput(root);
    inserts.push(steps.length);
    steps.push({
      name: "node.insert",
      input: {
        parentId: target.parentId,
        index: target.index + i,
        // Words on their own become a paragraph, not loose text between the elements.
        node: node.kind === "text" ? { tag: "p", children: [node] } : node,
      },
    });
  });
  if (inserts.length === 0) return false;
  runPaste(steps, inserts);
  if (imported.stripped.length > 0)
    notify(t("canvas.paste.stripped", { count: imported.stripped.length }));
  return true;
}

/** Paste what a clipboard holds: copied nodes, else HTML, else plain words. */
export function pasteContent(html: string, text: string): void {
  const target = pasteTarget();
  if (!target) return;
  const parsed = Payload.safeParse(readPayload(html));
  if (parsed.success) {
    const payload: ClipboardPayload = {
      ...parsed.data,
      nodes: sanitizeClipNodes(parsed.data.nodes),
    };
    const { steps, inserts } = pasteSteps(getDoc(), payload, target.parentId, target.index);
    if (runPaste(steps, inserts)) return;
  }
  // Markup copied as text (from an editor) is markup; anything else is words.
  const markup = html.trim() !== "" ? html : /^\s*<[a-z!][\s\S]*>/i.test(text) ? text : "";
  if (markup !== "" && pasteHtml(markup, target)) return;
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) {
    notify(t("canvas.paste.empty"));
    return;
  }
  runPaste(
    paragraphs.map((part, i) => ({
      name: "node.insert",
      input: { parentId: target.parentId, index: target.index + i, node: { tag: "p", text: part } },
    })),
    paragraphs.map((_, i) => i),
  );
}

// ---------------------------------------------------------------------------
// Wiring

// ---------------------------------------------------------------------------
// Images from the desktop

/**
 * Image files were dropped on the page. The frame cannot upload (it holds no credentials),
 * so the bytes came over the bridge: send each to the Engine, then insert them all as one
 * undo step. Without an Engine nothing is embedded in the page; the person is told why.
 */
async function dropFiles(message: Extract<FromCanvas, { type: "fileDrop" }>): Promise<void> {
  if (message.files.length === 0) {
    notify(t("canvas.upload.none"), "error");
    return;
  }
  if (!hasEngine()) {
    notify(t("canvas.upload.noEngine"), "error");
    return;
  }
  const uploaded: UploadedImage[] = [];
  let refusal: string | undefined;
  for (const file of message.files) {
    try {
      uploaded.push(await uploadImage(file.name, file.bytes));
    } catch (error) {
      refusal ??= errorText(error);
    }
  }
  if (uploaded.length > 0) {
    const doc = getDoc();
    const target =
      message.target && doc.nodes[message.target.parentId] ? message.target : pasteTarget();
    const steps = imageSteps(doc, uploaded, target);
    const inserts = steps.map((_, at) => at);
    if (target && steps.length > 0)
      steps.push(...followSteps(target, inserts, message.target ? message : {}));
    runPaste(steps, inserts);
  }
  if (refusal !== undefined) notify(t("canvas.upload.failed", { message: refusal }), "error");
  else if (message.skipped > 0)
    notify(t("canvas.upload.skipped", { count: message.skipped }), "error");
}

/** Put an uploaded file in place of an image's source. One command: one undo step. */
export async function replaceImageWith(id: string, file: File): Promise<void> {
  if (!hasEngine()) {
    notify(t("canvas.upload.noEngine"), "error");
    return;
  }
  try {
    const image = await uploadImage(file.name, file);
    if (getDoc().nodes[id]) setContent(id, { src: image.url });
  } catch (error) {
    notify(t("canvas.upload.failed", { message: errorText(error) }), "error");
  }
}

/** Show an image of the site. What the library says about it goes along, unless something is said. */
export function showImage(id: string, image: PickedImage): void {
  const node = getDoc().nodes[id];
  if (!node) return;
  const said = typeof node.props.alt === "string" && node.props.alt.trim() !== "";
  setContent(id, { src: image.url, ...(image.alt && !said ? { alt: image.alt } : {}) });
}

/** A file dropped beside the page must not replace the Studio with itself. */
function keepFilesOut(event: DragEvent): void {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
    if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
  }
}

/** A drop from the Studio reported its position before the Studio inserted the node. */
let dropped: { parentId: string; position: Dropped } | null = null;

interface Dropped {
  placement?: Record<string, string> | undefined;
  freeze?: FreeLayout[] | undefined;
  sizes?: FreeSizes | undefined;
  wrap?: Record<string, string> | undefined;
}

/** For something as wide as its container: moved in from the left it would stick out. */
const FULL = { "justify-self": "stretch", "margin-left": "0px", "margin-right": "0px" };

/** How much lower something added after another goes, when its height is not known. */
const BELOW = 64;

/**
 * The steps that follow the ones inserting new nodes at `place`, to put them where they
 * were dropped, or below what they were added after when they were not dropped at all.
 * `inserts`: the steps whose results are the new nodes; `key` is where the id is in them.
 */
function followSteps(
  place: DropTarget,
  inserts: readonly number[],
  position: Dropped,
  key = "id",
  count = inserts.length,
  full = false,
): BatchStep[] {
  const doc = getDoc();
  const { placement, wrap, freeze = [] } = position;
  const refs = inserts.map((at) => ({ $ref: `steps[${at}].result.${key}` }));
  const { breakpointId } = ui.get();
  const common = { breakpointId, sourceOf: localSource };
  if (wrap && placement) {
    const container = { $ref: `steps[${count}].result.id` };
    return [
      { name: "node.insert", input: { ...place, node: wrapNode(wrap) } },
      ...refs.map((id, index) => ({
        name: "node.move",
        input: { id, parentId: container, index },
      })),
      ...placementSteps(doc, {
        ...common,
        containerId: container,
        freeze: [],
        placed: refs.map((source) => ({ source, declarations: placement })),
      }),
    ];
  }
  const free = isFree(doc, place.parentId) || freeze.some((each) => each.id === place.parentId);
  if (!free) return [];
  const sibling = children(doc, place.parentId)
    .slice(0, place.index)
    .reverse()
    .find((node) => !isLeafKind(node.kind));
  const rect = ui.get().rects.find((each) => each.id === sibling?.id)?.rect;
  const step = 24;
  return placementSteps(doc, {
    ...common,
    containerId: place.parentId,
    freeze,
    sizes: refs.length === 1 ? position.sizes : undefined,
    placed: refs.map((source, i) => {
      const at =
        placement ??
        placementAfter(
          doc,
          sibling && localSource(sibling.id),
          breakpointId,
          (rect?.height ?? BELOW) + step,
        );
      const top = Number.parseFloat(at["margin-top"] ?? "0") || 0;
      // Several at once are fanned out rather than laid on top of one another.
      return {
        source,
        declarations:
          full && !placement
            ? { ...at, ...FULL }
            : i === 0
              ? at
              : { ...at, "margin-top": `${Math.round(top + i * step)}px` },
      };
    }),
  });
}

function fromCanvas(message: FromCanvas): void {
  switch (message.type) {
    case "drop":
      if (message.duplicate) duplicateNodes(message.ids, message.target, message);
      else moveNodes(message.ids, message.target, message);
      break;
    case "styles": {
      const doc = getDoc();
      const at = where();
      const steps = message.items.flatMap((item): BatchStep[] => {
        const sourceId = localSource(item.sourceId);
        const { declarations, size } = item;
        return [
          { name: "style.set", input: { sourceId, ...at, declarations } },
          ...(at.state === ""
            ? phoneSizeSteps(doc, item.sourceId, sourceId, at.breakpointId, declarations, {
                text: isTextEditable(doc, item.sourceId),
                size,
              })
            : []),
        ];
      });
      // Refused: the page must not keep showing what was not saved.
      if (dispatchAll(steps) === undefined) bridge.post({ type: "stylePreviewClear" });
      break;
    }
    case "addAt":
      addAt(message.target);
      break;
    case "cut":
      removeSelection();
      break;
    case "paste":
      pasteContent(message.html, message.text);
      break;
    case "freeLayout":
      makeFree(message);
      break;
    case "fileDrop":
      void dropFiles(message);
      break;
    case "externalDrop":
      dropped =
        message.target && message.placement
          ? { parentId: message.target.parentId, position: message }
          : null;
      break;
    case "pointerDown":
      // A press on the page is a new intention: the picked spot is given up.
      setInsertAt(null);
      break;
    case "dragOutside": {
      const at = message.at && frameToViewport(message.at.x, message.at.y);
      const first = message.ids[0];
      if (!at || first === undefined) {
        ai.set({ drag: null });
        break;
      }
      const over = overAi(at.x, at.y);
      if (over !== (ai.get().drag?.over ?? false)) bridge.post({ type: "dragElsewhere", on: over });
      ai.set({ drag: { ...at, over, label: nodeMention(getDoc(), first)?.label ?? "" } });
      break;
    }
    case "dropOutside":
      mentionNodes(message.ids);
      break;
    case "drag":
      canvasDragging = message.active;
      if (!message.active) ai.set({ drag: null });
      break;
  }
}

/** A drag is under way on the page: Esc pressed in the Studio has to reach it. */
let canvasDragging = false;

function onEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !canvasDragging) return;
  // Otherwise the same key would also clear the selection.
  event.preventDefault();
  event.stopImmediatePropagation();
  bridge.post({ type: "cancelDrag" });
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.closest("[role=dialog],[cmdk-root]") !== null
  );
}

/** Copy, cut and paste pressed while the focus is in the Studio itself (the Layers panel). */
function onClipboard(event: ClipboardEvent): void {
  if (isTyping(event.target) || !event.clipboardData) return;
  // Text selected in a panel is what the person means to copy.
  if (event.type !== "paste" && !window.getSelection()?.isCollapsed) return;
  if (event.type === "paste") {
    event.preventDefault();
    pasteContent(
      event.clipboardData.getData("text/html"),
      event.clipboardData.getData("text/plain"),
    );
    return;
  }
  const data = clipboardData();
  if (!data) return;
  event.preventDefault();
  event.clipboardData.setData("text/html", data.html);
  event.clipboardData.setData("text/plain", data.text);
  if (event.type === "cut") removeSelection();
}

let started = false;

export function startCanvasActions(): void {
  if (started) return;
  started = true;
  bridge.on(fromCanvas);
  insertSpot.target = () => {
    const spot = canvasState.get().insertAt;
    return spot && getDoc().nodes[spot.parentId] ? spot : undefined;
  };
  insertSpot.follow = (place, insert, key, count, full) => {
    const position = dropped?.parentId === place.parentId ? dropped.position : {};
    dropped = null;
    return followSteps(place, [insert], position, key, count, full);
  };
  insertSpot.done = () => setInsertAt(null);
  for (const type of ["copy", "cut", "paste"] as const)
    document.addEventListener(type, onClipboard);
  window.addEventListener("keydown", onEscape, true);
  window.addEventListener("dragover", keepFilesOut);
  window.addEventListener("drop", keepFilesOut);
  // A frame that was reloaded knows nothing of the toggle.
  ui.subscribe(() => {
    if (ui.get().canvasReady !== ready) {
      ready = ui.get().canvasReady;
      if (ready) {
        bridge.post({ type: "measure", on: canvasState.get().measure });
        bridge.post({ type: "insertAt", target: canvasState.get().insertAt });
        bridge.post({ type: "placement", free: canvasState.get().free });
        bridge.post({
          type: "mode",
          mode: can("design.write") ? "design" : can("content.write") ? "content" : "view",
        });
      }
    }
  });
}

let ready = false;
