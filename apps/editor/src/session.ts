import {
  acceptsChildren,
  type ComponentInfo,
  type ComponentsState,
  type DropContext,
  type DropTarget,
  type EditedNode,
  editedField,
  type FromCanvas,
  isFree,
  isTextEditable,
  moveIndex,
  positionOf,
  type Rect,
  slotTags,
  textEditSteps,
} from "@pagestead/canvas-protocol";
import { type BatchStep, CommandError, createRegistry } from "@pagestead/commands";
import {
  children,
  componentOf,
  componentRoot,
  isAncestor,
  isLeafKind,
  scopeRootId,
} from "@pagestead/doc";
import { isBand, type LibraryItem, libraryNode } from "@pagestead/library";
import {
  BASE_BREAKPOINT,
  type Change,
  type Document,
  type JsonValue,
  variantSourceId,
} from "@pagestead/schema";
import { SyncClient } from "@pagestead/sync";
import { can, checkAccess, loadAccess } from "./access/access.ts";
import { fillsWidth } from "./add-target.ts";
import { CanvasBridge } from "./canvas-bridge.ts";
import { setEngineSite } from "./engine.ts";
import { t } from "./i18n.ts";
import { placementAfter } from "./placement.ts";
import { createStore, useSelector } from "./store.ts";
import { type ConnectionStatus, chooseTransport, type Transport } from "./transport.ts";

export type StyleState = "" | ":hover" | ":focus" | ":focus-visible" | ":active";

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

/** The one dialog that can be open over the Studio. */
export type Dialog =
  | { kind: "library-add"; nodeId: string }
  | { kind: "library-edit"; itemId: string }
  | { kind: "library-delete"; itemId: string };

export interface UiState {
  ready: boolean;
  connection: ConnectionStatus;
  pending: number;
  /** Whether the Engine has a step of this user's to undo or redo. */
  canUndo: boolean;
  canRedo: boolean;
  /** The page on the canvas, or the component whose master is being edited. */
  pageId: string;
  /** While a component is edited: the page to go back to. */
  returnPageId: string | null;
  /** While a component is edited: the variant whose look is being changed, if any. */
  variantEdit: string | null;
  /** The entry shown on the canvas by a page made for its collection; null: the first. */
  previewEntry: string | null;
  selection: readonly string[];
  hoverId: string | null;
  breakpointId: string;
  styleState: StyleState;
  /** Scale of the canvas frame. `fit`: follow the stage width instead of a fixed value. */
  zoom: number;
  fit: boolean;
  canvasReady: boolean;
  /** A drag is running inside the canvas (move, resize) or over it (from the Add panel). */
  dragging: boolean;
  fps: number | null;
  frameMs: number | null;
  /** Selection rectangles in frame coordinates, as reported by the canvas. */
  rects: readonly { id: string; rect: Rect }[];
  computed: { id: string; styles: Record<string, string> } | null;
  textEditingId: string | null;
  /** What Enter does in the text being edited: add a line, or finish. */
  textEditMode: "single" | "multi";
  dropLabel: string;
  paletteOpen: boolean;
  contextMenu: { x: number; y: number; id: string | null } | null;
  /** An Add-panel item being dragged in the Studio window. */
  addDrag: { itemId: string; label: string; x: number; y: number; overCanvas: boolean } | null;
  toasts: readonly Toast[];
  dialog: Dialog | null;
  /** The Add panel's open tab. */
  addTab: "elements" | "sections" | "components" | "mine" | "site";
  /** The Inspector is previewing a value on the canvas (scrubbing). */
  scrubbing: boolean;
  /** What is being previewed on the primary element, so every control can show it. */
  live: Readonly<Record<string, string>> | null;
  message: string | null;
  /** The site's code components, as the Engine last described them. */
  components: readonly ComponentInfo[];
  /** The version of the component list the canvas has on screen; -1 before the first. */
  componentsShown: number;
}

export const registry = createRegistry();
export const bridge = new CanvasBridge();

