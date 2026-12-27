import {
  acceptsChildren,
  authoredValue,
  COMPUTED_PROPERTIES,
  copyPayload,
  type DropContext,
  type DropTarget,
  dragUnit,
  dropLabel,
  type FreeLayout,
  type FreeSizes,
  type FromCanvas,
  freeIssues,
  freePlacement,
  fromPx,
  type Guide,
  isFree,
  isPlainText,
  isSamePlace,
  isTextEditable,
  nodeLabel,
  parseLength,
  payloadHtml,
  payloadText,
  slotTags,
  snapRect,
  spotName,
  type ToCanvas,
  textEditMode,
  textEditSteps,
  textEditTarget,
  tidyRect,
  topNodes,
  type UnitContext,
} from "@pagestead/canvas-protocol";
import { MOTIONS, type MotionKey } from "@pagestead/css";
import { apply, children, componentOf, isLeafKind, scopeRootId } from "@pagestead/doc";
import {
  type ComponentMap,
  createDocStore,
  type DocStore,
  PageRenderer,
} from "@pagestead/renderer";
import type { Document } from "@pagestead/schema";
import { createRoot, type Root } from "react-dom/client";
import { createBridge } from "./bridge.ts";
import { installRuntime, loadComponents } from "./components.tsx";
import type { Point, Rect } from "./drop.ts";
import { carriesFiles, pickImageFiles } from "./files.ts";
import { Ghost } from "./ghost.ts";
import {
  contentRect,
  type DragCache,
  elementOf,
  nodeIdAt,
  placeRect,
  pointAtCopy,
  type Resolved,
  rectOf,
  resolveDrop,
  visualAt,
} from "./hit.ts";
import { syncLang } from "./lang.ts";
import { type MarqueeNode, marqueeHits } from "./marquee.ts";
import {
  type MeasureLine,
  type Outline,
  Overlay,
  type Plus,
  type SpacingHandle,
  type Warning,
} from "./overlay.ts";
import {
  canFreeze,
  containerAt,
  drawnFree,
  freeze,
  intoPadding,
  keepLine,
  movable,
  type Natural,
  naturalBox,
  oneCell,
  PICTURES,
  shapeOf,
  showFrozen,
  sizesOf,
  snapTargets,
  widthOf,
} from "./place.ts";
import {
  type Anchor,
  type AxisPlan,
  anchorOf,
  edgesOf,
  fewHandles,
  handlesOf,
  isResizeHandle,
  planAxis,
  type ResizeHandle,
  resizeBox,
  type Size,
} from "./resize.ts";
import { spacingArea, spacingHandles, spacingSpec } from "./spacing.ts";
import { StyleSheets } from "./styles.ts";
import {
  beginEdit,
  endEdit,
  pastedText,
  readContent,
  restore,
  type TextEdit,
  whiteSpaceOf,
} from "./text-edit.ts";

const DRAG_THRESHOLD = 4;
const SCROLL_ZONE = 56;
/** Pixels per frame at the very edge; it eases in from the start of the zone. */
const SCROLL_MAX = 24;
/** Screen pixels within which a free-positioned element snaps to a guide. */
const SNAP = 8;
/** Space above and below something dropped on the bare page, in the section made for it. */
const WRAP_SPACE = 48;
/** Screen pixels around a gap between sections in which its "+" shows. */
const PLUS_REACH = 12;
/** How far it moves aside for the handle of the selected section. */
const PLUS_ASIDE = 44;
/** Outlines and rectangles reported for at most this many selected nodes. */
const MAX_OUTLINES = 300;

/** A child of a free container being moved inside it. Rectangles are page coordinates. */
interface FreeMove {
  containerId: string;
  container: Rect;
  /** The pointer, in page coordinates, when the drag began. */
  start: Point;
  items: { id: string; rect: Rect; stretch: boolean }[];
  /** What the move snaps to: the other children and the container itself. */
  targets: Rect[];
  placements: Record<string, Record<string, string>>;
  moved: boolean;
}

/** Nodes being moved to exactly where they are let go. Rectangles are page coordinates. */
interface PlaceMove {
  start: Point;
  /** The first is the one under the pointer. */
  items: (Natural & { id: string; stretched: boolean })[];
  /** The containers the nodes are in, made free so that what stays behind does not move. */
  sources: FreeLayout[];
  /** The one container all of them are in, when they can be moved about inside it. */
  home: string | null;
}

/** Where a box lands when it is let go now, in page coordinates. */
interface Landing {
  containerId: string;
  /** The container's content box, and the whole of it. */
  box: Rect;
  outer: Rect;
  rect: Rect;
  dx: number;
  dy: number;
  guides: Guide[];
  spot: string;
}

interface PageBand {
  id: string;
  index: number;
  top: number;
  bottom: number;
}

type Drag =
  | { kind: "pending"; id: string; start: Point; pointerId: number; toggle: boolean }
  | {
      kind: "node";
      ids: string[];
      primary: string;
      duplicate: boolean;
      pointerId: number;
      /** Where in the primary element the pointer took hold. */
      grab: Point;
      /** Each dragged element's box relative to the primary's top left corner. */
      boxes: Record<string, Rect>;
      free: FreeMove | null;
      inFree: boolean;
      place: PlaceMove | null;
      /** A whole section: it goes between the page's sections. */
      band: boolean;
      /** Ctrl is held: nothing snaps. */
      loose: boolean;
    }
  | {
      kind: "external";
      label: string;
      band: boolean;
      /** How big the thing is, once its picture is drawn; null when it has none. */
      size: Size | null;
    }
  | {
      kind: "resize";
      id: string;
      handle: ResizeHandle;
      start: Point;
      size: Size;
      /** Padding and border, when the declared size does not include them. */
      inset: Size;
      unit: { width: string; height: string };
      context: { width: UnitContext; height: UnitContext };
      plan: ResizePlan;
      /** Set when it is a container, which grows with what is in it. */
      grows: Growth | null;
      limits: Limits;
      /** The handles shown while this drag lasts: those the box had when it began. */
      handles: readonly ResizeHandle[];
      pointerId: number;
      declarations: Record<string, string>;
    }
  | {
      kind: "spacing";
      id: string;
      name: string;
      start: Point;
      startPx: number;
      max: number;
      unit: string;
      context: UnitContext;
      pointerId: number;
      declarations: Record<string, string>;
    }
  | {
      kind: "marquee";
      /** Page coordinates. */
      origin: Point;
      base: string[];
      nodes: MarqueeNode[];
      rects: Map<string, Rect>;
      pointerId: number;
    };

let doc: Document | undefined;
let store: DocStore | undefined;
let pageId = "";
/** The variants a component's master is drawn in while it is the page. */
let previewVariants: readonly string[] = [];
/** The entry a page made for entries is drawn with; undefined: the first. */
let entryId: string | undefined;
let breakpointId = "base";
let selection: string[] = [];
let hoverId: string | null = null;
let drag: Drag | null = null;
let editing: TextEdit | null = null;
/** A finished edit whose element still shows what was typed, until the document says the same. */
let settling: TextEdit | null = null;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
let point: Point = { x: 0, y: 0 };
let pointerInside = false;
let resolved: Resolved | null = null;
let cache: DragCache = new Map();
let reactRoot: Root | undefined;
let frame = 0;
let settle = 0;
let lastRects = "";
let lastComputed = "";
let computedDirty = true;
let lastFrameTime = 0;
let frameTimes: number[] = [];
let lastTelemetry = 0;
/** The site's code components by tag, as last loaded; cards stand in for broken ones. */
let components: ComponentMap = {};
let dropContext: DropContext = {};
let componentsVersion = -1;
/** The state (":hover"…) the Studio is styling, and on which node. */
let shownState: { id: string; state: string } | null = null;
let measureOn = false;
let altDown = false;
/** The spot a "+" picked, waiting for something to be added there. */
let pendingInsert: DropTarget | null = null;
/** Free containers of the open page. */
let freeIds: string[] = [];
/** Top and bottom of each element directly in the page root, in page coordinates. */
let bands: PageBand[] | null = null;
let guides: Guide[] = [];
let spot: { x: number; y: number; label: string } | null = null;
/** Things land exactly where they are dropped, not in the order of the layout. */
let freely = false;
/** The nodes being dragged are above a part of the Studio that takes them. */
let elsewhere = false;
let wasOutside = false;
/** What the person at the Studio may do; the Engine decides, this only stops offering it. */
let mode: "design" | "content" | "view" = "design";
/** What the drag coming from the Studio looks like. */
let preview: Extract<ToCanvas, { type: "dragPreview" }> | null = null;
/** What a container's boxes line up with, measured once per drag. */
let landings = new Map<string, { box: Rect; outer: Rect; targets: Rect[] }>();

// Before any component module is imported: they take React from here.
installRuntime();

const sheets = new StyleSheets();
const overlay = new Overlay();
const ghost = new Ghost();
const post = createBridge(receive);

function rootId(): string {
  return (doc && scopeRootId(doc, pageId)) ?? "";
}

/** One screen pixel in frame pixels: the stage scales the frame, not what is in it. */
function unit(): number {
  const scale = Number.parseFloat(
    document.documentElement.style.getPropertyValue("--cms-stage-scale"),
  );
  return scale > 0 ? 1 / scale : 1;
}

function render(): void {
  if (!doc || !store) return;
  syncLang(doc, pageId);
  reactRoot ??= createRoot(document.body);
  reactRoot.render(
    <PageRenderer
      doc={doc}
      pageId={pageId}
      mode="canvas"
      store={store}
      components={components}
      previewVariants={previewVariants}
      entryId={entryId}
    />,
  );
}

function findFree(): void {
  freeIds = [];
  if (!doc) return;
  for (const node of Object.values(doc.nodes))
    if (node.pageId === pageId && isFree(doc, node.id)) freeIds.push(node.id);
}

function invalidate(): void {
  cache = new Map();
  bands = null;
}

/** Messages that leave every box where it is: a resize plan measured before them still holds. */
const LAYOUT_NEUTRAL: ReadonlySet<ToCanvas["type"]> = new Set([
  "select",
  "hover",
  "externalDrag",
  "dragPreview",
  "placement",
  "mode",
  "measure",
  "insertAt",
  "cancelDrag",
  "dragElsewhere",
  "playMotion",
]);

