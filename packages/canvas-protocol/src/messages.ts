import { Change, Document, Id } from "@pagestead/schema";
import { z } from "zod";
import { ComponentsState } from "./components.ts";
import { EditedNode } from "./text-edit.ts";

/**
 * The bridge between the Studio and the canvas frame. The frame is sandboxed with an
 * opaque origin, so `postMessage` is the only channel; both sides parse every inbound
 * message with these schemas and drop anything that does not match.
 */

const Coord = z.number().finite();
const Rect = z.object({ x: Coord, y: Coord, width: Coord, height: Coord });
export type Rect = z.infer<typeof Rect>;

const Declarations = z.record(z.string().min(1).max(200), z.string().max(4000));

/** A resolved place in the tree: `index` among the parent's children. */
export const DropTarget = z.object({ parentId: Id, index: z.number().int().min(0) });
export type DropTarget = z.infer<typeof DropTarget>;

/** Studio -> canvas. */
export const ToCanvas = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("init"),
    doc: Document,
    pageId: Id,
    breakpointId: Id,
    selection: z.array(Id),
  }),
  /** The changes of one view update, applied to the canvas's own copy with `apply`. */
  z.object({ type: z.literal("changes"), changes: z.array(Change) }),
  z.object({ type: z.literal("page"), pageId: Id }),
  z.object({ type: z.literal("breakpoint"), breakpointId: Id }),
  z.object({ type: z.literal("select"), ids: z.array(Id), reveal: z.boolean() }),
  z.object({ type: z.literal("hover"), id: Id.nullable() }),
  /** Live style preview while scrubbing: written to a stylesheet, never to the document. */
  z.object({
    type: z.literal("stylePreview"),
    sourceId: Id,
    state: z.string().max(40),
    declarations: Declarations,
  }),
  z.object({ type: z.literal("stylePreviewClear") }),
  /** A drag that began in the Studio; coordinates are frame CSS pixels. */
  z.object({
    type: z.literal("externalDrag"),
    phase: z.enum(["move", "drop", "cancel"]),
    x: Coord,
    y: Coord,
    label: z.string().max(80),
    /** A whole section is being dragged: it lands between the page's sections, never inside one. */
    band: z.boolean().optional(),
  }),
  /**
   * What the drag that follows looks like: markup and rules drawn in a shadow root of the
   * drag picture, laid out `width` wide. `fill`: it takes the full width of what holds it.
   */
  z.object({
    type: z.literal("dragPreview"),
    html: z.string().max(400_000),
    css: z.string().max(400_000),
    width: z.number().positive().max(4000),
    fill: z.boolean(),
  }),
  /**
   * How much of the page is open to the person: all of it, only its words ("content": select
   * and type, nothing moves), or nothing ("view").
   */
  z.object({ type: z.literal("mode"), mode: z.enum(["design", "content", "view"]) }),
  /** Whether things land exactly where they are dropped (true) or in the layout's order. */
  z.object({ type: z.literal("placement"), free: z.boolean() }),
  /** Put a node against a side or in the middle of what holds it; an axis left out stays. */
  z.object({
    type: z.literal("alignIn"),
    id: Id,
    x: z.enum(["start", "center", "end"]).optional(),
    y: z.enum(["start", "center", "end"]).optional(),
  }),
  /** The drag under way is above something of the Studio that takes it: the page does not. */
  z.object({ type: z.literal("dragElsewhere"), on: z.boolean() }),
  /** Play a movement of `MOTIONS` (`@pagestead/css`) once: the canvas never plays one by itself. */
  z.object({
    type: z.literal("playMotion"),
    id: Id,
    motion: z.string().max(40),
    duration: z.number().positive().max(20_000),
    easing: z.string().max(100),
  }),
  z.object({ type: z.literal("editText"), id: Id }),
  /** The Studio has dealt with a `textEdit`: the page may be drawn from the document again. */
  z.object({ type: z.literal("textEditDone") }),
  /**
   * What the keys do while text is being edited, for the mouse: add a line break at the
   * caret, finish and keep the edit, or finish and drop it.
   */
  z.object({ type: z.literal("textEditAction"), action: z.enum(["break", "commit", "cancel"]) }),
  /**
   * Show a node as it looks in a state (":hover", ":focus"…) while that state is being
   * styled: its rules for the state apply to it unconditionally. `id: null` ends it.
   */
  z.object({ type: z.literal("statePreview"), id: Id.nullable(), state: z.string().max(40) }),
  /**
   * Preview a token mode: the page is drawn as with `data-theme="<mode>"` on its root.
   * `null` goes back to what the page itself says (and the system's light or dark).
   */
  z.object({
    type: z.literal("themeMode"),
    mode: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,40}$/)
      .nullable(),
  }),
  /**
   * The site's code components changed: import `module` again and redraw the nodes
   * that use them. The frame is not reloaded, so selection and scroll stay.
   */
  ComponentsState.extend({ type: z.literal("components") }),
  /**
   * How the stage draws the frame: `scale` is the zoom (1 = one frame pixel per screen
   * pixel). The frame's own coordinates do not change with it; this is for what should
   * keep its size on screen whatever the zoom (outline widths, handle sizes).
   */
  z.object({ type: z.literal("stage"), scale: z.number().positive().max(64) }),
  /** Draw the distances from the selection to its parent's edges (also shown while Alt is held). */
  z.object({ type: z.literal("measure"), on: z.boolean() }),
  /** A spot picked with a "+" that the next thing added will go to; null clears it. */
  z.object({ type: z.literal("insertAt"), target: DropTarget.nullable() }),
  /** Measure a container and its children for free position; answered with `freeLayout`. */
  z.object({ type: z.literal("freeLayout"), id: Id }),
  z.object({ type: z.literal("cancelDrag") }),
  /** While a component's master is shown: draw it in these variants. Nothing is stored. */
  z.object({ type: z.literal("variantPreview"), ids: z.array(Id).max(64) }),
  /** Which entry a page made for a collection's entries is drawn with; null: the first. */
  z.object({ type: z.literal("previewEntry"), entryId: Id.nullable() }),
]);
export type ToCanvas = z.infer<typeof ToCanvas>;