export const ui = createStore<UiState>({
  ready: false,
  connection: "connecting",
  pending: 0,
  canUndo: false,
  canRedo: false,
  pageId: "",
  returnPageId: null,
  variantEdit: null,
  previewEntry: null,
  selection: [],
  hoverId: null,
  breakpointId: BASE_BREAKPOINT,
  styleState: "",
  zoom: 1,
  fit: true,
  canvasReady: false,
  dragging: false,
  fps: null,
  frameMs: null,
  rects: [],
  computed: null,
  textEditingId: null,
  textEditMode: "single",
  dropLabel: "",
  paletteOpen: false,
  contextMenu: null,
  addDrag: null,
  toasts: [],
  dialog: null,
  addTab: "elements",
  scrubbing: false,
  live: null,
  message: null,
  components: [],
  componentsShown: -1,
});

let transport: Transport | undefined;
export const client = new SyncClient(registry, (message) => transport?.send(message));

// ---------------------------------------------------------------------------
// Reading

export function getDoc(): Document {
  return client.doc;
}

const subscribeDoc = (listener: () => void) => client.subscribe(listener);
const subscribeUi = (listener: () => void) => ui.subscribe(listener);

/** Read a slice of the document; re-renders only when that slice changes. */
export function useDoc<R>(selector: (doc: Document) => R): R {
  return useSelector(subscribeDoc, getDoc, selector);
}

export function useUi<R>(selector: (state: UiState) => R): R {
  return useSelector(subscribeUi, ui.get, selector);
}

export function rootIdOf(doc: Document, pageId: string): string | undefined {
  return scopeRootId(doc, pageId);
}

/**
 * Where an element's own style is written: the element, or, while a variant of its
 * component is being restyled, that variant's style source for it.
 */
export function localSource(nodeId: string, variantId: string | null = ui.get().variantEdit) {
  return variantId === null ? nodeId : variantSourceId(nodeId, variantId);
}

// ---------------------------------------------------------------------------
// Editing: every change is a command, and one user action is one undo step: a single
// command, or several sent together as a batch.

let toastId = 0;

export function dismissToast(id: number): void {
  ui.set({ toasts: ui.get().toasts.filter((toast) => toast.id !== id) });
}

/**
 * Tell the user something happened, in a toast. Errors stay longer: they are the ones
 * that must not be missed.
 */
export function notify(message: string, kind: Toast["kind"] = "info"): void {
  const id = ++toastId;
  // The same thing said twice in a row is one message, not a stack of them.
  const others = ui.get().toasts.filter((toast) => toast.text !== message);
  ui.set({ message, toasts: [...others.slice(-3), { id, kind, text: message }] });
  setTimeout(() => dismissToast(id), kind === "error" ? 9000 : 4000);
}

function report(error: unknown): void {
  if (!(error instanceof CommandError)) throw error;
  notify(t("error.command", { message: error.message }), "error");
}

/** Run a command. Returns its predicted result (null if it has none), or undefined if refused. */
/** The Engine refuses it anyway; asking here spares the person a change that jumps back. */
function permitted(names: readonly string[]): boolean {
  const refused = names.some((name) => {
    const command = registry.get(name);
    return command !== undefined && !can(command.permission);
  });
  if (refused) notify(t("access.denied"), "error");
  return !refused;
}

export function dispatch(name: string, input: unknown): JsonValue | undefined {
  if (!permitted([name])) return undefined;
  try {
    const outcome = client.dispatch(name, input);
    outcome.confirmed.catch(report);
    return outcome.result ?? null;
  } catch (error) {
    report(error);
    return undefined;
  }
}

/** Run several commands as one undo step, all or nothing. Returns their results, or undefined if refused. */
export function dispatchAll(steps: readonly BatchStep[]): JsonValue[] | undefined {
  if (steps.length === 0) return [];
  if (!permitted(steps.map((step) => step.name))) return undefined;
  try {
    const outcome = client.dispatchBatch(steps);
    outcome.confirmed.catch(report);
    return outcome.result;
  } catch (error) {
    report(error);
    return undefined;
  }
}