function receive(message: ToCanvas): void {
  if (!LAYOUT_NEUTRAL.has(message.type)) layoutEpoch++;
  switch (message.type) {
    case "init":
      cancelEdit();
      releaseEdit();
      doc = message.doc;
      pageId = message.pageId;
      previewVariants = [];
      breakpointId = message.breakpointId;
      selection = message.selection;
      pendingInsert = null;
      if (store) store.setDoc(doc);
      else store = createDocStore(doc);
      sheets.reset(doc, pageId);
      findFree();
      invalidate();
      render();
      break;
    case "changes": {
      if (!doc || !store) return;
      // An edit to the element being typed in would fight the caret; finish first.
      if (editing && message.changes.some((c) => c.table === "nodes")) cancelEdit();
      // React is about to draw from the document: give it back the DOM it knows.
      releaseEdit();
      doc = apply(doc, message.changes);
      store.setDoc(doc);
      sheets.update(doc, message.changes);
      // The update took the previews away, and with them what holds the neighbours in place.
      if (drag?.kind === "node" && drag.place)
        for (const layout of drag.place.sources) showFrozen(sheets, layout);
      if (message.changes.some((c) => c.table === "pages")) syncLang(doc, pageId);
      selection = selection.filter((id) => doc!.nodes[id]);
      if (hoverId && !doc.nodes[hoverId]) hoverId = null;
      if (pendingInsert && !doc.nodes[pendingInsert.parentId]) pendingInsert = null;
      if (message.changes.some((c) => c.table === "nodes")) findFree();
      invalidate();
      break;
    }
    case "page":
      if (!doc) return;
      cancelEdit();
      releaseEdit();
      pageId = message.pageId;
      previewVariants = [];
      selection = [];
      pendingInsert = null;
      sheets.reset(doc, pageId);
      findFree();
      invalidate();
      render();
      window.scrollTo(0, 0);
      break;
    case "breakpoint":
      breakpointId = message.breakpointId;
      break;
    case "select":
      selection = message.ids.filter((id) => doc?.nodes[id]);
      if (message.reveal) reveal(selection[0]);
      break;
    case "hover":
      hoverId = message.id;
      break;
    case "stylePreview":
      sheets.setPreview(message.sourceId, message.state, message.declarations);
      break;
    case "stylePreviewClear":
      sheets.clearPreview();
      break;
    case "externalDrag":
      externalDrag(message);
      break;
    case "dragPreview":
      preview = message;
      break;
    case "placement":
      freely = message.free;
      break;
    case "mode":
      mode = message.mode;
      break;
    case "alignIn":
      alignIn(message);
      break;
    case "editText":
      startEdit(message.id);
      break;
    case "textEditDone":
      releaseEdit();
      break;
    case "textEditAction":
      if (!editing) break;
      if (message.action === "commit") commitEdit();
      else if (message.action === "cancel") cancelEdit();
      else if (editing.mode === "multi") {
        // The Studio's button may have taken the focus: the caret is still where it was.
        editing.element.focus();
        insertBreak();
      }
      break;
    case "statePreview":
      sheets.setState(message.id, message.state);
      shownState = message.id && message.state ? { id: message.id, state: message.state } : null;
      break;
    case "themeMode":
      // On the root, where a published page carries it; nothing in the document changes.
      if (message.mode === null) document.documentElement.removeAttribute("data-theme");
      else document.documentElement.setAttribute("data-theme", message.mode);
      break;
    case "components": {
      // Component code changed on disk. Import it and draw again in place: the frame,
      // the document, the selection and the scroll position all stay as they are.
      const { version } = message;
      const started = performance.now();
      componentsVersion = version;
      dropContext = { slots: slotTags(message.components) };
      void loadComponents(message).then((loaded) => {
        // A newer state arrived while this one was loading.
        if (version !== componentsVersion) return;
        components = loaded;
        render();
        invalidate();
        computedDirty = true;
        schedule(true);
        post({ type: "componentsLoaded", version, ms: performance.now() - started });
      });
      break;
    }
    case "measure":
      measureOn = message.on;
      break;
    case "insertAt":
      pendingInsert = message.target && doc?.nodes[message.target.parentId] ? message.target : null;
      break;
    case "freeLayout":
      answerFreeLayout(message.id);
      break;
    case "variantPreview":
      previewVariants = message.ids;
      invalidate();
      render();
      break;
    case "previewEntry":
      entryId = message.entryId ?? undefined;
      invalidate();
      render();
      break;
    case "playMotion": {
      const motion = Object.hasOwn(MOTIONS, message.motion)
        ? MOTIONS[message.motion as MotionKey]
        : undefined;
      const element = elementOf(message.id);
      if (!motion || !element) break;
      const frames = motion.frames.map(({ offset, style }) => ({ offset, ...style }));
      const { duration, easing } = message;
      try {
        element.animate(frames, { duration, easing });
      } catch {
        // An easing this browser does not know: there is nothing to show then.
      }
      break;
    }
    case "dragElsewhere":
      elsewhere = message.on;
      break;
    case "cancelDrag":
      if (drag) cancelDrag();
      break;
  }
  computedDirty = true;
  schedule(true);
}

function reveal(id: string | undefined): void {
  const element = id ? elementOf(id) : null;
  if (!element) return;
  const rect = element.getBoundingClientRect();
  if (rect.bottom >= 0 && rect.top <= window.innerHeight) return;
  // Not scrollIntoView: it also scrolls whatever holds this frame in the Studio, and the
  // page would slide out from under its own frame.
  const middle = rect.top + Math.min(rect.height, window.innerHeight) / 2;
  window.scrollTo({ top: window.scrollY + middle - window.innerHeight / 2, behavior: "instant" });
}

// ---------------------------------------------------------------------------
// Drawing: one rAF-batched pass reads layout and updates the overlay.

/** `settling`: keep drawing for a few frames, for layout that lands late (images, fonts, React). */
function schedule(settling = false): void {
  if (settling) settle = 12;
  if (frame === 0) frame = requestAnimationFrame(draw);
}

function outline(id: string): Outline | null {
  const element = elementOf(id);
  if (!element || !doc) return null;
  return { id, rect: rectOf(element), label: nodeLabel(doc, id) };
}

const toView = (rect: Rect): Rect => ({
  ...rect,
  x: rect.x - window.scrollX,
  y: rect.y - window.scrollY,
});
const toPage = (rect: Rect): Rect => ({
  ...rect,
  x: rect.x + window.scrollX,
  y: rect.y + window.scrollY,
});
const pagePoint = (): Point => ({ x: point.x + window.scrollX, y: point.y + window.scrollY });
const inside = (rect: Rect, at: Point, pad = 0) =>
  at.x >= rect.x - pad &&
  at.x <= rect.x + rect.width + pad &&
  at.y >= rect.y - pad &&
  at.y <= rect.y + rect.height + pad;

/** The boxes of a node's first two children, when it lays them out with flex or grid. */
function gapKids(id: string, style: CSSStyleDeclaration): Rect[] {
  if (!doc || !/flex|grid/.test(style.display) || isFree(doc, id)) return [];
  const out: Rect[] = [];
  for (const kid of children(doc, id)) {
    if (isLeafKind(kid.kind)) continue;
    const element = elementOf(kid.id);
    const rect = element ? rectOf(element) : null;
    if (rect && (rect.width > 0 || rect.height > 0)) out.push(rect);
    if (out.length === 2) break;
  }
  return out;
}

function gapIsBoth(id: string): boolean {
  if (!doc) return true;
  const state = stateOf(id);
  return (
    authoredValue(doc, id, breakpointId, state, "row-gap") === undefined &&
    authoredValue(doc, id, breakpointId, state, "column-gap") === undefined
  );
}

const SPACING_LABELS = {
  padding: "Padding",
  margin: "Margin",
  gap: "Gap",
  radius: "Corner radius",
};

function measureLines(rect: Rect, parent: Rect): MeasureLine[] {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const lines = [
    { x1: parent.x, x2: rect.x, y1: cy, y2: cy },
    { x1: rect.x + rect.width, x2: parent.x + parent.width, y1: cy, y2: cy },
    { x1: cx, x2: cx, y1: parent.y, y2: rect.y },
    { x1: cx, x2: cx, y1: rect.y + rect.height, y2: parent.y + parent.height },
  ];
  return lines
    .map((line) => ({ ...line, length: line.x2 - line.x1 + (line.y2 - line.y1) }))
    .filter((line) => line.length >= 0.5)
    .map(({ length, ...line }) => ({ ...line, label: String(Math.round(length)) }));
}

/** The "+" buttons: between the elements directly in the page, and in empty containers. */
function plusButtons(): Plus[] {
  if (!doc || !pointerInside) return [];
  const root = rootId();
  const out: Plus[] = [];
  const seen = new Set<string>();
  for (const id of [hoverId, selection.length === 1 ? selection[0] : null]) {
    if (!id || seen.has(id) || !doc.nodes[id]) continue;
    seen.add(id);
    if (!acceptsChildren(doc, id, dropContext) || children(doc, id).length > 0) continue;
    const element = elementOf(id);
    if (!element) continue;
    const rect = rectOf(element);
    if (rect.width < 28 || rect.height < 28) continue;
    out.push({
      name: `plus:${id}:0`,
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      line: null,
      title: `Add to ${nodeLabel(doc, id)}`,
    });
  }
  if (!bands) {
    const found: PageBand[] = [];
    children(doc, root).forEach((kid, index) => {
      if (isLeafKind(kid.kind)) return;
      const element = elementOf(kid.id);
      if (!element) return;
      const rect = toPage(rectOf(element));
      if (rect.height > 0)
        found.push({ id: kid.id, index, top: rect.y, bottom: rect.y + rect.height });
    });
    bands = found;
  }
  if (bands.length === 0) return out;
  const y = point.y + window.scrollY;
  const reach = PLUS_REACH * unit();
  const body = elementOf(root);
  const across = body ? rectOf(body) : { x: 0, width: window.innerWidth };
  // The middle of a selected section's edge is where its own handle is.
  const taken = selection.length === 1 && bands.some((band) => band.id === selection[0]);
  const show = (at: number, index: number, above?: PageBand) =>
    out.push({
      name: `plus:${root}:${index}`,
      ...(above ? { edge: { name: `edge:${above.id}`, y: above.bottom - window.scrollY } } : {}),
      x: across.x + across.width / 2 + (taken ? PLUS_ASIDE * unit() : 0),
      y: at - window.scrollY,
      line: { x1: across.x, x2: across.x + across.width },
      title: "Add a section here",
    });
  const first = bands[0]!;
  const last = bands[bands.length - 1]!;
  if (Math.abs(y - first.top) <= reach) show(first.top, first.index);
  else if (Math.abs(y - last.bottom) <= reach) show(last.bottom, last.index + 1, last);
  else
    for (let i = 0; i < bands.length - 1; i++) {
      const above = bands[i]!;
      const below = bands[i + 1]!;
      if (y >= above.bottom - reach && y <= below.top + reach) {
        show((above.bottom + below.top) / 2, below.index, above);
        break;
      }
    }
  return out;
}

function freeWarnings(): Warning[] {
  if (!doc) return [];
  const out: Warning[] = [];
  for (const id of freeIds) {
    const element = elementOf(id);
    if (!element) continue;
    const kids = children(doc, id).flatMap((kid) => {
      const el = isLeafKind(kid.kind) ? null : elementOf(kid.id);
      return el ? [{ id: kid.id, rect: rectOf(el) }] : [];
    });
    const byId = new Map(kids.map((kid) => [kid.id, kid.rect]));
    for (const found of freeIssues(rectOf(element), kids)) {
      const rect = byId.get(found.id)!;
      out.push({
        id: found.id,
        issue: found.issue,
        // The marker is drawn inside this corner (see .warn), clear of the resize handle on it.
        x: Math.min(rect.x + rect.width, window.innerWidth),
        y: rect.y,
        title:
          found.issue === "overflow"
            ? "Sticks out of its container at this width. Click to put it inside."
            : "Overlaps another element at this width. Click to move it clear.",
      });
    }
  }
  return out;
}