/** How many files one drop on the page hands to the Studio, and how large each may be. */
export const MAX_DROPPED_FILES = 10;
export const MAX_DROPPED_FILE_BYTES = 10 * 1024 * 1024;

/** A file as it crosses the bridge: its name and its bytes. Never a path. */
const DroppedFile = z.object({
  name: z.string().max(300),
  bytes: z
    .instanceof(ArrayBuffer)
    .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= MAX_DROPPED_FILE_BYTES),
});

/** The commands the canvas may ask the Studio to dispatch. */
export const CANVAS_COMMANDS = ["node.move", "style.set"] as const;

/**
 * What makes a container free without anything in it moving: declarations for itself and
 * for each child.
 */
export const FreeLayout = z.object({
  id: Id,
  container: Declarations,
  children: z.record(Id, Declarations),
});
export type FreeLayout = z.infer<typeof FreeLayout>;

const Size = z.object({
  width: Coord,
  height: Coord,
  /** The words of a text on one line: it does not get narrower than they are. */
  words: Coord.optional(),
});

/** How big things are drawn where something lands: what a narrower screen makes of it follows. */
export const FreeSizes = z.object({
  /** The width of the window they were measured in. */
  view: Coord,
  container: Size,
  children: z.record(Id, Size),
  /** Something new, which has no id yet. */
  added: Size.optional(),
});
export type FreeSizes = z.infer<typeof FreeSizes>;

/** What a drop by position needs besides its place in the tree. */
const FreeDrop = {
  /** Containers that become free with the drop, so that everything else stays where it is. */
  freeze: z.array(FreeLayout).max(500).optional(),
  sizes: FreeSizes.optional(),
  /** Dropped on the bare page: a new free section with these styles is made around it. */
  wrap: Declarations.optional(),
};