export function undo(): void {
  if (client.canUndo) client.undo();
}

export function redo(): void {
  if (client.canRedo) client.redo();
}

// ---------------------------------------------------------------------------
// Selection and navigation

/** A state is styled on one element: with another element selected, the choice is over. */
function stateFor(ids: readonly string[]): StyleState {
  const state = ui.get();
  return ids[0] !== undefined && ids[0] === state.selection[0] ? state.styleState : "";
}

/** Have the canvas show the selected element in the state being styled, or stop. */
function syncStatePreview(): void {
  const { selection, styleState } = ui.get();
  const id = styleState === "" ? undefined : selection[0];
  bridge.post({ type: "statePreview", id: id ?? null, state: id ? styleState : "" });
}

export function select(ids: readonly string[], reveal = true): void {
  ui.set({ selection: ids, contextMenu: null, styleState: stateFor(ids) });
  bridge.post({ type: "select", ids: [...ids], reveal });
  syncStatePreview();
}

/** Style the selected element as it is in a state (":hover"…); "" goes back to its normal look. */
export function setStyleState(styleState: StyleState): void {
  ui.set({ styleState });
  syncStatePreview();
}

export function setHover(id: string | null): void {
  if (ui.get().hoverId === id) return;
  ui.set({ hoverId: id });
  bridge.post({ type: "hover", id });
}

export function setPage(pageId: string): void {
  // Whatever points at a node by its page may point into a component's master.
  if (Object.hasOwn(getDoc().components, pageId)) {
    editComponent(pageId);
    return;
  }
  if (!getDoc().pages[pageId] || ui.get().pageId === pageId) return;
  showScope(pageId, null);
}

function showScope(pageId: string, returnPageId: string | null): void {
  ui.set({
    pageId,
    returnPageId,
    variantEdit: null,
    selection: [],
    hoverId: null,
    rects: [],
    computed: null,
    styleState: "",
  });
  bridge.post({ type: "page", pageId });
  syncStatePreview();
}

/** Put a component's master on the canvas in place of the page; `leaveComponent` goes back. */
export function editComponent(componentId: string): void {
  const state = ui.get();
  if (!Object.hasOwn(getDoc().components, componentId) || state.pageId === componentId) return;
  showScope(componentId, state.returnPageId ?? state.pageId);
}

export function leaveComponent(): void {
  const doc = getDoc();
  const back = ui.get().returnPageId;
  if (back === null) return;
  showScope(doc.pages[back] ? back : (Object.keys(doc.pages)[0] ?? ""), null);
}

/** Draw the master in a variant and send style edits to it; null is the component itself. */
export function setVariantEdit(variantId: string | null): void {
  if (ui.get().returnPageId === null || ui.get().variantEdit === variantId) return;
  ui.set({ variantEdit: variantId });
  bridge.post({ type: "variantPreview", ids: variantId === null ? [] : [variantId] });
}

/** Design a page made for entries with this one's content in it. */
export function setPreviewEntry(entryId: string | null): void {
  ui.set({ previewEntry: entryId });
  bridge.post({ type: "previewEntry", entryId });
}

export function setBreakpoint(breakpointId: string): void {
  if (!getDoc().breakpoints[breakpointId]) return;
  ui.set({ breakpointId });
  bridge.post({ type: "breakpoint", breakpointId });
}

export function primary(): string | undefined {
  return ui.get().selection[0];
}

/** Everything selected, the primary node first. One id, or none, for a single selection. */
export function selectedIds(): readonly string[] {
  return ui.get().selection;
}

const selectionOf = (state: UiState) => state.selection;

export function useSelectedIds(): readonly string[] {
  return useUi(selectionOf);
}

export function selectParent(): void {
  const id = primary();
  const parentId = id ? getDoc().nodes[id]?.parentId : null;
  if (parentId) select([parentId]);
  else select([]);
}