function showTarget(next: Resolved | null): void {
  if (next?.parentId !== resolved?.parentId || next?.index !== resolved?.index)
    post({
      type: "dropTarget",
      target: next ? { parentId: next.parentId, index: next.index } : null,
      label: next?.label ?? "",
    });
  resolved = next;
  overlay.setDrop(resolved);
}

function draw(now: number): void {
  frame = 0;
  if (!doc) return;
  const active = drag;
  const dragging = active !== null && active.kind !== "pending";

  if (dragging) {
    if (lastFrameTime > 0) frameTimes.push(now - lastFrameTime);
    lastFrameTime = now;
    if (now - lastTelemetry > 400 && frameTimes.length > 0) {
      const sorted = [...frameTimes].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)]!;
      post({ type: "telemetry", fps: Math.round(1000 / median), frameMs: median });
      frameTimes = [];
      lastTelemetry = now;
    }
  }

  guides = [];
  spot = null;
  if (active?.kind === "node") reportOutside(active);
  if (active?.kind === "node" && elsewhere) {
    // On its way to the Studio: the page shows it where it was.
    if (active.place && active.inFree) restHome(active.place);
    active.inFree = false;
    showTarget(null);
    ghost.stop();
    overlay.setGhost(null);
    overlay.setDim([]);
  } else if (active?.kind === "node" && active.place && placeFrame(active, active.place)) {
    // Drawn by placeFrame.
  } else if (active?.kind === "node") {
    if (!active.place) autoScroll();
    if (ghost.exact) ghost.stop();
    if (!active.place && freeFrame(active)) {
      showTarget(null);
      overlay.setGhost(null);
      overlay.setDim([]);
      ghost.stop();
    } else {
      const dragged = active.duplicate ? [] : active.ids;
      const next = resolveDrop(doc, rootId(), point, dragged, cache, dropContext, active.band);
      // A move back to where the node already is would do nothing: show no target.
      const noop =
        next !== null &&
        !active.duplicate &&
        active.ids.length === 1 &&
        !next.free &&
        isSamePlace(doc, active.primary, next.parentId, next.index);
      showTarget(noop ? null : next);
      const source = elementOf(active.primary);
      if (source && !ghost.active)
        ghost.start(source, rectOf(source), active.grab, active.ids.length);
      ghost.move(point);
      const label = `${active.duplicate ? "Copy of " : ""}${nodeLabel(doc, active.primary)}`;
      overlay.setGhost({ ...point, label });
      overlay.setDim(
        active.ids.flatMap((id) => {
          const element = elementOf(id);
          return element ? [rectOf(element)] : [];
        }),
      );
    }
  } else if (active?.kind === "external") {
    autoScroll();
    if (!externalFrame(active)) {
      showTarget(resolveDrop(doc, rootId(), point, [], cache, dropContext, active.band));
      if (active.size)
        ghost.moveTo({ x: point.x - active.size.width / 2, y: point.y - active.size.height / 2 });
    }
    overlay.setGhost(active.size ? null : { ...point, label: active.label });
    overlay.setDim([]);
  } else {
    overlay.setDrop(null);
    overlay.setGhost(null);
    overlay.setDim([]);
  }
  overlay.setGuides(guides, spot);

  let outlines: Outline[];
  if (active?.kind === "marquee") {
    autoScroll();
    marqueeFrame(active);
    outlines = selection.slice(0, MAX_OUTLINES).flatMap((id) => {
      const rect = active.rects.get(id);
      return rect ? [{ id, rect: toView(rect), label: "" }] : [];
    });
  } else {
    overlay.setMarquee(null);
    outlines = selection
      .slice(0, MAX_OUTLINES)
      .map(outline)
      .filter((o): o is Outline => o !== null);
  }
  const single = outlines.length === 1 && selection.length === 1 ? outlines[0] : undefined;
  const element = single ? elementOf(single.id) : null;
  const moving = active?.kind === "node" || active?.kind === "external";
  const shaping = active?.kind === "resize" || active?.kind === "spacing";
  const idle = !dragging && !editing;
  const adjustable =
    mode === "design" && single && element && single.id !== rootId() && !editing ? single : null;

  let size: string | undefined;
  if (active?.kind === "resize" && single) {
    size = `${Math.round(single.rect.width)} × ${Math.round(single.rect.height)}`;
    const written = ["width", "height", "min-height"].flatMap(
      (property) => active.declarations[property] ?? [],
    );
    if (written.some((value) => !value.endsWith("px"))) size += ` · ${written.join(" × ")}`;
  }
  let handles: readonly string[] = [];
  if (adjustable && element && (idle || active?.kind === "resize")) {
    const able =
      active?.kind === "resize" ? active.handles : handlesOf(resizePlan(adjustable.id, element));
    const roomy = adjustable.rect.width >= 28 && adjustable.rect.height >= 28;
    handles = roomy ? able : fewHandles(able);
  }
  // A free move shows the element itself moving: its outline goes with it.
  const freeMoving = active?.kind === "node" && active.inFree;
  overlay.setSelection(moving && !freeMoving ? [] : outlines, handles, size);

  const chain: Rect[] = [];
  if (single && !moving && !editing) {
    let up = doc.nodes[single.id]?.parentId ?? null;
    while (up && up !== rootId()) {
      const above = elementOf(up);
      if (above) chain.push(rectOf(above));
      up = doc.nodes[up]?.parentId ?? null;
    }
  }
  overlay.setChain(chain);

  let spacing: SpacingHandle[] = [];
  let band: Parameters<Overlay["setBand"]>[0] = null;
  if (adjustable && element && (idle || active?.kind === "spacing")) {
    const near = pointerInside && inside(adjustable.rect, point, 32 * unit());
    if (active?.kind === "spacing") {
      const style = getComputedStyle(element);
      band = {
        kind: spacingSpec(active.name, false, false)?.kind ?? "padding",
        rect: spacingArea(style, adjustable.rect, gapKids(adjustable.id, style), active.name),
        label: Object.entries(active.declarations)
          .map(([property, value]) => `${property} ${value}`)
          .join(" · "),
      };
    } else if (near) {
      const style = getComputedStyle(element);
      spacing = spacingHandles(
        style,
        adjustable.rect,
        gapKids(adjustable.id, style),
        gapIsBoth(adjustable.id),
        SPACING_LABELS,
        PICTURES.has(element.localName),
      );
    }
  }
  overlay.setBand(band);
  overlay.setSpacing(spacing);

  let lines: MeasureLine[] = [];
  if (single && idle && (measureOn || altDown)) {
    const parentId = doc.nodes[single.id]?.parentId;
    const parent = parentId ? elementOf(parentId) : null;
    if (parent) lines = measureLines(single.rect, rectOf(parent));
  }
  overlay.setMeasure(lines);

  overlay.setPlus(idle && mode === "design" ? plusButtons() : []);
  overlay.setWarnings(mode !== "design" || (dragging && !freeMoving) ? [] : freeWarnings());
  const waiting =
    pendingInsert && idle
      ? visualAt(doc, pendingInsert.parentId, pendingInsert.index, cache)
      : null;
  overlay.setPending(waiting ? { ...waiting, label: `Add to ${waiting.label}` } : null);

  const hovered = hoverId && !dragging && !editing && !selection.includes(hoverId) ? hoverId : null;
  overlay.setHover(hovered ? outline(hovered) : null);

  const rects = JSON.stringify(outlines.map((o) => [o.id, o.rect]));
  if (rects !== lastRects && !shaping) {
    lastRects = rects;
    post({
      type: "rects",
      selection: outlines.map((o) => ({ id: o.id, rect: o.rect })),
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY },
    });
  }
  if (computedDirty && !dragging) {
    computedDirty = false;
    reportComputed();
  }

  if (dragging) schedule();
  else if (settle > 0) {
    settle--;
    schedule();
  }
}

function reportComputed(): void {
  const id = selection[0];
  const element = id ? elementOf(id) : null;
  if (!id || !element) return;
  const style = getComputedStyle(element);
  const styles: Record<string, string> = {};
  for (const property of COMPUTED_PROPERTIES) styles[property] = style.getPropertyValue(property);
  const text = id + JSON.stringify(styles);
  if (text === lastComputed) return;
  lastComputed = text;
  post({ type: "computed", id, styles });
}

/** Scroll while the pointer is near the top or bottom edge, faster the nearer it is. */
function autoScroll(): void {
  const fromTop = Math.max(0, point.y);
  const fromBottom = Math.max(0, window.innerHeight - point.y);
  let speed = 0;
  if (fromTop < SCROLL_ZONE) speed = -SCROLL_MAX * (1 - fromTop / SCROLL_ZONE);
  else if (fromBottom < SCROLL_ZONE) speed = SCROLL_MAX * (1 - fromBottom / SCROLL_ZONE);
  if (speed !== 0) window.scrollBy(0, Math.sign(speed) * Math.max(2, Math.abs(Math.round(speed))));
}

new ResizeObserver(() => {
  bands = null;
  layoutEpoch++;
  schedule(true);
}).observe(document.documentElement);
new MutationObserver(() => {
  computedDirty = true;
  bands = null;
  layoutEpoch++;
  schedule(true);
}).observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true,
});
window.addEventListener("scroll", () => schedule(), { passive: true, capture: true });
window.addEventListener("resize", () => {
  computedDirty = true;
  bands = null;
  schedule(true);
});
// Images and fonts change layout when they arrive.
document.addEventListener(
  "load",
  () => {
    bands = null;
    schedule(true);
  },
  true,
);
document.fonts?.addEventListener?.("loadingdone", () => schedule(true));

// ---------------------------------------------------------------------------
// Selection

function select(ids: string[]): void {
  selection = ids;
  computedDirty = true;
  post({ type: "select", ids });
  schedule();
}

function setHover(id: string | null): void {
  if (id === hoverId) return;
  hoverId = id;
  post({ type: "hover", id });
  schedule();
}

/** The state the Studio is styling on this node, or "" for its normal look. */
function stateOf(id: string): string {
  return shownState?.id === id ? shownState.state : "";
}

/** Everything beside the primary selection, or directly in the page: what Ctrl+A picks. */
function selectAll(): void {
  if (!doc) return;
  const first = selection[0] ? doc.nodes[selection[0]] : undefined;
  const parentId = first?.parentId ?? rootId();
  const ids = children(doc, parentId)
    .filter((node) => !isLeafKind(node.kind))
    .map((node) => node.id);
  if (ids.length > 0) select(ids);
}

// ---------------------------------------------------------------------------
// Dragging

function beginDrag(next: Drag): void {
  drag = next;
  cache = new Map();
  landings = new Map();
  resolved = null;
  lastFrameTime = 0;
  frameTimes = [];
  post({ type: "drag", active: true });
  schedule();
}

/** The frame ends where the page does; the Studio around it may take what is dragged there. */
function reportOutside(active: Extract<Drag, { kind: "node" }>): void {
  const outside =
    point.x < 0 || point.y < 0 || point.x > window.innerWidth || point.y > window.innerHeight;
  if (!outside && !wasOutside) return;
  wasOutside = outside;
  if (!outside) elsewhere = false;
  post({ type: "dragOutside", ids: active.ids, at: outside ? { ...point } : null });
}

