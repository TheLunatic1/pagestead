import { acceptsChildren, isFree, isTextEditable } from "@pagestead/canvas-protocol";
import { componentOf, isLeafKind } from "@pagestead/doc";
import { Button, IconButton, Input, NumberField, Popover, Segmented, Select } from "@pagestead/ui";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Check,
  Copy,
  CornerDownLeft,
  CornerLeftUp,
  Image as ImageIcon,
  Link as LinkIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { askAi } from "../App.tsx";
import { useCan } from "../access/access.ts";
import {
  addChildTo,
  linkOf,
  replaceImageWith,
  setLink,
  showImage,
  useCanvasState,
} from "../canvas-actions.ts";
import { useContentUi } from "../content/state.ts";
import { hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { ColorField } from "../inspector/ColorPicker.tsx";
import { commitStyle } from "../inspector/state.ts";
import { useStyle } from "../inspector/use-style.ts";
import { openImages } from "../media/library.ts";
import { IMAGE_ACCEPT } from "../media.ts";
import {
  bridge,
  duplicateSelection,
  editText,
  frameToViewport,
  getDropContext,
  removeSelection,
  selectParent,
  setContent,
  setStyle,
  ui,
  useDoc,
  useUi,
} from "../session.ts";
import { type Box, placeToolbar } from "../toolbar-placement.ts";
import { FontPicker } from "./FontPicker.tsx";
import { ShapeMenu, TextMenu } from "./LookMenus.tsx";
import { MotionMenu } from "./MotionMenu.tsx";

const WEIGHTS = ["300", "400", "500", "600", "700", "800"].map((w) => ({ value: w, label: w }));
/** Height of the name tag the canvas draws on top of a selection, in page pixels. */
const TAG = 18;
const GAP = 6;

const boxOf = (rect: DOMRect): Box => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
});

/** Quick actions for the selected element, floating beside it on the stage. */
/**
 * Pick an image file for the element. The Engine stores it, so without one (the demo)
 * there is nothing to pick: the reason is shown instead, and nothing is embedded.
 */
export function ImageUpload({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!hasEngine())
    return (
      <span className="ui-micro" data-testid="tb-upload-no-engine">
        {t("canvas.upload.noEngine")}
      </span>
    );
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={IMAGE_ACCEPT}
        data-testid="tb-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          void replaceImageWith(id, file).finally(() => setBusy(false));
        }}
      />
      <Button
        size="sm"
        disabled={busy}
        onClick={() => input.current?.click()}
        data-testid="tb-upload"
      >
        {busy ? t("canvas.upload.busy") : t("canvas.upload.choose")}
      </Button>
      <Button
        size="sm"
        onClick={() => openImages((image) => showImage(id, image))}
        data-testid="tb-images"
      >
        {t("media.library")}
      </Button>
    </>
  );
}

/**
 * One color of the element, named: a swatch that opens the picker. It reads and writes
 * what the Inspector does, the class or the variant being styled included, so the two
 * always show the same color.
 */
function Swatch(props: { property: string; label: string; caption: string; testId: string }) {
  const { property } = props;
  const style = useStyle(property);
  const image = useUi((s) => s.computed?.styles["background-image"] ?? "");
  // A gradient is painted over the color, which would then change without showing.
  const covered = property === "background-color" && image.includes("gradient");
  return (
    <span className="floatbar-swatch" title={props.label} data-testid={props.testId}>
      <ColorField
        ariaLabel={props.label}
        // Shown whatever sets it: a class, the theme or a gradient's shorthand.
        value={style.value || style.placeholder}
        placeholder={style.placeholder}
        onPreview={style.preview}
        onCommit={(value) =>
          covered
            ? commitStyle({ [property]: value, "background-image": "none" })
            : style.commit(value)
        }
      />
      <span>{props.caption}</span>
    </span>
  );
}