/** Arrow keys: up/down walk siblings, left goes to the parent, right into the first child. */
export function walk(direction: "up" | "down" | "left" | "right"): void {
  const doc = getDoc();
  const id = primary();
  const node = id ? doc.nodes[id] : undefined;
  if (!node) {
    const root = rootIdOf(doc, ui.get().pageId);
    if (root) select([root]);
    return;
  }
  const elements = (parentId: string) => children(doc, parentId).filter((n) => !isLeafKind(n.kind));
  if (direction === "left") {
    if (node.parentId) select([node.parentId]);
  } else if (direction === "right") {
    const first = elements(node.id)[0];
    if (first) select([first.id]);
  } else if (node.parentId) {
    const siblings = elements(node.parentId);
    const at = siblings.findIndex((n) => n.id === node.id);
    const next = siblings[at + (direction === "up" ? -1 : 1)];
    if (next) select([next.id]);
  }
}

// ---------------------------------------------------------------------------
// Actions shared by the toolbar, context menu, keyboard and palette

/** Selected nodes that can be acted on: no page root, nothing inside another selected node. */
function actionable(): string[] {
  const doc = getDoc();
  const ids = ui.get().selection.filter((id) => doc.nodes[id] && doc.nodes[id]!.parentId !== null);
  return ids.filter((id) => !ids.some((other) => other !== id && isAncestor(doc, other, id)));
}

export function removeSelection(): void {
  const ids = actionable();
  if (ids.length === 0) return;
  const first = positionOf(getDoc(), ids[0]!);
  if (dispatchAll(ids.map((id) => ({ name: "node.remove", input: { id } }))) === undefined) return;
  // Keep the keyboard flowing: land on a neighbour, else the parent.
  if (first) {
    const siblings = children(getDoc(), first.parentId).filter((n) => !isLeafKind(n.kind));
    const next = siblings[Math.min(first.index, siblings.length - 1)];
    select([next?.id ?? first.parentId]);
  } else select([]);
}

const newId = (result: JsonValue | undefined): string | undefined =>
  typeof result === "object" && result !== null && !Array.isArray(result)
    ? typeof result.id === "string"
      ? result.id
      : undefined
    : undefined;

/** Copy a node with everything in it: right after itself, or at `target`. */
export function duplicate(id: string, target?: DropTarget): void {
  const copy = newId(dispatch("node.duplicate", target ? { id, ...target } : { id }));
  if (copy) select([copy]);
}

export function duplicateSelection(): void {
  const ids = actionable();
  const doc = getDoc();
  const steps: BatchStep[] = ids.map((id) => ({ name: "node.duplicate", input: { id } }));
  const { breakpointId } = ui.get();
  ids.forEach((id, i) => {
    // Exactly on top of the original a copy would look as if nothing had happened.
    if (isFree(doc, doc.nodes[id]?.parentId))
      steps.push({
        name: "style.set",
        input: {
          sourceId: { $ref: `steps[${i}].result.id` },
          breakpointId,
          state: "",
          declarations: placementAfter(doc, localSource(id), breakpointId, 24),
        },
      });
  });
  const results = dispatchAll(steps)?.slice(0, ids.length);
  const copies = (results ?? []).flatMap((result) => newId(result) ?? []);
  if (copies.length > 0) select(copies);
}

export function moveBy(delta: -1 | 1): void {
  const id = actionable()[0];
  const doc = getDoc();
  const at = id ? positionOf(doc, id) : undefined;
  if (!id || !at) return;
  const index = at.index + delta;
  if (index < 0 || index >= children(doc, at.parentId).length) return;
  dispatch("node.move", { id, parentId: at.parentId, index });
}

/**
 * `place`, or while a component is edited and `place` is beside its own element, the end
 * of that element: a component has one outer element. Undefined when that holds nothing.
 */
export function insideMaster(place: DropTarget): DropTarget | undefined {
  const doc = getDoc();
  const component = doc.components[ui.get().pageId];
  if (!component || place.parentId !== component.rootNodeId) return place;
  const root = componentRoot(doc, component);
  if (root && acceptsChildren(doc, root.id, getDropContext()))
    return { parentId: root.id, index: children(doc, root.id).length };
  notify(t("components.insert.single", { name: component.name }), "error");
  return undefined;
}