function endDrag(): void {
  const was = drag;
  elsewhere = false;
  wasOutside = false;
  drag = null;
  resolved = null;
  cache = new Map();
  preview = null;
  ghost.stop();
  if (was && was.kind !== "pending") post({ type: "drag", active: false });
  if (was?.kind === "node" || was?.kind === "external")
    post({ type: "dropTarget", target: null, label: "" });
  schedule(true);
}

function currentTarget(dragged: readonly string[], rootOnly = false): Resolved | null {
  if (!doc) return null;
  return resolveDrop(doc, rootId(), point, dragged, new Map(), dropContext, rootOnly);
}

function externalDrag(message: Extract<ToCanvas, { type: "externalDrag" }>): void {
  if (message.phase === "cancel") {
    if (drag?.kind === "external") endDrag();
    return;
  }
  point = { x: message.x, y: message.y };
  if (message.phase === "move") {
    if (drag?.kind !== "external") {
      const band = message.band === true;
      // Only what lands where it is let go is shown at its real size; in the layout the
      // line between two neighbours says it better.
      const size = freely && !band && preview ? ghost.startPreview(preview) : null;
      beginDrag({ kind: "external", label: message.label, band, size });
    }
    return;
  }
  post({ type: "externalDrop", ...finishExternalDrag(message.band === true) });
}

/** End a drag of something new and say where it landed: the place, or null for nowhere. */
function finishExternalDrag(band = false): {
  target: DropTarget | null;
  placement?: Record<string, string>;
  freeze?: FreeLayout[];
  sizes?: FreeSizes;
  wrap?: Record<string, string>;
} {
  const active = drag?.kind === "external" ? drag : null;
  const landing = active && !band ? externalLanding(active) : null;
  const shown = preview;
  if (landing && active && doc) {
    endDrag();
    const frozen = drawnFree(doc, landing.containerId)
      ? null
      : freeze(doc, sheets, landing.containerId);
    // The page is not changed yet; it looks the same either way.
    sheets.clearDirect();
    const sizes = sizesOf(doc, landing.containerId, [], landing.rect);
    return {
      ...(sizes ? { sizes } : {}),
      target: { parentId: landing.containerId, index: children(doc, landing.containerId).length },
      placement: externalPlacement(active, landing, shown),
      ...(frozen ? { freeze: [frozen] } : {}),
    };
  }
  const hit = currentTarget([], band);
  endDrag();
  if (!hit) return { target: null };
  const target = { parentId: hit.parentId, index: hit.index };
  if (freely && !band && active?.size && hit.parentId === rootId())
    return { target, ...wrapAt(boxAround(active.size), shown) };
  const container = hit.free ? elementOf(hit.parentId) : null;
  if (!container) return { target };
  return {
    target,
    // What is new has no size yet: it goes where the pointer is, measured from the left.
    placement: freePlacement(contentRect(container), { ...point, width: 0, height: 0 }, "start"),
  };
}

// Files from the desktop. A native drag sends no pointer events, so its own events drive
// the same "something new is being dragged in" state a drag from the Add panel uses.

/** Shown beside the pointer; the Studio names its own drags, the desktop does not. */
const FILE_DRAG_LABEL = "Image";

function onFileDragOver(event: DragEvent): void {
  if (!carriesFiles(event.dataTransfer?.types) || editing) return;
  // Without this the browser refuses the drop.
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = mode === "design" ? "copy" : "none";
  if (mode !== "design") return;
  if (!doc || (drag && drag.kind !== "external")) return;
  point = { x: event.clientX, y: event.clientY };
  pointerInside = true;
  if (!drag) beginDrag({ kind: "external", label: FILE_DRAG_LABEL, band: false, size: null });
  schedule();
}

function onFileDragLeave(event: DragEvent): void {
  // Leaving the document, not passing from one element to the next.
  if (event.relatedTarget !== null || !carriesFiles(event.dataTransfer?.types)) return;
  if (drag?.kind === "external") endDrag();
}

function onFileDrop(event: DragEvent): void {
  // Always: a file let through would replace the page with itself.
  event.preventDefault();
  const dropped = [...(event.dataTransfer?.files ?? [])];
  if (dropped.length === 0 || !doc || mode !== "design") {
    if (drag?.kind === "external") endDrag();
    return;
  }
  point = { x: event.clientX, y: event.clientY };
  const place = drag?.kind === "external" ? finishExternalDrag() : { target: null };
  const { taken, skipped } = pickImageFiles(dropped);
  void Promise.all(
    taken.map(async (file) => ({ name: file.name.slice(0, 300), bytes: await file.arrayBuffer() })),
  ).then(
    (files) =>
      post(
        { type: "fileDrop", ...place, files, skipped },
        files.map((file) => file.bytes),
      ),
    // A file that could not be read (deleted mid-drag) is one more that was left out.
    () => post({ type: "fileDrop", ...place, files: [], skipped: dropped.length }),
  );
}

/** Begin moving nodes: the whole selection when the press was on part of it. */
function beginNodeDrag(pending: Extract<Drag, { kind: "pending" }>, duplicate: boolean): void {
  if (!doc) return;
  const held = selection.includes(pending.id) ? selection : [pending.id];
  const all = freely
    ? [...new Set(held.map((id) => movable(doc!, rootId(), id, dropContext)))]
    : held;
  const ids = topNodes(doc, all).map((node) => node.id);
  const pressed = elementOf(pending.id);
  if (ids.length === 0 || !pressed) {
    drag = null;
    return;
  }
  // The press may have been on something inside a selected node: that node leads.
  const primary = ids.includes(pending.id)
    ? pending.id
    : (ids.find((id) => elementOf(id)?.contains(pressed)) ?? ids[0]!);
  const origin = rectOf(elementOf(primary) ?? pressed);
  const boxes: Record<string, Rect> = {};
  for (const id of ids) {
    const element = elementOf(id);
    if (!element) continue;
    const rect = rectOf(element);
    boxes[id] = { ...rect, x: rect.x - origin.x, y: rect.y - origin.y };
  }
  const band = freely && ids.some(isPageBand);
  const place = freely && !band ? beginPlace(ids, primary, pending.start) : null;
  beginDrag({
    kind: "node",
    ids,
    primary,
    place,
    band,
    loose: false,
    duplicate,
    pointerId: pending.pointerId,
    grab: { x: pending.start.x - origin.x, y: pending.start.y - origin.y },
    boxes,
    free: place ? null : beginFreeMove(ids, primary, pending.start),
    inFree: false,
  });
}

/** Set when every dragged node sits in the same free container: they can move inside it. */
function beginFreeMove(ids: readonly string[], primary: string, start: Point): FreeMove | null {
  if (!doc) return null;
  const containerId = doc.nodes[primary]?.parentId;
  if (!containerId || !isFree(doc, containerId)) return null;
  if (ids.some((id) => doc?.nodes[id]?.parentId !== containerId)) return null;
  const container = elementOf(containerId);
  if (!container) return null;
  const box = toPage(contentRect(container));
  const items: FreeMove["items"] = [];
  for (const id of [primary, ...ids.filter((other) => other !== primary)]) {
    const element = elementOf(id);
    if (!element) continue;
    const rect = toPage(rectOf(element));
    items.push({ id, rect, stretch: getComputedStyle(element).justifySelf === "stretch" });
  }
  const targets = [box];
  for (const kid of children(doc, containerId)) {
    if (ids.includes(kid.id) || isLeafKind(kid.kind)) continue;
    const element = elementOf(kid.id);
    if (element) targets.push(toPage(rectOf(element)));
  }
  return {
    containerId,
    container: box,
    start: { x: start.x + window.scrollX, y: start.y + window.scrollY },
    items,
    targets,
    placements: {},
    moved: false,
  };
}

/**
 * One frame of a move inside a free container: true while the pointer is over the
 * container, where the elements themselves follow it; false once it has left, where
 * the drag becomes an ordinary one to somewhere else.
 */
function freeFrame(active: Extract<Drag, { kind: "node" }>): boolean {
  const free = active.free;
  const container = free ? elementOf(free.containerId) : null;
  const lead = free?.items[0];
  if (!free || !container || !lead || !inside(rectOf(container), point)) {
    if (active.inFree) sheets.clearDirect();
    active.inFree = false;
    return false;
  }
  active.inFree = true;
  const at = pagePoint();
  let dx = at.x - free.start.x;
  let dy = at.y - free.start.y;
  const snap = snapRect(
    { ...lead.rect, x: lead.rect.x + dx, y: lead.rect.y + dy },
    free.targets,
    SNAP * unit(),
  );
  dx += snap.dx;
  dy += snap.dy;
  free.moved = dx !== 0 || dy !== 0;
  for (const item of free.items) {
    const declarations = freePlacement(
      free.container,
      { ...item.rect, x: item.rect.x + dx, y: item.rect.y + dy },
      item.stretch ? "stretch" : "auto",
    );
    free.placements[item.id] = declarations;
    sheets.setDirect(item.id, declarations);
  }
  guides = snap.guides.map((guide) => ({
    x1: guide.x1 - window.scrollX,
    x2: guide.x2 - window.scrollX,
    y1: guide.y1 - window.scrollY,
    y2: guide.y2 - window.scrollY,
  }));
  return true;
}

/** Where the dragged nodes go in a free container they were dropped into from outside. */
function dropPlacements(
  active: Extract<Drag, { kind: "node" }>,
  containerId: string,
): Record<string, Record<string, string>> | undefined {
  const container = elementOf(containerId);
  if (!container) return undefined;
  const box = contentRect(container);
  const out: Record<string, Record<string, string>> = {};
  for (const id of active.ids) {
    const rect = active.boxes[id];
    if (!rect) continue;
    out[id] = freePlacement(box, {
      ...rect,
      x: point.x - active.grab.x + rect.x,
      y: point.y - active.grab.y + rect.y,
    });
  }
  return out;
}

function marqueeFrame(active: Extract<Drag, { kind: "marquee" }>): void {
  const at = pagePoint();
  const rect: Rect = {
    x: Math.min(at.x, active.origin.x),
    y: Math.min(at.y, active.origin.y),
    width: Math.abs(at.x - active.origin.x),
    height: Math.abs(at.y - active.origin.y),
  };
  overlay.setMarquee(toView(rect));
  const hits = marqueeHits(active.nodes, rect);
  const next = [...active.base, ...hits.filter((id) => !active.base.includes(id))];
  if (next.length === selection.length && next.every((id, i) => id === selection[i])) return;
  // The page shows the selection at once. The Studio redraws its panels for every
  // selection it is told of, which on a large page costs frames: it hears when the
  // pointer rests, and at the end.
  selection = next;
  computedDirty = true;
  schedule();
  clearTimeout(marqueeReport);
  marqueeReport = window.setTimeout(() => post({ type: "select", ids: selection }), MARQUEE_REST);
}

/** How long the pointer rests (ms) before the Studio hears of a marquee's selection. */
const MARQUEE_REST = 120;
let marqueeReport = 0;