const SPOTS = [
  { axis: "x", side: "start", key: "canvas.align.left", Icon: AlignStartVertical },
  { axis: "x", side: "center", key: "canvas.align.center", Icon: AlignCenterVertical },
  { axis: "x", side: "end", key: "canvas.align.right", Icon: AlignEndVertical },
  { axis: "y", side: "start", key: "canvas.align.top", Icon: AlignStartHorizontal },
  { axis: "y", side: "center", key: "canvas.align.middle", Icon: AlignCenterHorizontal },
  { axis: "y", side: "end", key: "canvas.align.bottom", Icon: AlignEndHorizontal },
] as const;

/** Against a side or in the middle of what holds the element, with one click. */
function AlignMenu({ id }: { id: string }) {
  return (
    <Popover
      trigger={
        <IconButton label={t("canvas.align")} size="sm" data-testid="tb-align">
          <AlignCenterVertical size={13} />
        </IconButton>
      }
    >
      <div className="floatbar-align">
        {SPOTS.map(({ axis, side, key, Icon }) => (
          <IconButton
            key={key}
            label={t(key)}
            size="sm"
            onClick={() => bridge.post({ type: "alignIn", id, [axis]: side })}
            data-testid={`align-${axis}-${side}`}
          >
            <Icon size={14} />
          </IconButton>
        ))}
      </div>
    </Popover>
  );
}

/** The size and the weight of a text, as the Inspector has them. */
function TextSize() {
  const size = useStyle("font-size");
  const weight = useStyle("font-weight");
  return (
    <>
      <NumberField
        className="floatbar-num"
        ariaLabel={t("action.size")}
        value={size.value ?? ""}
        placeholder={size.placeholder}
        defaultUnit="px"
        compact
        min={1}
        onScrub={size.preview}
        onCommit={size.commit}
        data-testid="tb-font-size"
      />
      <Select
        className="floatbar-weight"
        ariaLabel={t("action.bold")}
        size="sm"
        value={weight.value || weight.placeholder || "400"}
        options={WEIGHTS}
        onChange={weight.commit}
      />
    </>
  );
}