const fullWidth = (item: LibraryItem, styles: Record<string, string> = {}) =>
  fillsWidth(item) || (styles.width === "100%" && (styles["max-width"] ?? "100%") === "100%");

/** Where a click on an Add-panel item puts it: after the selection, else at the end of the page. */
export function defaultInsertTarget(item?: LibraryItem): DropTarget | undefined {
  const spot = insertSpot.target?.();
  if (spot) return spot;
  const doc = getDoc();
  const rootId = rootIdOf(doc, ui.get().pageId);
  if (!rootId) return undefined;
  let id = primary();
  const selected = id ? doc.nodes[id] : undefined;
  if (selected && isLeafKind(selected.kind)) id = selected.parentId ?? undefined;
  if (!id || !doc.nodes[id] || id === rootId || doc.nodes[id]!.pageId !== ui.get().pageId)
    return insideMaster({ parentId: rootId, index: children(doc, rootId).length });
  // A whole section belongs between sections, not inside the one being edited.
  if (item && (item.category === "sections" || (item.category === "mine" && isBand(item.node))))
    while (doc.nodes[id]!.parentId !== rootId) id = doc.nodes[id]!.parentId!;
  const at = positionOf(doc, id);
  return at ? insideMaster({ parentId: at.parentId, index: at.index + 1 }) : undefined;
}

export function insertItem(item: LibraryItem, target?: DropTarget): void {
  const place = target ?? defaultInsertTarget(item);
  if (!place) return;
  const node = libraryNode(item, getDoc());
  const insert = { name: "node.insert", input: { ...place, node } };
  // Where things are placed by position the new node also needs to be told where it sits.
  const follow = insertSpot.follow?.(place, 0, "id", 1, fullWidth(item, node.styles)) ?? [];
  const id = newId(
    follow.length > 0 ? dispatchAll([insert, ...follow])?.[0] : dispatch(insert.name, insert.input),
  );
  insertSpot.done?.();
  if (id) select([id]);
}

/**
 * Set by the canvas actions. `target`: a spot picked with a "+" on the page, where the
 * next thing added goes. `follow`: the steps after the one that inserts a node at `place`
 * (step `insert` of `count`, its id under `key`) that put it exactly where it was dropped;
 * `full`: it is as wide as what holds it, so it cannot be anywhere but at the left.
 * `done`: something was added.
 */
export const insertSpot: {
  target: (() => DropTarget | undefined) | null;
  follow:
    | ((
        place: DropTarget,
        insert: number,
        key: string,
        count: number,
        full?: boolean,
      ) => BatchStep[])
    | null;
  done: (() => void) | null;
} = { target: null, follow: null, done: null };

/** `target.index` counts all current children, as a drop indicator shows it. */
export function moveNode(id: string, target: DropTarget): void {
  dispatch("node.move", {
    id,
    parentId: target.parentId,
    index: moveIndex(getDoc(), id, target.parentId, target.index),
  });
}

/** Set declarations at the active breakpoint and state; an empty value removes the declaration. */
export function setStyle(sourceId: string, declarations: Record<string, string>): void {
  const { breakpointId, styleState } = ui.get();
  const set: Record<string, string> = {};
  const unset: string[] = [];
  for (const [property, value] of Object.entries(declarations)) {
    if (value.trim() === "") unset.push(property);
    else set[property] = value.trim();
  }
  const steps: BatchStep[] = [];
  const where = { sourceId, breakpointId, state: styleState };
  if (Object.keys(set).length > 0)
    steps.push({ name: "style.set", input: { ...where, declarations: set } });
  if (unset.length > 0) steps.push({ name: "style.unset", input: { ...where, properties: unset } });
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else dispatchAll(steps);
  bridge.post({ type: "stylePreviewClear" });
  ui.set({ scrubbing: false, live: null });
}