function beginMarquee(pending: Extract<Drag, { kind: "pending" }>): void {
  if (!doc) return;
  const root = rootId();
  const nodes: MarqueeNode[] = [];
  const rects = new Map<string, Rect>();
  // One pass over the page: it does not change while the marquee is out.
  for (const element of document.body.querySelectorAll<HTMLElement>("[data-n]")) {
    const id = element.dataset.n ?? "";
    const node = doc.nodes[id];
    if (!node || node.pageId !== pageId || id === root || isLeafKind(node.kind)) continue;
    const rect = toPage(rectOf(element));
    nodes.push({ id, parentId: node.parentId === root ? null : node.parentId, rect });
    rects.set(id, rect);
  }
  beginDrag({
    kind: "marquee",
    origin: { x: pending.start.x + window.scrollX, y: pending.start.y + window.scrollY },
    base: pending.toggle ? selection.filter((id) => id !== root) : [],
    nodes,
    rects,
    pointerId: pending.pointerId,
  });
}

function unitContext(element: Element, percentBase: number): UnitContext {
  return {
    rootFontSize: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
    fontSize: Number.parseFloat(getComputedStyle(element).fontSize) || 16,
    percentBase,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  };
}

/** A length that positions a box from one side, moved along with its size. */
interface OffsetMove {
  property: string;
  startPx: number;
  unit: string;
  context: UnitContext;
}

type ResizePlan = { x: AxisPlan<OffsetMove>; y: AxisPlan<OffsetMove> };

/** How far the size is changed to see which edges move. Never painted. */
const PROBE = 8;
/** Bumped by whatever can change the layout: a plan measured before it is measured again. */
let layoutEpoch = 0;
let planned: { key: string; plan: ResizePlan } | null = null;

/**
 * Which edges of an element can be dragged, and how (see resize.ts). Measured on the
 * element itself, and kept until the layout or the element's box changes.
 */
function resizePlan(id: string, element: HTMLElement): ResizePlan {
  const model = doc;
  const before = element.getBoundingClientRect();
  const around = element.parentElement?.getBoundingClientRect();
  const key = [
    id,
    layoutEpoch,
    breakpointId,
    before.x + window.scrollX,
    before.y + window.scrollY,
    before.width,
    before.height,
    around?.width,
    around?.height,
  ].join(" ");
  if (planned?.key === key) return planned.plan;

  const style = getComputedStyle(element);
  const position = style.position;
  const computed = {
    width: Number.parseFloat(style.width),
    height: Number.parseFloat(style.height),
  };
  const offsetPx = (property: string) => Number.parseFloat(style.getPropertyValue(property));
  const pinned = position === "absolute" || position === "fixed";
  const parent = element.parentElement;
  const freeChild = !pinned && !!model && !!parent && isFree(model, model.nodes[id]?.parentId);
  // What a percentage of each offset is measured against.
  const block =
    position === "absolute" && element.offsetParent
      ? { width: element.offsetParent.clientWidth, height: element.offsetParent.clientHeight }
      : { width: window.innerWidth, height: window.innerHeight };
  const freeWidth = freeChild && parent ? contentRect(parent).width : 0;
  const state = stateOf(id);
  const move = (property: string, base: number): OffsetMove | undefined => {
    const startPx = offsetPx(property);
    if (!model || !Number.isFinite(startPx)) return undefined;
    return {
      property,
      startPx,
      unit: dragUnit(authoredValue(model, id, breakpointId, state, property)),
      context: unitContext(element, base),
    };
  };

  const measure = (property: "width" | "height"): Anchor | null => {
    const span = (rect: DOMRect) =>
      property === "width"
        ? { start: rect.left, end: rect.right }
        : { start: rect.top, end: rect.bottom };
    const size = Number.isFinite(computed[property]) ? computed[property] : before[property];
    // Smaller first: a box that already fills its parent cannot show where it would grow.
    for (const delta of [-PROBE, PROBE]) {
      if (size + delta < 1) continue;
      const probed = { [`min-${property}`]: "0px", [property]: `${size + delta}px` };
      const after = sheets.probe(id, probed, () => element.getBoundingClientRect());
      const anchor = anchorOf(span(before), span(after));
      if (anchor) return anchor;
    }
    return null;
  };

  const plan: ResizePlan = {
    // A section runs across the page: only its height is a choice.
    x: isPageBand(id)
      ? { start: null, end: null }
      : planAxis(
          measure("width"),
          pinned
            ? { start: move("left", block.width), end: move("right", block.width) }
            : freeChild
              ? { start: move("margin-left", freeWidth), end: move("margin-right", freeWidth) }
              : {},
        ),
    y: planAxis(
      measure("height"),
      pinned
        ? { start: move("top", block.height), end: move("bottom", block.height) }
        : // A margin's percentage is of the container's width, on every side.
          freeChild
          ? { start: move("margin-top", freeWidth) }
          : {},
    ),
  };
  planned = { key, plan };
  return plan;
}

/** What a container needs besides a height to get as tall as it is dragged. */
interface Growth {
  /** As tall as what is in it makes it. */
  natural: number;
  /** The room above and below that can be given up to get shorter than that. */
  top: number;
  bottom: number;
  fixed: boolean;
}

interface Limits {
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
}

/**
 * A container is given a least height, not a height: on another screen, or with one more
 * thing in it, it grows instead of letting its content run out of it. Dragged shorter than
 * its content it gives up the space inside it, below first.
 */
function growthOf(id: string, element: HTMLElement): Growth | null {
  if (!doc || isTextEditable(doc, id)) return null;
  const style = getComputedStyle(element);
  if (style.position === "absolute" || style.position === "fixed") return null;
  if (style.overflowY === "auto" || style.overflowY === "scroll") return null;
  if (doc.nodes[id]?.kind !== "element" || !acceptsChildren(doc, id, dropContext)) return null;
  const natural = sheets.probe(
    id,
    { height: "auto", "min-height": "0px" },
    () => element.getBoundingClientRect().height,
  );
  return {
    natural,
    // What is placed by position is measured from the top: it would move along.
    top: isFree(doc, id) ? 0 : Number.parseFloat(style.paddingTop) || 0,
    bottom: Number.parseFloat(style.paddingBottom) || 0,
    fixed: authoredValue(doc, id, breakpointId, stateOf(id), "height") !== undefined,
  };
}

function limitsOf(style: CSSStyleDeclaration, around: Rect): Limits {
  const read = (value: string, base: number, none: number) => {
    const length = Number.parseFloat(value);
    if (!Number.isFinite(length)) return none;
    return value.endsWith("%") ? (length / 100) * base : length;
  };
  return {
    minWidth: read(style.minWidth, around.width, 0),
    maxWidth: read(style.maxWidth, around.width, Number.POSITIVE_INFINITY),
    minHeight: read(style.minHeight, around.height, 0),
    maxHeight: read(style.maxHeight, around.height, Number.POSITIVE_INFINITY),
  };
}

function beginResize(id: string, handle: ResizeHandle, event: PointerEvent): void {
  const element = elementOf(id);
  const model = doc;
  if (!element || !model) return;
  const plan = resizePlan(id, element);
  const handles = handlesOf(plan);
  if (!handles.includes(handle)) return;
  const rect = rectOf(element);
  const style = getComputedStyle(element);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const contentBox = style.boxSizing !== "border-box";
  const inset = contentBox
    ? {
        width:
          px(style.paddingLeft) +
          px(style.paddingRight) +
          px(style.borderLeftWidth) +
          px(style.borderRightWidth),
        height:
          px(style.paddingTop) +
          px(style.paddingBottom) +
          px(style.borderTopWidth) +
          px(style.borderBottomWidth),
      }
    : { width: 0, height: 0 };
  const parent = element.parentElement;
  const around = parent ? contentRect(parent) : rect;
  const state = stateOf(id);
  const authored = (property: string) => authoredValue(model, id, breakpointId, state, property);
  overlay.host.setPointerCapture(event.pointerId);
  beginDrag({
    kind: "resize",
    id,
    handle,
    start: point,
    size: { width: rect.width, height: rect.height },
    inset,
    unit: { width: dragUnit(authored("width")), height: dragUnit(authored("height")) },
    context: {
      width: unitContext(element, around.width),
      height: unitContext(element, around.height),
    },
    plan,
    grows: edgesOf(handle, plan).y ? growthOf(id, element) : null,
    limits: limitsOf(style, around),
    handles,
    pointerId: event.pointerId,
    declarations: {},
  });
}

function resizeMove(active: Extract<Drag, { kind: "resize" }>, keepAspect: boolean): void {
  const edges = edgesOf(active.handle, active.plan);
  const box = resizeBox(
    active.handle,
    active.size,
    point.x - active.start.x,
    point.y - active.start.y,
    keepAspect,
    { x: edges.x?.factor ?? 1, y: edges.y?.factor ?? 1 },
  );
  const { grows, limits } = active;
  if (grows && box.height !== null)
    box.height = Math.max(grows.natural - grows.top - grows.bottom, box.height);
  const declarations: Record<string, string> = {};
  // The edge under the handle is held by an offset: that moves by what the size changes,
  // so it is the opposite edge that stays where it is.
  const shift = (offset: OffsetMove | undefined, from: number, to: number | null) => {
    if (offset && to !== null)
      declarations[offset.property] = fromPx(
        offset.startPx + (from - to),
        offset.unit,
        offset.context,
      );
  };
  shift(edges.x?.offset, active.size.width, box.width);
  shift(edges.y?.offset, active.size.height, box.height);
  if (box.width !== null) {
    const width = Math.max(0, box.width - active.inset.width);
    declarations.width = fromPx(width, active.unit.width, active.context.width);
    if (width < limits.minWidth) declarations["min-width"] = "0px";
    if (width > limits.maxWidth + 0.5) declarations["max-width"] = "100%";
  }
  if (box.height !== null && grows) {
    const height = box.height;
    const cut = Math.max(0, grows.natural - height);
    const below = Math.min(cut, grows.bottom);
    if (cut > 0.5) {
      declarations["padding-bottom"] = `${Math.round(grows.bottom - below)}px`;
      if (cut - below > 0.5)
        declarations["padding-top"] = `${Math.round(grows.top - (cut - below))}px`;
    }
    const inset = active.inset.height === 0 ? 0 : active.inset.height - cut;
    declarations["min-height"] = fromPx(
      Math.max(0, height - inset),
      active.unit.height,
      active.context.height,
    );
    if (grows.fixed) declarations.height = "auto";
    if (height > limits.maxHeight + 0.5) declarations["max-height"] = "none";
  } else if (box.height !== null) {
    const height = Math.max(0, box.height - active.inset.height);
    if (height < limits.minHeight) declarations["min-height"] = "0px";
    if (height > limits.maxHeight + 0.5) declarations["max-height"] = "none";
    declarations.height = fromPx(height, active.unit.height, active.context.height);
  }
  active.declarations = declarations;
  sheets.clearDirect();
  sheets.setDirect(active.id, declarations);
  schedule();
}

const SHORTHAND: Record<string, string> = {
  padding: "padding",
  margin: "margin",
  gap: "gap",
  radius: "border-radius",
};