/** Canvas -> Studio. */
export const FromCanvas = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("select"), ids: z.array(Id) }),
  z.object({ type: z.literal("hover"), id: Id.nullable() }),
  z.object({
    type: z.literal("rects"),
    selection: z.array(z.object({ id: Id, rect: Rect })),
    viewport: z.object({ width: Coord, height: Coord, scrollY: Coord }),
  }),
  /** Computed style of the primary selection, for placeholders in the Inspector. */
  z.object({
    type: z.literal("computed"),
    id: Id,
    styles: z.record(z.string(), z.string().max(2000)),
  }),
  z.object({ type: z.literal("command"), name: z.enum(CANVAS_COMMANDS), input: z.unknown() }),
  z.object({ type: z.literal("duplicate"), id: Id, target: DropTarget }),
  z.object({
    type: z.literal("dropTarget"),
    target: DropTarget.nullable(),
    label: z.string().max(200),
  }),
  z.object({
    type: z.literal("externalDrop"),
    target: DropTarget.nullable(),
    /** Where in a free container the new node goes: declarations for its own style. */
    placement: Declarations.optional(),
    ...FreeDrop,
  }),
  /**
   * Nodes were dropped at a place in the tree: moved there, or copied there. `placements`
   * are the declarations that position each one when the target is a free container.
   */
  z.object({
    type: z.literal("drop"),
    ids: z.array(Id).min(1).max(500),
    target: DropTarget,
    duplicate: z.boolean(),
    placements: z.record(Id, Declarations).optional(),
    ...FreeDrop,
  }),
  /**
   * Image files from the desktop were dropped on the page. The frame is sandboxed and holds
   * nothing that would let it reach the Engine, so it hands the bytes over and the Studio
   * uploads them. `skipped` counts the dropped files left out here: not images, empty, too
   * large, or more than one drop carries.
   */
  z.object({
    type: z.literal("fileDrop"),
    target: DropTarget.nullable(),
    placement: Declarations.optional(),
    ...FreeDrop,
    files: z.array(DroppedFile).max(MAX_DROPPED_FILES),
    skipped: z.number().int().min(0).max(10_000),
  }),
  /** A handle was dragged and released: set these at the active breakpoint and state, as one step. */
  z.object({
    type: z.literal("styles"),
    items: z
      .array(
        z.object({
          sourceId: Id,
          declarations: Declarations,
          /** How big it is drawn now, in pixels. */
          size: z.object({ width: Coord, height: Coord }).optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
  /** A "+" on the page was clicked: the next thing added goes here. */
  z.object({ type: z.literal("addAt"), target: DropTarget }),
  /** Cut was pressed in the frame; the frame has already written the clipboard. */
  z.object({ type: z.literal("cut") }),
  /** Something was pasted in the frame: the clipboard's HTML and plain text. */
  z.object({
    type: z.literal("paste"),
    html: z.string().max(4_000_000),
    text: z.string().max(4_000_000),
  }),
  /** The answer to `freeLayout`: what makes `id` a free container without anything moving. */
  FreeLayout.extend({ type: z.literal("freeLayout"), sizes: FreeSizes.optional() }),
  z.object({
    type: z.literal("key"),
    key: z.string().max(40),
    ctrl: z.boolean(),
    meta: z.boolean(),
    shift: z.boolean(),
    alt: z.boolean(),
  }),
  z.object({ type: z.literal("contextMenu"), id: Id.nullable(), x: Coord, y: Coord }),
  z.object({ type: z.literal("pointerDown") }),
  z.object({ type: z.literal("drag"), active: z.boolean() }),
  /** Where nodes being dragged are while the pointer is outside the frame; null: back in it. */
  z.object({
    type: z.literal("dragOutside"),
    ids: z.array(Id).max(500),
    at: z.object({ x: Coord, y: Coord }).nullable(),
  }),
  /** They were let go above what takes them (`dragElsewhere`); on the page nothing changed. */
  z.object({ type: z.literal("dropOutside"), ids: z.array(Id).min(1).max(500) }),
  z.object({ type: z.literal("telemetry"), fps: Coord, frameMs: Coord }),
  /** Text editing began (or ended, with null). `mode` says what Enter does in this element. */
  z.object({
    type: z.literal("textEditing"),
    id: Id.nullable(),
    mode: z.enum(["single", "multi"]).optional(),
  }),
  /**
   * Text was edited in place: what element `id` holds now, for the Studio to record.
   * `entryId`: the entry the element was showing, whose text this is when it shows a field.
   */
  z.object({
    type: z.literal("textEdit"),
    id: Id,
    content: z.array(EditedNode).max(5000),
    entryId: Id.optional(),
  }),
  /** The components of `version` are on screen; `ms` is what loading and drawing them took. */
  /** An instance was double-clicked: what is inside it is edited in its component. */
  z.object({ type: z.literal("editComponent"), id: Id }),
  z.object({ type: z.literal("componentsLoaded"), version: z.number().int(), ms: Coord }),
  /**
   * Stage gestures made inside the frame, where the Studio cannot see them:
   * - "zoom": the wheel turned with Ctrl or Cmd held; `delta` in pixels (negative zooms
   *   in), `x`, `y` the pointer in frame CSS pixels.
   * - "pan": the pointer moved with the middle button held; `x`, `y` are how far, in
   *   screen pixels, since the last message.
   * - "hand": Space went down (`delta` 1) or up (0): the hand tool for as long as it is held.
   * - "zoomIn", "zoomOut", "zoomReset", "zoomFit": the zoom keys.
   */
  z.object({
    type: z.literal("stageInput"),
    kind: z.enum(["zoom", "pan", "hand", "zoomIn", "zoomOut", "zoomReset", "zoomFit"]),
    delta: Coord,
    x: Coord,
    y: Coord,
  }),
]);
export type FromCanvas = z.infer<typeof FromCanvas>;

/** Marks bridge traffic so unrelated postMessage noise is ignored before parsing. */
export const BRIDGE_TAG = "cms-canvas-bridge";

export function wrap<T extends ToCanvas | FromCanvas>(message: T): { tag: string; message: T } {
  return { tag: BRIDGE_TAG, message };
}

function unwrap(data: unknown): unknown {
  if (typeof data !== "object" || data === null) return undefined;
  const envelope = data as { tag?: unknown; message?: unknown };
  return envelope.tag === BRIDGE_TAG ? envelope.message : undefined;
}

export function parseToCanvas(data: unknown): ToCanvas | undefined {
  const parsed = ToCanvas.safeParse(unwrap(data));
  return parsed.success ? parsed.data : undefined;
}

export function parseFromCanvas(data: unknown): FromCanvas | undefined {
  const parsed = FromCanvas.safeParse(unwrap(data));
  return parsed.success ? parsed.data : undefined;
}

/** Properties whose computed value the canvas reports for the selected element. */
export const COMPUTED_PROPERTIES = [
  "display",
  "flex-direction",
  "align-items",
  "justify-content",
  "flex-wrap",
  "gap",
  "grid-template-columns",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "color",
  "background-color",
  "border-width",
  "border-style",
  "border-color",
  "border-radius",
  "opacity",
  "box-shadow",
] as const;