/** Rename a declaration: the old property goes and the new one takes its value, as one step. */
export function renameStyle(sourceId: string, from: string, to: string, value: string): void {
  const { breakpointId, styleState } = ui.get();
  const where = { sourceId, breakpointId, state: styleState };
  dispatchAll([
    { name: "style.unset", input: { ...where, properties: [from] } },
    { name: "style.set", input: { ...where, declarations: { [to]: value } } },
  ]);
}

/** Show a value on the canvas without committing it (scrubbing a number, dragging a color). */
export function previewStyle(sourceId: string, declarations: Record<string, string>): void {
  ui.set({ scrubbing: true });
  bridge.post({ type: "stylePreview", sourceId, state: ui.get().styleState, declarations });
}

/** Set a prop of a code component; `undefined` removes it, so the component's default applies. */
export function setComponentProp(id: string, name: string, value: JsonValue | undefined): void {
  if (value === undefined) dispatch("node.setProps", { id, unset: [name] });
  else dispatch("node.setProps", { id, set: { [name]: value } });
}

export function setProp(id: string, name: string, value: string): void {
  if (value === "") dispatch("node.setProps", { id, unset: [name] });
  else dispatch("node.setProps", { id, set: { [name]: value } });
}

/** What an image or a link shows, which people who do not design may change too. */
export function setContent(
  id: string,
  content: { src?: string; alt?: string; href?: string | null },
): void {
  dispatch("node.setContent", { id, ...content });
}

export function editText(id?: string): void {
  const target = id ?? primary();
  if (target && isTextEditable(getDoc(), target)) bridge.post({ type: "editText", id: target });
}

// ---------------------------------------------------------------------------
// Keyboard: one map for keys pressed in the Studio and keys forwarded from the canvas.

export interface KeyInput {
  key: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  alt: boolean;
}

/** Returns true when the key was handled. */
export function handleKey(input: KeyInput): boolean {
  const command = input.ctrl || input.meta;
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  if (command) {
    if (key === "z") input.shift ? redo() : undo();
    else if (key === "y") redo();
    else if (key === "d") duplicateSelection();
    else if (key === "k") ui.set({ paletteOpen: !ui.get().paletteOpen });
    else return false;
    return true;
  }
  switch (key) {
    case "Delete":
    case "Backspace":
      removeSelection();
      return true;
    case "Escape":
      if (ui.get().contextMenu) ui.set({ contextMenu: null });
      else selectParent();
      return true;
    case "Enter":
      editText();
      return true;
    case "ArrowUp":
      walk("up");
      return true;
    case "ArrowDown":
      walk("down");
      return true;
    case "ArrowLeft":
      walk("left");
      return true;
    case "ArrowRight":
      walk("right");
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Canvas wiring

let componentsState: ComponentsState | undefined;
let dropContext: DropContext = {};

/** What the drop rules need to know about code components (which ones hold children). */
export function getDropContext(): DropContext {
  return dropContext;
}

/**
 * The Engine rebuilt the site's components. The list feeds the Add panel and the
 * Inspector; the canvas is told to import the new module, which it does in place.
 * Component code itself never comes into this window: only its description does.
 */
function onComponents(state: ComponentsState): void {
  componentsState = state;
  dropContext = { slots: slotTags(state.components) };
  ui.set({ components: state.components });
  if (ui.get().canvasReady) bridge.post({ type: "components", ...state });
}

let dropReply: ((target: DropTarget | null) => void) | undefined;

/**
 * Set by the Layers panel while it is on screen: where something dragged from elsewhere
 * in the Studio would land in the tree at a viewport point. undefined: not over the panel.
 */
export const layersDrop: {
  resolve: ((x: number, y: number) => DropTarget | null | undefined) | null;
} = { resolve: null };

/** What was typed, as words and line breaks. */
function plainText(content: readonly EditedNode[]): string {
  return content
    .map((node) =>
      node.type === "text"
        ? node.text
        : node.type === "break"
          ? "\n"
          : plainText(node.children ?? []),
    )
    .join("");
}

/** Text was edited on the page: record it as the fewest commands, in one undo step. */
function recordTextEdit(message: Extract<FromCanvas, { type: "textEdit" }>): void {
  const doc = getDoc();
  const field = editedField(doc, message.id);
  if (field !== undefined) {
    const entry = message.entryId === undefined ? undefined : doc.entries[message.entryId];
    const text = plainText(message.content).trim();
    if (entry && text !== String(entry.values[field] ?? "").trim())
      dispatch("entry.update", { id: entry.id, values: { [field]: text } });
    bridge.post({ type: "textEditDone" });
    return;
  }
  const steps = textEditSteps(doc, message.id, message.content);
  if (steps === null) notify(t("error.textEdit"), "error");
  else if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1)
    dispatch("node.editText", { id: message.id, content: message.content });
  // After the changes above have gone to the canvas: it may draw from the document again.
  bridge.post({ type: "textEditDone" });
}

function initCanvas(): void {
  const state = ui.get();
  if (!state.ready) return;
  bridge.post({
    type: "init",
    doc: getDoc(),
    pageId: state.pageId,
    breakpointId: state.breakpointId,
    selection: [...state.selection],
  });
  if (componentsState) bridge.post({ type: "components", ...componentsState });
  if (state.variantEdit !== null) bridge.post({ type: "variantPreview", ids: [state.variantEdit] });
  if (state.previewEntry !== null)
    bridge.post({ type: "previewEntry", entryId: state.previewEntry });
  ui.set({ canvasReady: true });
  syncStatePreview();
}

/** Ask the canvas where a drop at frame coordinates lands. Resolves null when nowhere valid. */
export function requestDrop(
  x: number,
  y: number,
  label: string,
  band = false,
): Promise<DropTarget | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      dropReply = undefined;
      resolve(null);
    }, 1000);
    dropReply = (target) => {
      clearTimeout(timer);
      dropReply = undefined;
      resolve(target);
    };
    bridge.post({ type: "externalDrag", phase: "drop", x, y, label, band });
  });
}