export function FloatingToolbar() {
  // The Content screen covers the page: a toolbar for what is under it would float on top.
  const covered = useContentUi((s) => s.open);
  const design = useCan("design.write");
  const write = useCan("content.write");
  const state = useUi((s) => ({
    id: s.selection.length === 1 ? s.selection[0] : undefined,
    rect: s.rects[0],
    hidden: s.dragging || s.addDrag !== null,
    scrubbing: s.scrubbing,
    editing: s.textEditingId,
    editMode: s.textEditMode,
    computed: s.computed,
    // Recompute the position when the stage scales.
    zoom: s.zoom,
  }));
  const info = useDoc((doc) => {
    const node = state.id ? doc.nodes[state.id] : undefined;
    if (!node || isLeafKind(node.kind)) return null;
    return {
      tag: (node.tag ?? "div").toLowerCase(),
      isRoot: node.parentId === null,
      text: isTextEditable(doc, node.id),
      href: linkOf(doc, node.id)?.href ?? "",
      container: !isTextEditable(doc, node.id) && acceptsChildren(doc, node.id, getDropContext()),
      src: typeof node.props.src === "string" ? node.props.src : "",
      alt: typeof node.props.alt === "string" ? node.props.alt : "",
      colors: node.parentId !== null && node.kind !== "code-component" && node.tag !== "img",
      instance: componentOf(doc, node) !== undefined,
      inFree: isFree(doc, node.parentId),
    };
  });
  const free = useCanvasState((s) => s.free);
  const bar = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 360, height: 36 });
  const [, redraw] = useState(0);
  const held = useRef<{ top: number; left: number } | null>(null);
  // Its own width decides where it fits, and that depends on what is selected.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const next = { width: element.offsetWidth, height: element.offsetHeight };
    if (next.width !== size.width || next.height !== size.height) setSize(next);
  });
  // The stage scrolling or the window resizing moves the page under a fixed toolbar.
  useEffect(() => {
    const stage = bridge.element?.closest(".stage");
    let frame = 0;
    const again = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0;
          redraw((n) => n + 1);
        });
    };
    stage?.addEventListener("scroll", again, { passive: true });
    window.addEventListener("resize", again);
    return () => {
      cancelAnimationFrame(frame);
      stage?.removeEventListener("scroll", again);
      window.removeEventListener("resize", again);
    };
  }, []);

  const id = state.id;
  if (!id || !info || !state.rect || state.rect.id !== id || state.hidden) return null;
  const frame = bridge.element?.getBoundingClientRect();
  const stage = bridge.element?.closest(".stage")?.getBoundingClientRect();
  const origin = frameToViewport(state.rect.rect.x, state.rect.rect.y);
  const end = frameToViewport(
    state.rect.rect.x + state.rect.rect.width,
    state.rect.rect.y + state.rect.rect.height,
  );
  if (!frame || !stage || !origin || !end) return null;
  const place = placeToolbar({
    selection: { left: origin.x, top: origin.y, right: end.x, bottom: end.y },
    // The part of the page on screen: the frame, cut by the stage it scrolls in.
    view: {
      left: Math.max(frame.left, stage.left),
      top: Math.max(frame.top, stage.top),
      right: Math.min(frame.right, stage.right),
      bottom: Math.min(frame.bottom, stage.bottom),
    },
    bounds: boxOf(stage),
    toolbar: size,
    label: TAG * state.zoom,
    gap: GAP,
    container: info.container,
  });
  if (!place || !write || covered) return null;
  // Dragged from the toolbar itself, it holds still: it would run away from the pointer.
  const own = state.scrubbing && bar.current?.contains(document.activeElement);
  if (!own || !held.current) held.current = { top: place.top, left: place.left };
  const position = held.current;
  const computed = state.computed?.id === id ? state.computed.styles : {};

  if (state.editing !== null)
    return state.editing === id ? (
      <div
        ref={bar}
        className="floatbar floatbar-hint"
        style={position}
        data-side={place.side}
        data-testid="edit-hint"
      >
        {/* Pressing must not take the focus out of the page: leaving the text saves it. */}
        {state.editMode === "multi" && (
          <button
            type="button"
            className="hint-action"
            title={t("action.editing.break.hint")}
            data-testid="edit-break"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => bridge.post({ type: "textEditAction", action: "break" })}
          >
            <CornerDownLeft size={12} /> {t("action.editing.break")}
          </button>
        )}
        <button
          type="button"
          className="hint-action"
          title={t("action.editing.cancel.hint")}
          data-testid="edit-cancel"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => bridge.post({ type: "textEditAction", action: "cancel" })}
        >
          <X size={12} /> {t("action.editing.cancel")}
        </button>
        <button
          type="button"
          className="hint-action"
          data-primary
          title={t(
            state.editMode === "multi" ? "action.editing.done.hint" : "action.editing.done.single",
          )}
          data-testid="edit-done"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => bridge.post({ type: "textEditAction", action: "commit" })}
        >
          <Check size={12} /> {t("action.editing.done")}
        </button>
      </div>
    ) : null;

  return (
    <div
      ref={bar}
      className="floatbar"
      style={position}
      // Out of the way while the Inspector is changing something on the page.
      data-quiet={(state.scrubbing && !own) || undefined}
      data-side={place.side}
      data-testid="floating-toolbar"
      role="toolbar"
    >
      <IconButton
        label={t("ai.ask.about")}
        size="sm"
        className="floatbar-ai"
        onClick={() => askAi([id])}
        data-testid="tb-ai"
      >
        <Sparkles size={13} />
      </IconButton>
      <span className="floatbar-sep" />
      {info.text && (
        <>
          <IconButton
            label={t("action.edit")}
            size="sm"
            onClick={() => editText(id)}
            data-testid="tb-edit"
          >
            <Pencil size={13} />
          </IconButton>
          {design && (
            <>
              <FontPicker />
              <TextSize />
              <TextMenu />
              <span className="floatbar-sep" />
            </>
          )}
        </>
      )}
      {design && info.colors && (
        <>
          <Swatch
            label={t("action.fill")}
            caption={t("action.fill.short")}
            property="background-color"
            testId="tb-fill"
          />
          {(info.text || info.instance) && (
            <Swatch
              label={t("action.color")}
              caption={t("action.color.short")}
              property="color"
              testId="tb-color"
            />
          )}
          <span className="floatbar-sep" />
        </>
      )}
      {(design ? info.text || info.tag === "a" : info.href !== "") && (
        <Popover
          trigger={
            <IconButton
              label={t("action.link")}
              size="sm"
              active={info.href !== ""}
              data-testid="tb-link"
            >
              <LinkIcon size={13} />
            </IconButton>
          }
        >
          <div className="form-pop">
            <span className="ui-micro">href</span>
            <Input
              mono
              value={info.href}
              placeholder={t("action.link.placeholder")}
              onCommit={(value) => setLink(id, value)}
              data-testid="tb-href"
            />
          </div>
        </Popover>
      )}
      {info.tag === "img" && (
        <Popover
          trigger={
            <IconButton label={t("canvas.replace")} size="sm" data-testid="tb-image">
              <ImageIcon size={13} />
            </IconButton>
          }
        >
          <div className="form-pop">
            <span className="ui-micro">src</span>
            <Input
              mono
              value={info.src}
              onCommit={(value) => setContent(id, { src: value })}
              data-testid="tb-src"
            />
            <span className="ui-micro">{t("action.alt")}</span>
            <Input
              value={info.alt}
              onCommit={(value) => setContent(id, { alt: value })}
              data-testid="tb-alt"
            />
            <ImageUpload id={id} />
          </div>
        </Popover>
      )}
      {design && !info.isRoot && <ShapeMenu id={id} picture={info.tag === "img"} />}
      {design && !info.isRoot && <MotionMenu />}
      {design && info.container && (
        <>
          <Segmented
            ariaLabel={t("canvas.direction")}
            size="sm"
            value={
              (computed.display ?? "").includes("flex")
                ? (computed["flex-direction"] ?? "row").replace("-reverse", "")
                : ""
            }
            options={[
              { value: "row", label: t("canvas.row") },
              { value: "column", label: t("canvas.column") },
            ]}
            onChange={(value) => setStyle(id, { display: "flex", "flex-direction": value })}
          />
          <IconButton
            label={t("canvas.addChild")}
            size="sm"
            onClick={() => addChildTo(id)}
            data-testid="tb-add-child"
          >
            <Plus size={13} />
          </IconButton>
          <span className="floatbar-sep" />
        </>
      )}
      <IconButton
        label={t("action.selectParent")}
        size="sm"
        disabled={info.isRoot}
        onClick={selectParent}
        data-testid="tb-parent"
      >
        <CornerLeftUp size={13} />
      </IconButton>
      {design && (
        <>
          {!info.isRoot && (free || info.inFree) && <AlignMenu id={id} />}
          <IconButton
            label={t("action.duplicate")}
            size="sm"
            disabled={info.isRoot}
            onClick={duplicateSelection}
            data-testid="tb-duplicate"
          >
            <Copy size={13} />
          </IconButton>
          <IconButton
            label={t("action.delete")}
            size="sm"
            disabled={info.isRoot}
            onClick={removeSelection}
            data-testid="tb-delete"
          >
            <Trash2 size={13} />
          </IconButton>
        </>
      )}
      <IconButton
        label={t("canvas.more")}
        size="sm"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          ui.set({ contextMenu: { id, x: box.left, y: box.bottom + 4 } });
        }}
        data-testid="tb-more"
      >
        <MoreHorizontal size={13} />
      </IconButton>
    </div>
  );
}