function beginSpacing(id: string, name: string, event: PointerEvent): void {
  const element = elementOf(id);
  const spec = spacingSpec(name, false, false);
  if (!element || !doc || !spec) return;
  const style = getComputedStyle(element);
  const rect = rectOf(element);
  const state = stateOf(id);
  // The unit of this side's own value, else of a shorthand that gives every side one value.
  const shorthand = authoredValue(doc, id, breakpointId, state, SHORTHAND[spec.kind] ?? "");
  const authored =
    authoredValue(doc, id, breakpointId, state, spec.reads) ??
    (parseLength(shorthand) ? shorthand : undefined);
  const parent = element.parentElement;
  const base =
    spec.kind === "radius" || spec.kind === "gap"
      ? rect.width
      : parent
        ? contentRect(parent).width
        : rect.width;
  const read = parseLength(style.getPropertyValue(spec.reads).split(" ")[0]);
  const startPx = read === null ? 0 : read.unit === "%" ? (read.value / 100) * base : read.value;
  overlay.host.setPointerCapture(event.pointerId);
  const next: Extract<Drag, { kind: "spacing" }> = {
    kind: "spacing",
    id,
    name,
    start: point,
    startPx,
    max: spec.kind === "radius" ? Math.min(rect.width, rect.height) / 2 : Number.POSITIVE_INFINITY,
    unit: dragUnit(authored),
    context: unitContext(element, base),
    pointerId: event.pointerId,
    declarations: {},
  };
  beginDrag(next);
}

function spacingMove(active: Extract<Drag, { kind: "spacing" }>, event: PointerEvent): void {
  const spec = spacingSpec(active.name, event.shiftKey, event.altKey);
  if (!spec) return;
  const moved = spec.delta(point.x - active.start.x, point.y - active.start.y);
  const value = Math.min(
    active.max,
    spec.negative ? active.startPx + moved : Math.max(0, active.startPx + moved),
  );
  const text = fromPx(value, active.unit, active.context);
  const declarations: Record<string, string> = {};
  for (const property of spec.properties) declarations[property] = text;
  active.declarations = declarations;
  // The modifier keys change which sides follow: start from nothing each time.
  sheets.clearDirect();
  sheets.setDirect(active.id, declarations);
  schedule();
}

/** A container is being switched to free position: say what keeps everything where it is. */
function answerFreeLayout(id: string): void {
  if (!doc) return;
  const layout = freeze(doc, sheets, id);
  sheets.clearDirect();
  const sizes = sizesOf(doc, id, []);
  if (layout) post({ type: "freeLayout", ...layout, ...(sizes ? { sizes } : {}) });
}

// ---------------------------------------------------------------------------
// Placing things exactly where they are dropped

const BAND_TAGS = new Set(["section", "header", "footer", "main", "nav", "article", "aside"]);

/** A section of the page: dragging it changes the order of the sections, not its place in one. */
function isPageBand(id: string): boolean {
  const node = doc?.nodes[id];
  if (!doc || !node || node.parentId !== rootId()) return false;
  if (BAND_TAGS.has((node.tag ?? "div").toLowerCase())) return true;
  const element = elementOf(id);
  return (
    element !== null &&
    acceptsChildren(doc, id, dropContext) &&
    rectOf(element).width >= document.documentElement.clientWidth * 0.9
  );
}

function beginPlace(ids: readonly string[], primary: string, start: Point): PlaceMove | null {
  if (!doc) return null;
  const items: PlaceMove["items"] = [];
  for (const id of [primary, ...ids.filter((other) => other !== primary)]) {
    const natural = naturalBox(doc, sheets, id);
    const element = elementOf(id);
    if (!natural || !element) continue;
    items.push({
      ...natural,
      id,
      rect: toPage(natural.rect),
      stretched: getComputedStyle(element).justifySelf === "stretch",
    });
  }
  if (items.length === 0) return null;
  const parents = new Set(ids.map((id) => doc!.nodes[id]?.parentId ?? rootId()));
  parents.delete(rootId());
  const sources: FreeLayout[] = [];
  let home: string | null = null;
  for (const id of parents) {
    const already = drawnFree(doc, id);
    const layout = !already && canFreeze(doc, id) ? freeze(doc, sheets, id) : null;
    if (layout) sources.push(layout);
    if (parents.size === 1 && (already || layout)) home = id;
  }
  const from = { x: start.x + window.scrollX, y: start.y + window.scrollY };
  const { rect, shrunk } = items[0]!;
  // Taken hold of in the empty space beside its words: they come to the pointer. Moved from
  // where they are, they could end up off the page.
  if (shrunk && (from.x < rect.x || from.x > rect.x + rect.width)) from.x = rect.x + rect.width / 2;
  return {
    start: from,
    items,
    sources,
    home,
  };
}

/** Where `rect` (page coordinates) lands at the pointer. `y`: only its height is a choice. */
function landingOf(
  rect: Rect,
  dragged: readonly string[],
  options: { fill?: boolean; loose?: boolean } = {},
): Landing | null {
  if (!doc || !freely) return null;
  const probe = options.fill ? { ...rect, x: point.x + window.scrollX, width: 1 } : rect;
  const containerId = containerAt(doc, rootId(), point, toView(probe), dragged, dropContext);
  const element = containerId ? elementOf(containerId) : null;
  if (!containerId || !element) return null;
  let known = landings.get(containerId);
  if (!known) {
    known = {
      box: toPage(placeRect(element)),
      outer: toPage(rectOf(element)),
      targets: snapTargets(doc, rootId(), containerId, dragged).map(toPage),
    };
    landings.set(containerId, known);
  }
  const { box, outer, targets } = known;
  let base = rect;
  if (options.fill) base = { ...rect, x: box.x, width: box.width };
  else if (rect.width > box.width && dragged.length === 0)
    base = { ...rect, x: box.x, width: box.width };
  const snap =
    options.loose || (rect.width === 0 && rect.height === 0)
      ? { dx: 0, dy: 0, guides: [] }
      : snapRect(base, targets, SNAP * unit());
  const dx = options.fill ? 0 : snap.dx;
  const landed = { ...base, x: base.x + dx, y: base.y + snap.dy };
  // The first two are the container itself; the section it is in names the spot otherwise.
  const name =
    snap.guides.length === 0
      ? ""
      : targets
          .filter((target) => target.width > 0)
          .slice(0, 4)
          .map((target) => spotName(target, landed))
          .reduce((best, each) => (each.length > best.length ? each : best), "");
  return {
    containerId,
    box,
    outer,
    rect: landed,
    dx,
    dy: snap.dy,
    guides: snap.guides.filter((guide) => !options.fill || guide.y1 === guide.y2),
    spot: name,
  };
}

function showLanding(landing: Landing): void {
  guides = landing.guides.map((guide) => ({
    x1: guide.x1 - window.scrollX,
    x2: guide.x2 - window.scrollX,
    y1: guide.y1 - window.scrollY,
    y2: guide.y2 - window.scrollY,
  }));
  const at = toView(landing.rect);
  const above = at.y - 24 * unit();
  if (landing.spot)
    spot = {
      x: at.x,
      y: above > 0 ? above : at.y + at.height + 6 * unit(),
      label: landing.spot,
    };
}

/** The container a drop goes into, as the overlay and the Studio's status line show it. */
function landingTarget(landing: Landing): Resolved {
  return {
    parentId: landing.containerId,
    index: children(doc!, landing.containerId).length,
    label: dropLabel(doc!, landing.containerId),
    container: rectOf(elementOf(landing.containerId)!),
    line: null,
    free: true,
  };
}

function moveLanding(
  active: Extract<Drag, { kind: "node" }>,
  place: PlaceMove,
): (Landing & { shiftX: number; shiftY: number }) | null {
  const lead = place.items[0]!;
  const at = pagePoint();
  const dx = at.x - place.start.x;
  const dy = at.y - place.start.y;
  const landing = landingOf(
    { ...lead.rect, x: lead.rect.x + dx, y: lead.rect.y + dy },
    active.ids,
    { loose: active.loose },
  );
  return landing && { ...landing, shiftX: dx + landing.dx, shiftY: dy + landing.dy };
}

/** The declarations that put each moved node where it landed. */
function placementsAt(
  place: PlaceMove,
  landing: { containerId: string; shiftX: number; shiftY: number },
  box: Rect,
  outer: Rect,
): Record<string, Record<string, string>> {
  const stays = landing.containerId === place.home;
  const layout = stays ? place.sources[0] : undefined;
  const out: Record<string, Record<string, string>> = {};
  for (const item of place.items) {
    const rect = {
      ...item.rect,
      x: item.rect.x + landing.shiftX,
      y: item.rect.y + landing.shiftY,
    };
    const placed: Record<string, string> = {
      ...layout?.children[item.id],
      ...freePlacement(box, rect),
      ...intoPadding(rect, box, outer),
      ...(doc ? oneCell(doc, item.id) : {}),
    };
    if (item.keepWidth && (!stays || layout !== undefined || item.stretched))
      Object.assign(placed, widthOf(rect, box));
    else if (item.shrunk) {
      // The box of the words, not the one the old layout gave the element.
      if (placed.width !== undefined) placed.width = "auto";
      delete placed["min-height"];
      delete placed.height;
    }
    const shape = stays ? {} : shapeOf(item.id, rect);
    if (shape.height !== undefined) Object.assign(placed, widthOf(rect, box), shape);
    out[item.id] = placed;
  }
  return out;
}

/** Everything back where the drag found it, with the neighbours still held in place. */
function restHome(place: PlaceMove): void {
  sheets.clearDirect();
  for (const layout of place.sources) showFrozen(sheets, layout);
}

/** One frame of a move by position. false where only an ordinary drop is possible. */
function placeFrame(active: Extract<Drag, { kind: "node" }>, place: PlaceMove): boolean {
  autoScroll();
  const landing = moveLanding(active, place);
  if (!landing || landing.containerId !== place.home) {
    if (active.inFree) restHome(place);
    active.inFree = false;
  }
  if (!landing) return false;
  showLanding(landing);
  overlay.setGhost(null);
  if (landing.containerId === place.home) {
    active.inFree = true;
    for (const [id, declarations] of Object.entries(
      placementsAt(place, landing, landing.box, landing.outer),
    ))
      sheets.setDirect(id, { ...declarations, transition: "none" });
    showTarget(null);
    overlay.setDim([]);
    ghost.stop();
    return true;
  }
  const lead = place.items[0]!;
  const source = elementOf(lead.id);
  if (source && !ghost.exact) {
    ghost.stop();
    ghost.start(source, lead.rect, active.grab, active.ids.length, true);
  }
  ghost.moveTo(toView(landing.rect));
  showTarget(landingTarget(landing));
  overlay.setDim(
    active.ids.flatMap((id) => {
      const element = elementOf(id);
      return element ? [rectOf(element)] : [];
    }),
  );
  return true;
}

/** Without the moved nodes: they are told where they are by where they land. */
function without(layouts: readonly FreeLayout[], ids: readonly string[]): FreeLayout[] {
  return layouts.map((layout) => ({
    ...layout,
    children: Object.fromEntries(
      Object.entries(layout.children).filter(([id]) => !ids.includes(id)),
    ),
  }));
}