/** Frame coordinates (as the canvas reports them) to Studio viewport coordinates. */
export function frameToViewport(x: number, y: number): { x: number; y: number } | undefined {
  const frame = bridge.element;
  if (!frame) return undefined;
  const box = frame.getBoundingClientRect();
  const zoom = box.width / (frame.offsetWidth || box.width);
  return { x: box.left + x * zoom, y: box.top + y * zoom };
}

let canvasAnnounced = false;

function fromCanvas(message: FromCanvas): void {
  switch (message.type) {
    case "ready":
      canvasAnnounced = true;
      initCanvas();
      break;
    case "select":
      ui.set({ selection: message.ids, contextMenu: null, styleState: stateFor(message.ids) });
      syncStatePreview();
      break;
    case "hover":
      ui.set({ hoverId: message.id });
      break;
    case "rects":
      ui.set({ rects: message.selection });
      break;
    case "computed":
      ui.set({ computed: { id: message.id, styles: message.styles } });
      break;
    case "command":
      dispatch(message.name, message.input);
      break;
    case "duplicate":
      duplicate(message.id, message.target);
      break;
    case "dropTarget":
      ui.set({ dropLabel: message.label });
      break;
    case "externalDrop":
      dropReply?.(message.target);
      break;
    case "key":
      handleKey(message);
      break;
    case "contextMenu": {
      const at = frameToViewport(message.x, message.y);
      if (at) ui.set({ contextMenu: { id: message.id, ...at } });
      break;
    }
    case "pointerDown":
      // Presses inside the frame never reach this document; tell open popups and fields.
      ui.set({ contextMenu: null });
      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== bridge.element
      )
        document.activeElement.blur();
      document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      break;
    case "drag":
      ui.set({ dragging: message.active, ...(message.active ? {} : { fps: null, frameMs: null }) });
      break;
    case "telemetry":
      ui.set({ fps: message.fps, frameMs: message.frameMs });
      break;
    case "textEditing":
      ui.set({ textEditingId: message.id, textEditMode: message.mode ?? "single" });
      break;
    case "textEdit":
      recordTextEdit(message);
      break;
    case "componentsLoaded":
      ui.set({ componentsShown: message.version });
      break;
    case "editComponent": {
      const component = componentOf(getDoc(), getDoc().nodes[message.id]);
      if (component) editComponent(component.id);
      break;
    }
  }
}

