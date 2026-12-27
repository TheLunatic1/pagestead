import { type DropTarget, isSlotFill, nodeLabel } from "@pagestead/canvas-protocol";
import type { BatchStep } from "@pagestead/commands";
import { children, componentOf, componentOrder, masterOf } from "@pagestead/doc";
import { libraryNode, type StarterComponent, starterSteps } from "@pagestead/library";
import type { Document } from "@pagestead/schema";
import { postPreview } from "../drag-preview.ts";
import { t } from "../i18n.ts";
import {
  bridge,
  defaultInsertTarget,
  dispatch,
  dispatchAll,
  getDoc,
  insertSpot,
  layersDrop,
  leaveComponent,
  notify,
  primary,
  requestDrop,
  select,
  ui,
} from "../session.ts";

const DRAG_THRESHOLD = 4;

const idIn = (result: unknown, key: string): string | undefined => {
  if (typeof result !== "object" || result === null) return undefined;
  const value = (result as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
};

/** "Save as component": the element becomes a component and an instance takes its place. */
export function saveAsComponent(nodeId: string): void {
  const doc = getDoc();
  if (!doc.nodes[nodeId]) return;
  const name = nodeLabel(doc, nodeId).split(".")[0] || t("components.untitled");
  const result = dispatch("component.create", { name, nodeId });
  const instanceId = idIn(result, "instanceId");
  if (instanceId) select([instanceId]);
  if (result !== undefined) notify(t("components.saved", { name }));
}

/** Whether an instance of `componentId` may sit under `parentId` (never inside itself). */
function fits(doc: Document, componentId: string, parentId: string): boolean {
  const into = masterOf(doc, doc.nodes[parentId]);
  return !into || !componentOrder(doc, componentId).includes(into.id);
}

/**
 * Where a click puts a new instance: after the selection, as for anything else added.
 * Beside the content of a slot, never beside the slot itself, whose place is fixed.
 */
function clickTarget(): DropTarget | undefined {
  const doc = getDoc();
  const id = primary();
  const selected = id ? doc.nodes[id] : undefined;
  if (selected && isSlotFill(doc, selected))
    return { parentId: selected.id, index: children(doc, selected.id).length };
  return defaultInsertTarget();
}

/** Run the steps as one batch; the instance they make is told where it sits, and selected. */
function run(steps: BatchStep[], instance: { step: number; key: string }, place: DropTarget): void {
  steps.push(...(insertSpot.follow?.(place, instance.step, instance.key, steps.length) ?? []));
  const results = dispatchAll(steps);
  insertSpot.done?.();
  const id = idIn(results?.[instance.step], instance.key);
  if (id) select([id]);
}

/** Put an instance of a component of the site on the page: one command, one undo step. */
export function placeInstance(componentId: string, target?: DropTarget): void {
  const doc = getDoc();
  const place = target ?? clickTarget();
  if (!place) return;
  if (!fits(doc, componentId, place.parentId)) {
    notify(
      t("components.place.inside", { name: doc.components[componentId]?.name ?? "" }),
      "error",
    );
    return;
  }
  run(
    [{ name: "instance.insert", input: { componentId, ...place } }],
    { step: 0, key: "id" },
    place,
  );
}

/**
 * Put an instance of a starter component on the page. The first time, the component is
 * made in the same batch, so undo takes back both and nothing is left half made.
 */
export function placeStarter(starter: StarterComponent, target?: DropTarget): void {
  const doc = getDoc();
  const place = target ?? clickTarget();
  if (!place) return;
  if (!fits(doc, starter.id, place.parentId)) {
    notify(t("components.place.inside", { name: starter.name }), "error");
    return;
  }
  const { steps, instance } = starterSteps(starter, doc, place, libraryNode(starter, doc));
  run(steps, instance, place);
}

/** Frame coordinates of a Studio pointer position, if it is over the canvas frame. */
function overCanvas(x: number, y: number): { x: number; y: number } | undefined {
  const frame = bridge.element;
  if (!frame) return undefined;
  const box = frame.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return undefined;
  const zoom = box.width / (frame.offsetWidth || box.width);
  return { x: (x - box.left) / zoom, y: (y - box.top) / zoom };
}

/**
 * Press on a component tile: a click places an instance at the default place; moving
 * first starts a drag that the canvas (or the Layers panel) resolves to a place.
 */
export function startTilePress(
  tile: { id: string; label: string; band: boolean },
  down: React.PointerEvent<HTMLElement>,
  place: (target?: DropTarget) => void,
): void {
  if (down.button !== 0) return;
  const start = { x: down.clientX, y: down.clientY };
  const picture = down.currentTarget;
  let dragging = false;
  let wasOver = false;
  let queued = 0;
  let last = start;
  const cancel = () =>
    bridge.post({ type: "externalDrag", phase: "cancel", x: 0, y: 0, label: "" });

  const forward = () => {
    queued = 0;
    const at = overCanvas(last.x, last.y);
    if (at && !wasOver) postPreview(picture, false);
    if (at)
      bridge.post({
        type: "externalDrag",
        phase: "move",
        x: at.x,
        y: at.y,
        label: tile.label,
        band: tile.band,
      });
    else if (wasOver) cancel();
    wasOver = at !== undefined;
    ui.set({
      addDrag: { itemId: tile.id, label: tile.label, x: last.x, y: last.y, overCanvas: wasOver },
    });
  };
  const onMove = (event: PointerEvent) => {
    last = { x: event.clientX, y: event.clientY };
    if (!dragging) {
      if (Math.hypot(last.x - start.x, last.y - start.y) < DRAG_THRESHOLD) return;
      dragging = true;
      ui.set({ dragging: true });
    }
    // One message per frame is all the canvas can use.
    if (queued === 0) queued = requestAnimationFrame(forward);
  };
  const finish = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(queued);
    ui.set({ addDrag: null, dragging: false, dropLabel: "" });
  };
  const onUp = (event: PointerEvent) => {
    finish();
    if (!dragging) return place();
    const at = overCanvas(event.clientX, event.clientY);
    if (!at) {
      if (wasOver) cancel();
      const layer = layersDrop.resolve?.(event.clientX, event.clientY);
      if (layer) place(layer);
      return;
    }
    void requestDrop(at.x, at.y, tile.label, tile.band).then((target) => {
      if (target) place(target);
    });
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish();
    cancel();
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("keydown", onKey, true);
}

/** Delete a component. In use: `detach` leaves every instance behind as ordinary elements. */
export function removeComponent(id: string, inUse: "refuse" | "detach"): void {
  if (ui.get().pageId === id) leaveComponent();
  dispatch("component.remove", { id, inUse });
}

/** "Detach": the instance becomes ordinary elements, a copy of the component as it shows. */
export function detachInstance(id: string): void {
  if (dispatch("instance.detach", { id }) !== undefined) select([id]);
}

/** The instance a node is, or sits in the slot of; what "Edit component" opens from it. */
export function instanceAt(doc: Document, id: string | undefined): string | undefined {
  const node = id ? doc.nodes[id] : undefined;
  if (!node) return undefined;
  if (componentOf(doc, node)) return node.id;
  return isSlotFill(doc, node) ? (node.parentId ?? undefined) : undefined;
}

/** Whether `id` can become a component: an element of the page, not a whole instance's slot. */
export function canSaveAsComponent(doc: Document, id: string | undefined): boolean {
  const node = id ? doc.nodes[id] : undefined;
  if (!node || node.parentId === null || node.kind !== "element") return false;
  // The element a component is made of is that component already.
  return doc.nodes[node.parentId]?.parentId !== null || !masterOf(doc, node);
}