/** Let go of nodes moved by position. false when only an ordinary drop is possible there. */
function finishPlace(active: Extract<Drag, { kind: "node" }>, place: PlaceMove): boolean {
  if (!doc) return false;
  const landing = moveLanding(active, place);
  if (!landing) return false;
  const stays = landing.containerId === place.home;
  endDrag();
  if (stays && landing.shiftX === 0 && landing.shiftY === 0) {
    sheets.clearDirect();
    return true;
  }
  const { ids, duplicate } = active;
  const freezes: FreeLayout[] = [];
  const sizes = sizesOf(doc, landing.containerId, []);
  // Dragged by its words, a heading is as wide as they are, not as its element was.
  if (sizes) asDragged(sizes, place);
  let { box, outer } = landing;
  if (stays) {
    freezes.push(...(duplicate ? place.sources : without(place.sources, ids)));
    // What is on screen stays until the document says the same, so nothing jumps back.
    if (duplicate) sheets.clearDirect();
  } else {
    sheets.clearDirect();
    if (!duplicate) freezes.push(...without(place.sources, ids));
    if (!drawnFree(doc, landing.containerId)) {
      const layout = freeze(doc, sheets, landing.containerId);
      sheets.clearDirect();
      if (layout)
        freezes.push(
          ...without([layout], duplicate ? [] : ids).filter(
            (each) => !freezes.some((other) => other.id === each.id),
          ),
        );
    }
    const element = elementOf(landing.containerId)!;
    box = toPage(placeRect(element));
    outer = toPage(rectOf(element));
  }
  post({
    type: "drop",
    ids,
    target: { parentId: landing.containerId, index: children(doc, landing.containerId).length },
    duplicate,
    placements: placementsAt(place, landing, box, outer),
    freeze: freezes,
    ...(sizes ? { sizes } : {}),
  });
  return true;
}

function asDragged(sizes: FreeSizes, place: PlaceMove): void {
  for (const { id, rect } of place.items)
    sizes.children[id] = { ...sizes.children[id], width: rect.width, height: rect.height };
}

/** What is dropped on the bare page gets a section of its own, so it too can sit anywhere. */
function wrapAt(
  rect: Rect,
  shown: typeof preview = null,
): { placement: Record<string, string>; wrap: Record<string, string> } {
  const root = elementOf(rootId());
  const page = root ? contentRect(root) : { x: 0, y: 0, width: window.innerWidth, height: 0 };
  const height = Math.round(rect.height + 2 * WRAP_SPACE);
  const x = Math.min(Math.max(rect.x, page.x), page.x + Math.max(0, page.width - rect.width));
  return {
    placement: {
      ...freePlacement(
        { ...page, y: 0 },
        { ...rect, x, y: WRAP_SPACE },
        shown?.fill ? "stretch" : "auto",
      ),
      ...(shown && !shown.fill && rect.width >= shown.width - 1 ? widthOf(rect, page) : {}),
    },
    wrap: { "min-height": `${height}px` },
  };
}

const boxAround = (size: Size): Rect => ({
  ...size,
  x: point.x - size.width / 2,
  y: point.y - size.height / 2,
});

function externalLanding(active: Extract<Drag, { kind: "external" }>): Landing | null {
  if (active.band) return null;
  return landingOf(toPage(boxAround(active.size ?? { width: 0, height: 0 })), [], {
    fill: preview?.fill === true,
  });
}

function externalPlacement(
  active: Extract<Drag, { kind: "external" }>,
  landing: Landing,
  shown: typeof preview,
): Record<string, string> {
  if (!active.size) return freePlacement(landing.box, landing.rect, "start");
  if (shown?.fill) return freePlacement(landing.box, landing.rect, "stretch");
  return {
    ...freePlacement(landing.box, landing.rect),
    ...intoPadding(landing.rect, landing.box, landing.outer),
    // As wide as its picture was allowed to be: on its own it would run on.
    ...(shown && active.size.width >= shown.width - 1 ? widthOf(landing.rect, landing.box) : {}),
  };
}

function externalFrame(active: Extract<Drag, { kind: "external" }>): boolean {
  const landing = externalLanding(active);
  if (!landing) return false;
  showLanding(landing);
  if (active.size) {
    ghost.setWidth(Math.max(landing.rect.width, preview?.fill ? 0 : (preview?.width ?? 0)));
    ghost.moveTo(toView(landing.rect));
  }
  showTarget(landingTarget(landing));
  return true;
}

/** Put a node against a side or in the middle of its container, as dragging it there would. */
function alignIn(message: Extract<ToCanvas, { type: "alignIn" }>): void {
  const parentId = doc?.nodes[message.id]?.parentId;
  if (!doc || drag || !parentId || parentId === rootId()) return;
  const place = beginPlace([message.id], message.id, { x: 0, y: 0 });
  const element = elementOf(parentId);
  const lead = place?.items[0];
  if (!place || place.home !== parentId || !element || !lead) {
    sheets.clearDirect();
    return;
  }
  const box = toPage(placeRect(element));
  const outer = toPage(rectOf(element));
  const to = (
    side: "start" | "center" | "end" | undefined,
    from: number,
    size: number,
    start: number,
    whole: number,
  ) =>
    side === undefined
      ? 0
      : start + (side === "start" ? 0 : (whole - size) / (side === "center" ? 2 : 1)) - from;
  const landing = {
    containerId: parentId,
    shiftX: to(message.x, lead.rect.x, lead.rect.width, box.x, box.width),
    shiftY: to(message.y, lead.rect.y, lead.rect.height, box.y, box.height),
  };
  const sizes = sizesOf(doc, parentId, []);
  if (sizes) asDragged(sizes, place);
  post({
    type: "drop",
    ids: [message.id],
    target: { parentId, index: children(doc, parentId).length },
    duplicate: false,
    placements: placementsAt(place, landing, box, outer),
    freeze: without(place.sources, [message.id]),
    ...(sizes ? { sizes } : {}),
  });
}

/** Move what a warning is about clear of the others, on the screen size being edited only. */
function tidy(id: string): void {
  const parentId = doc?.nodes[id]?.parentId;
  const container = parentId ? elementOf(parentId) : null;
  const element = elementOf(id);
  if (!doc || !parentId || !container || !element) return;
  const others = children(doc, parentId).flatMap((kid) => {
    const other = kid.id === id || isLeafKind(kid.kind) ? null : elementOf(kid.id);
    return other ? [rectOf(other)] : [];
  });
  const box = placeRect(container);
  const from = rectOf(element);
  const to = tidyRect(box, from, others);
  const fills = to.width < from.width - 1 || getComputedStyle(element).justifySelf === "stretch";
  select([id]);
  post({
    type: "styles",
    items: [
      {
        sourceId: id,
        declarations: {
          ...freePlacement(box, to, fills ? "stretch" : "auto"),
          ...(to.width < from.width - 1 ? { width: "auto", "min-width": "0px" } : {}),
        },
      },
    ],
  });
}

function startHandle(name: string, event: PointerEvent): void {
  const [kind, a, b] = name.split(":");
  if (kind === "plus") {
    if (a === undefined || !doc?.nodes[a]) return;
    const target = { parentId: a, index: Number(b) || 0 };
    pendingInsert = target;
    post({ type: "addAt", target });
    schedule();
    return;
  }
  if (kind === "edge") {
    if (a === undefined || !doc?.nodes[a]) return;
    select([a]);
    beginResize(a, "s", event);
    return;
  }
  if (kind === "tidy") {
    if (a !== undefined) tidy(a);
    return;
  }
  const single = selection.length === 1 ? selection[0] : undefined;
  if (!single) return;
  if (kind === "resize") {
    if (a !== undefined && isResizeHandle(a)) beginResize(single, a, event);
  } else beginSpacing(single, name, event);
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || !doc) return;
  post({ type: "pointerDown" });
  point = { x: event.clientX, y: event.clientY };
  pointerInside = true;

  const handle = overlay.handleAt(event);
  if (handle) {
    event.preventDefault();
    startHandle(handle, event);
    return;
  }
  // A warning marker or some other part of the overlay that is not a handle.
  if (event.target === overlay.host) return;

  if (editing) {
    if (editing.element.contains(event.target as globalThis.Node)) return;
    commitEdit();
  }
  window.focus();
  if (pointAtCopy(event.target, true)) invalidate();
  const id = nodeIdAt(event.target) ?? rootId();
  const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
  if (!toggle && !selection.includes(id)) select([id]);
  drag = { kind: "pending", id, start: point, pointerId: event.pointerId, toggle };
}

function onPointerMove(event: PointerEvent): void {
  point = { x: event.clientX, y: event.clientY };
  pointerInside = true;
  altDown = event.altKey;
  if (!drag) {
    // Over a handle the pointer is on the overlay, not on the page: the hover stays.
    if (!editing && event.target !== overlay.host) {
      const over = nodeIdAt(event.target);
      if (over !== undefined && !selection.includes(over)) pointAtCopy(event.target, false);
      setHover(over ?? null);
    }
    schedule();
    return;
  }
  if (drag.kind === "pending") {
    if (mode !== "design") return;
    const moved = Math.hypot(point.x - drag.start.x, point.y - drag.start.y);
    if (moved < DRAG_THRESHOLD) return;
    document.documentElement.setPointerCapture(drag.pointerId);
    // From the empty page, or with a selecting key held, a drag draws a marquee.
    if (drag.toggle || drag.id === rootId()) beginMarquee(drag);
    else beginNodeDrag(drag, event.altKey);
    return;
  }
  if (drag.kind === "node") {
    drag.duplicate = event.altKey;
    drag.loose = event.ctrlKey || event.metaKey;
  } else if (drag.kind === "resize") resizeMove(drag, event.shiftKey);
  else if (drag.kind === "spacing") spacingMove(drag, event);
}