/** Once the Engine has every change made here, for a request that builds on them. */
export function settled(timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const look = () => {
      if (client.pendingCount === 0) resolve();
      else if (Date.now() - started > timeoutMs) reject(new Error(t("error.offline")));
      else setTimeout(look, 50);
    };
    look();
  });
}

function onDocChange(): void {
  const doc = getDoc();
  const state = ui.get();
  const patch: Partial<UiState> = {
    pending: client.pendingCount,
    canUndo: client.canUndo,
    canRedo: client.canRedo,
  };
  const becameReady = !state.ready && client.ready;
  if (becameReady) {
    patch.ready = true;
    patch.pageId = Object.values(doc.pages).sort((a, b) => (a.path < b.path ? -1 : 1))[0]?.id ?? "";
  } else if (state.ready && state.returnPageId !== null) {
    const component = doc.components[state.pageId];
    if (!component) {
      // The component being edited is gone (deleted, or its creation undone).
      patch.pageId = doc.pages[state.returnPageId]
        ? state.returnPageId
        : (Object.keys(doc.pages)[0] ?? "");
      patch.returnPageId = null;
      patch.variantEdit = null;
    } else if (
      state.variantEdit !== null &&
      !component.variants.some((variant) => variant.id === state.variantEdit)
    ) {
      patch.variantEdit = null;
      bridge.post({ type: "variantPreview", ids: [] });
    }
  } else if (state.ready && !doc.pages[state.pageId]) {
    patch.pageId = Object.keys(doc.pages)[0] ?? "";
  }
  const selection = state.selection.filter((id) => doc.nodes[id]);
  if (selection.length !== state.selection.length) {
    patch.selection = selection;
    if (selection[0] !== state.selection[0]) patch.styleState = "";
  }
  if (!doc.breakpoints[state.breakpointId]) patch.breakpointId = BASE_BREAKPOINT;
  ui.set(patch);
  if (patch.styleState !== undefined) syncStatePreview();

  // The frame may have loaded before the document arrived.
  if (becameReady && canvasAnnounced) {
    initCanvas();
    return;
  }
  if (ui.get().canvasReady && patch.pageId !== undefined)
    bridge.post({ type: "page", pageId: patch.pageId });
}

/**
 * The canvas holds its own copy of the document and is sent exactly what moved the
 * view. Before it is ready there is nothing to patch: `initCanvas` sends the whole
 * document. This runs before `onDocChange`, so a page switch follows its changes.
 */
function onChanges(changes: readonly Change[]): void {
  if (ui.get().canvasReady) bridge.post({ type: "changes", changes: [...changes] });
}

let started = false;
export function start(): void {
  if (started) return;
  started = true;
  bridge.on(fromCanvas);
  client.onChanges(onChanges);
  client.subscribe(onDocChange);
  chooseTransport(window.location).then(
    async (chosen) => {
      transport = chosen;
      setEngineSite(chosen.site);
      // What is on screen depends on who is looking, so that comes first.
      if (chosen.site !== null && !(await loadAccess())) return;
      chosen.start(
        (message) => client.receive(message),
        (connection) => {
          ui.set({ connection });
          if (connection === "offline") void checkAccess();
        },
        onComponents,
      );
    },
    (error: unknown) => {
      ui.set({ connection: "offline" });
      notify(error instanceof Error ? error.message : String(error), "error");
    },
  );
}

/** The canvas frame was (re)created: it will announce itself with `ready`. */
export function canvasDetached(): void {
  canvasAnnounced = false;
  ui.set({ canvasReady: false, rects: [], dragging: false, componentsShown: -1 });
}