function onPointerUp(event: PointerEvent): void {
  if (!drag || !doc) return;
  if (drag.kind === "node" && elsewhere) {
    const { ids } = drag;
    cancelDrag();
    post({ type: "dropOutside", ids });
    return;
  }
  point = { x: event.clientX, y: event.clientY };
  const finished = drag;
  if (finished.kind === "node") {
    const { place } = finished;
    if (place && finishPlace(finished, place)) return;
    const free = finished.inFree ? finished.free : null;
    if (free) {
      endDrag();
      if (!free.moved) {
        sheets.clearDirect();
        return;
      }
      if (finished.duplicate) {
        sheets.clearDirect();
        post({
          type: "drop",
          ids: finished.ids,
          target: { parentId: free.containerId, index: children(doc, free.containerId).length },
          duplicate: true,
          placements: free.placements,
        });
      }
      // What is on screen stays until the document says the same, so nothing jumps back.
      else
        post({
          type: "styles",
          items: Object.entries(free.placements).map(([sourceId, declarations]) => ({
            sourceId,
            declarations,
          })),
        });
      return;
    }
    const hit = currentTarget(finished.duplicate ? [] : finished.ids, finished.band);
    endDrag();
    if (place) sheets.clearDirect();
    if (!hit) return;
    const lead = place?.items[0];
    const bare = finished.ids.every((id) => doc?.nodes[id]?.parentId !== rootId());
    if (place && lead && bare && hit.parentId === rootId() && finished.ids.length === 1) {
      const at = pagePoint();
      const shift = { x: at.x - place.start.x, y: at.y - place.start.y };
      const rect = toView({
        ...lead.rect,
        x: lead.rect.x + shift.x,
        y: lead.rect.y + shift.y,
      });
      const { placement, wrap } = wrapAt(rect);
      const page = contentRect(elementOf(rootId())!);
      post({
        type: "drop",
        ids: finished.ids,
        target: { parentId: hit.parentId, index: hit.index },
        duplicate: finished.duplicate,
        placements: {
          [lead.id]: { ...placement, ...(lead.keepWidth ? widthOf(rect, page) : {}) },
        },
        wrap,
        freeze: finished.duplicate ? [] : without(place.sources, finished.ids),
      });
      return;
    }
    const same =
      !finished.duplicate &&
      !hit.free &&
      finished.ids.length === 1 &&
      isSamePlace(doc, finished.primary, hit.parentId, hit.index);
    if (same) return;
    const placements = hit.free ? dropPlacements(finished, hit.parentId) : undefined;
    post({
      type: "drop",
      ids: finished.ids,
      target: { parentId: hit.parentId, index: hit.index },
      duplicate: finished.duplicate,
      ...(placements ? { placements } : {}),
    });
    return;
  }
  if (finished.kind === "resize" || finished.kind === "spacing") {
    endDrag();
    const element = elementOf(finished.id);
    const box = element && rectOf(element);
    if (finished.declarations.width?.endsWith("%") && isFree(doc, doc.nodes[finished.id]?.parentId))
      Object.assign(finished.declarations, keepLine(doc, finished.id));
    // The preview stays until the document change arrives, so there is no flicker.
    if (Object.keys(finished.declarations).length > 0)
      post({
        type: "styles",
        items: [
          {
            sourceId: finished.id,
            declarations: finished.declarations,
            ...(box ? { size: { width: box.width, height: box.height } } : {}),
          },
        ],
      });
    else sheets.clearDirect();
    return;
  }
  if (finished.kind === "marquee") {
    clearTimeout(marqueeReport);
    endDrag();
    post({ type: "select", ids: selection });
    return;
  }
  if (finished.kind === "pending") {
    drag = null;
    const root = rootId();
    if (finished.toggle) {
      // The page itself is never one of several.
      if (finished.id === root) return;
      const rest = selection.filter((id) => id !== root);
      select(
        rest.includes(finished.id)
          ? rest.filter((id) => id !== finished.id)
          : [...rest, finished.id],
      );
    } else if (selection.length > 1) select([finished.id]);
  }
}

function cancelDrag(): void {
  const was = drag;
  if (was?.kind === "resize" || was?.kind === "spacing" || was?.kind === "node")
    sheets.clearDirect();
  endDrag();
  if (was?.kind === "marquee") {
    clearTimeout(marqueeReport);
    select(was.base);
  }
}

// ---------------------------------------------------------------------------
// Text editing in place

/** The caret where the pointer is, when that is inside `element`. */
function caretAt(element: HTMLElement, at: Point): Range | null {
  const position = document.caretPositionFromPoint?.(at.x, at.y);
  if (!position || !element.contains(position.offsetNode)) return null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
}

/** `at`: where the pointer was, to put the caret there instead of at the end. */
function startEdit(id: string, at?: Point): void {
  if (!doc || mode === "view" || editing?.id === id || !isTextEditable(doc, id)) return;
  commitEdit();
  releaseEdit();
  const element = elementOf(id);
  if (!element) return;
  const lines = textEditMode(doc, id, whiteSpaceOf(getComputedStyle(element)));
  // Double-clicking a bold word opens its paragraph: that is then what is selected.
  if (selection.length !== 1 || selection[0] !== id) select([id]);
  editing = beginEdit(doc, id, element, lines);
  element.focus();
  let range: Range | null = null;
  // One plain run of text is usually replaced whole, so it starts selected. Text with
  // links or bold in it starts with a caret: typing must not wipe those by accident.
  if (!isPlainText(doc, id)) range = at ? caretAt(element, at) : null;
  if (!range) {
    range = document.createRange();
    range.selectNodeContents(element);
    if (!isPlainText(doc, id)) range.collapse(false);
  }
  const selected = window.getSelection();
  selected?.removeAllRanges();
  selected?.addRange(range);
  element.addEventListener("blur", commitEdit, { once: true });
  post({ type: "textEditing", id, mode: lines });
  schedule();
}

function finishEdit(commit: boolean): void {
  const edit = editing;
  if (!edit || !doc) return;
  editing = null;
  edit.element.removeEventListener("blur", commitEdit);
  const content = commit ? readContent(doc, edit) : null;
  endEdit(edit);
  window.getSelection()?.removeAllRanges();
  post({ type: "textEditing", id: null });
  if (content && textEditSteps(doc, edit.id, content)?.length !== 0) {
    // Keep showing what was typed until the document catches up, so the old text never
    // flashes back. The Studio answers every edit; the timer only covers a lost message.
    settling = edit;
    settleTimer = setTimeout(releaseEdit, 1500);
    post({
      type: "textEdit",
      id: edit.id,
      content,
      entryId: edit.element.closest<HTMLElement>("[data-entry]")?.dataset.entry,
    });
  } else restore(edit);
  schedule(true);
}

function releaseEdit(): void {
  if (!settling) return;
  clearTimeout(settleTimer);
  restore(settling);
  settling = null;
}

function commitEdit(): void {
  finishEdit(true);
}

function cancelEdit(): void {
  finishEdit(false);
}

/** Enter in running text: a line break, through the browser so its own undo covers it. */
function insertBreak(): void {
  document.execCommand("insertLineBreak");
}

function onBeforeInput(event: InputEvent): void {
  if (!editing) return;
  const type = event.inputType;
  // Only text and line breaks: no bold from a shortcut, nothing dragged in.
  if (type.startsWith("format") || type === "insertFromDrop") event.preventDefault();
  else if (type === "insertParagraph") {
    // Enter from something other than a key press (an on-screen keyboard).
    event.preventDefault();
    if (editing.mode === "multi") insertBreak();
    else commitEdit();
  } else if (type === "insertLineBreak" && editing.mode === "single") event.preventDefault();
}

// ---------------------------------------------------------------------------
// Clipboard. The frame holds the page, so it can answer a copy at once, inside the
// event itself: the one way to the system clipboard that needs no permission.

function onCopy(event: ClipboardEvent): void {
  if (editing || !doc || !event.clipboardData) return;
  const payload = copyPayload(doc, selection);
  if (!payload) return;
  event.preventDefault();
  event.clipboardData.setData("text/html", payloadHtml(payload));
  event.clipboardData.setData("text/plain", payloadText(payload));
  if (event.type === "cut" && mode === "design") post({ type: "cut" });
}

function onPaste(event: ClipboardEvent): void {
  event.preventDefault();
  if (editing) {
    const text = pastedText(event.clipboardData?.getData("text/plain") ?? "", editing.mode);
    if (text !== "") document.execCommand("insertText", false, text);
    return;
  }
  const html = event.clipboardData?.getData("text/html") ?? "";
  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (mode === "design" && (html !== "" || text !== "")) post({ type: "paste", html, text });
}

// ---------------------------------------------------------------------------
// Input wiring. Capture phase: the page's own content never sees these first.

const FORWARDED = new Set([
  "Delete",
  "Backspace",
  "Escape",
  "Enter",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

function onKeyDown(event: KeyboardEvent): void {
  if (editing) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      const command = event.ctrlKey || event.metaKey;
      if (command || (editing.mode === "single" && !event.shiftKey)) commitEdit();
      else if (editing.mode === "multi") insertBreak();
    }
    return;
  }
  if (event.key === "Alt") {
    // Held to see distances; left alone it would move the focus to the browser's menu.
    event.preventDefault();
    altDown = true;
    schedule();
    return;
  }
  if (drag && event.key === "Escape") {
    event.preventDefault();
    cancelDrag();
    return;
  }
  const command = event.ctrlKey || event.metaKey;
  if (!command && !FORWARDED.has(event.key)) return;
  const key = event.key.toLowerCase();
  // Copy, cut and paste arrive as clipboard events, which only fire if the key is left alone.
  if (command && "cxv".includes(key)) return;
  if (command && key === "a") {
    event.preventDefault();
    selectAll();
    return;
  }
  // Browser shortcuts the Studio does not use stay with the browser.
  if (command && !"zydk".includes(key)) return;
  event.preventDefault();
  post({
    type: "key",
    key: event.key,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  });
}

const inEdit = (event: Event) => editing?.element.contains(event.target as globalThis.Node);

document.addEventListener("pointerdown", onPointerDown, true);
document.addEventListener("pointermove", onPointerMove, true);
document.addEventListener("pointerup", onPointerUp, true);
document.addEventListener("pointercancel", cancelDrag, true);
document.addEventListener("keydown", onKeyDown, true);
document.addEventListener(
  "keyup",
  (event) => {
    if (event.key !== "Alt") return;
    if (!editing) event.preventDefault();
    altDown = false;
    schedule();
  },
  true,
);
window.addEventListener("blur", () => {
  altDown = false;
  schedule();
});
document.addEventListener("beforeinput", onBeforeInput, true);
document.addEventListener("copy", onCopy, true);
document.addEventListener("cut", onCopy, true);
document.addEventListener("paste", onPaste, true);
document.addEventListener("dragenter", onFileDragOver, true);
document.addEventListener("dragover", onFileDragOver, true);
document.addEventListener("dragleave", onFileDragLeave, true);
document.addEventListener("drop", onFileDrop, true);
document.documentElement.addEventListener("pointerleave", () => {
  pointerInside = false;
  if (!drag) setHover(null);
  schedule();
});
// No focus, text selection or native drag from a press: the canvas is an editing surface.
document.addEventListener(
  "mousedown",
  (event) => {
    if (!inEdit(event)) event.preventDefault();
  },
  true,
);
// Links, buttons and forms must not act while editing the page.
document.addEventListener(
  "click",
  (event) => {
    event.preventDefault();
    if (!inEdit(event)) event.stopPropagation();
  },
  true,
);
document.addEventListener("auxclick", (event) => event.preventDefault(), true);
document.addEventListener("submit", (event) => event.preventDefault(), true);
document.addEventListener("dragstart", (event) => event.preventDefault(), true);
document.addEventListener(
  "dblclick",
  (event) => {
    const id = nodeIdAt(event.target);
    if (!id || !doc || inEdit(event)) return;
    // What an instance shows belongs to its component, so that is where it is edited.
    if (componentOf(doc, doc.nodes[id])) {
      if (mode === "design") post({ type: "editComponent", id });
    } else startEdit(textEditTarget(doc, id), { x: event.clientX, y: event.clientY });
  },
  true,
);
document.addEventListener(
  "contextmenu",
  (event) => {
    if (inEdit(event)) return;
    event.preventDefault();
    const id = nodeIdAt(event.target) ?? null;
    if (id && !selection.includes(id)) select([id]);
    post({ type: "contextMenu", id, x: event.clientX, y: event.clientY });
  },
  true,
);

const ready: FromCanvas = { type: "ready" };
post(ready);
