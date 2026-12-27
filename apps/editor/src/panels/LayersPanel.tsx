import { nodeLabel } from "@pagestead/canvas-protocol";
import { isLeafKind } from "@pagestead/doc";
import { IconButton } from "@pagestead/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Component,
  FileText,
  Heading,
  Image as ImageIcon,
  Link as LinkIcon,
  List,
  MessageSquare,
  MessageSquareOff,
  Minus,
  MousePointerClick,
  PanelTop,
  SquareDashed,
  TextCursorInput,
  Type,
} from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ai, mentionNodes, nodeMention, overAi } from "../ai/state.ts";
import { type AutoScroll, autoScroll } from "../auto-scroll.ts";
import { moveNodes } from "../canvas-actions.ts";
import { t } from "../i18n.ts";
import {
  getDoc,
  getDropContext,
  layersDrop,
  rootIdOf,
  select,
  setHover,
  ui,
  useDoc,
  useUi,
} from "../session.ts";
import {
  commentCount,
  flattenTree,
  inlineText,
  type LayerDrop,
  type LayerRow,
  layerDrop,
} from "./layers-tree.ts";

const ROW = 26;
const DRAG_THRESHOLD = 4;
const COMMENTS_KEY = "cms.studio.layers.comments";

function icon(tag: string, kind: string) {
  if (kind === "comment") return <MessageSquare size={12} />;
  if (kind === "text") return <Type size={12} />;
  if (kind === "component") return <Component size={12} />;
  if (kind === "slot") return <SquareDashed size={12} />;
  if (/^h[1-6]$/.test(tag)) return <Heading size={12} />;
  switch (tag) {
    case "body":
      return <FileText size={12} />;
    case "p":
    case "span":
      return <Type size={12} />;
    case "a":
      return <LinkIcon size={12} />;
    case "button":
      return <MousePointerClick size={12} />;
    case "img":
      return <ImageIcon size={12} />;
    case "ul":
    case "ol":
      return <List size={12} />;
    case "hr":
    case "br":
      return <Minus size={12} />;
    case "input":
    case "textarea":
      return <TextCursorInput size={12} />;
    case "section":
    case "header":
    case "footer":
      return <PanelTop size={12} />;
    default:
      return <Box size={12} />;
  }
}

interface RowProps {
  row: LayerRow;
  top: number;
  selected: boolean;
  hovered: boolean;
  comments: boolean;
  drop: LayerDrop["mode"] | null;
  onToggle(id: string): void;
  onPress(id: string, event: React.PointerEvent): void;
}

const Row = memo(function Row(props: RowProps) {
  const { row, top, selected, hovered, comments, drop, onToggle, onPress } = props;
  // One subscription per visible row: an edit elsewhere does not redraw it.
  const info = useDoc((doc) => {
    const node = doc.nodes[row.id];
    if (!node) return null;
    const text = isLeafKind(node.kind) ? node.text : inlineText(doc, row.id, comments);
    return {
      label: nodeLabel(doc, row.id),
      tag: (node.tag ?? "").toLowerCase(),
      kind: node.kind,
      text: (text ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
    };
  });
  if (!info) return null;
  const comment = info.kind === "comment";
  return (
    <div
      role="treeitem"
      tabIndex={-1}
      aria-selected={selected}
      aria-level={row.depth + 1}
      aria-expanded={row.expandable ? row.expanded : undefined}
      className="layer"
      data-kind={info.kind}
      data-selected={selected || undefined}
      data-hovered={hovered || undefined}
      data-drop={drop ?? undefined}
      data-testid="layer-row"
      data-node={row.id}
      style={{ transform: `translateY(${top}px)`, paddingLeft: 6 + row.depth * 14 }}
      onPointerDown={(event) => onPress(row.id, event)}
      // A comment is not on the page: there is nothing there to light up.
      onPointerEnter={() => setHover(comment ? null : row.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!ui.get().selection.includes(row.id)) select([row.id]);
        ui.set({ contextMenu: { id: row.id, x: event.clientX, y: event.clientY } });
      }}
    >
      {row.expandable ? (
        <button
          type="button"
          className="layer-toggle"
          tabIndex={-1}
          aria-label={t(row.expanded ? "layers.collapse" : "layers.expand")}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onToggle(row.id)}
        >
          {row.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      ) : (
        <span className="layer-toggle" />
      )}
      <span className="layer-icon">{icon(info.tag, info.kind)}</span>
      {/* A comment's text is all there is to it; it needs no "Comment" in front. */}
      {(!comment || !info.text) && <span className="layer-label">{info.label}</span>}
      {info.text && <span className="layer-text">{info.text}</span>}
    </div>
  );
});

function storedComments(): boolean {
  try {
    return localStorage.getItem(COMMENTS_KEY) === "1";
  } catch {
    return false;
  }
}

export function LayersPanel() {
  const { pageId, selection, hoverId, addDrag } = useUi((s) => ({
    pageId: s.pageId,
    selection: s.selection,
    hoverId: s.hoverId,
    addDrag: s.addDrag,
  }));
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [comments, setComments] = useState(storedComments);
  // The indicator: for a row being dragged here, or for something dragged in from the Add panel.
  const [drag, setDrag] = useState<{ id: string | null; drop: LayerDrop | null } | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  // The row list depends on structure only; `doc.nodes` identity changes on any node edit,
  // so recompute from it but keep the previous array when the rows are the same.
  const nodes = useDoc((doc) => doc.nodes);
  const rows = useMemo(() => {
    const doc = getDoc();
    const rootId = rootIdOf(doc, pageId);
    return rootId && nodes ? flattenTree(doc, rootId, collapsed, comments) : [];
  }, [nodes, pageId, collapsed, comments]);
  const hiddenComments = useDoc((doc) => (comments ? 0 : commentCount(doc, pageId)));
  // Drag handlers outlive the render that started them: they read the rows from here.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });

  // Selecting on the canvas opens the path to the node and scrolls it into view.
  const primary = selection[0];
  useEffect(() => {
    if (!primary) return;
    const doc = getDoc();
    const ancestors: string[] = [];
    for (let id = doc.nodes[primary]?.parentId; id; id = doc.nodes[id]?.parentId)
      ancestors.push(id);
    setCollapsed((old) => {
      if (!ancestors.some((id) => old.has(id))) return old;
      const next = new Set(old);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [primary]);
  const primaryIndex = primary ? rows.findIndex((row) => row.id === primary) : -1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll only when the selection moves
  useEffect(() => {
    if (primaryIndex >= 0) virtual.scrollToIndex(primaryIndex, { align: "auto" });
  }, [primaryIndex]);

  const toggle = (id: string) =>
    setCollapsed((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleComments = () => {
    const next = !comments;
    setComments(next);
    try {
      localStorage.setItem(COMMENTS_KEY, next ? "1" : "0");
    } catch {
      // The choice then lasts for this visit only.
    }
    // A comment that is no longer listed cannot stay selected.
    if (!next) {
      const doc = getDoc();
      const kept = ui.get().selection.filter((id) => doc.nodes[id]?.kind !== "comment");
      if (kept.length !== ui.get().selection.length) select(kept);
    }
  };

  /**
   * Where a drag at a viewport point lands in the tree. `draggedId` null: something new.
   * `anywhere`: a row dragged past the list's edge still aims at the nearest row.
   * undefined: the point is not over the list.
   */
  const dropAt = (
    x: number,
    y: number,
    draggedId: string | null,
    anywhere: boolean,
  ): LayerDrop | null | undefined => {
    const box = scroller.current?.getBoundingClientRect();
    if (!box) return undefined;
    if (!anywhere && (x < box.left || x > box.right || y < box.top || y > box.bottom))
      return undefined;
    const list = rowsRef.current;
    // Rows are positioned inside the tree element, which scrolls with the list.
    const tree = scroller.current?.querySelector("[role=tree]")?.getBoundingClientRect();
    const offset = y - (tree?.top ?? box.top);
    const index = Math.floor(offset / ROW);
    const over = list[Math.max(0, Math.min(list.length - 1, index))];
    const fraction = Math.max(0, Math.min(1, offset / ROW - index));
    return over ? layerDrop(getDoc(), draggedId, over.id, fraction, getDropContext()) : null;
  };
  const dropAtRef = useRef(dropAt);
  dropAtRef.current = dropAt;

  // One scroller for both kinds of drag: it follows the pointer set by whichever is running.
  const pointer = useRef<{ x: number; y: number; id: string | null } | null>(null);
  const scroll = useRef<AutoScroll | null>(null);
  const retarget = () => {
    const at = pointer.current;
    if (!at) return;
    const drop = dropAtRef.current(at.x, at.y, at.id, at.id !== null);
    setDrag(drop === undefined ? null : { id: at.id, drop });
  };
  const follow = (x: number, y: number, id: string | null) => {
    pointer.current = { x, y, id };
    if (scroller.current) {
      // The list moved under a pointer that did not: aim again.
      scroll.current ??= autoScroll(scroller.current, retarget);
      scroll.current.point(y);
    }
    retarget();
  };
  const release = () => {
    pointer.current = null;
    scroll.current?.stop();
    setDrag(null);
  };

  // Something dragged from the Add panel: show where it would land, and tell the Add
  // panel on release.
  const external = addDrag && !addDrag.overCanvas ? addDrag : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the drag's position only
  useEffect(() => {
    if (!external) {
      if (pointer.current?.id === null) release();
      return;
    }
    const box = scroller.current?.getBoundingClientRect();
    const inside =
      box !== undefined &&
      external.x >= box.left &&
      external.x <= box.right &&
      external.y >= box.top &&
      external.y <= box.bottom;
    if (inside) follow(external.x, external.y, null);
    else if (pointer.current?.id === null) release();
  }, [external?.x, external?.y, external === null]);
  useEffect(() => {
    layersDrop.resolve = (x, y) => {
      const drop = dropAtRef.current(x, y, null, false);
      return drop === undefined ? undefined : (drop?.target ?? null);
    };
    return () => {
      layersDrop.resolve = null;
      scroll.current?.stop();
    };
  }, []);

  const press = (id: string, down: React.PointerEvent) => {
    if (down.button !== 0) return;
    const current = ui.get().selection;
    const list = rowsRef.current;
    const from = list.findIndex((row) => row.id === current[0]);
    const to = list.findIndex((row) => row.id === id);
    // Pressing one of several selected rows keeps them: they may be about to be dragged.
    const kept = current.length > 1 && current.includes(id);
    if (down.ctrlKey || down.metaKey)
      select(current.includes(id) ? current.filter((s) => s !== id) : [...current, id], false);
    else if (down.shiftKey && from >= 0 && to >= 0) {
      // From the primary row to this one, the primary staying first.
      const span = list.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.id);
      select([current[0]!, ...span.filter((s) => s !== current[0])], false);
    } else if (!kept) select([id]);
    const start = { x: down.clientX, y: down.clientY };
    let dragging = false;
    const onMove = (event: PointerEvent) => {
      if (
        !dragging &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD
      )
        return;
      dragging = true;
      const over = overAi(event.clientX, event.clientY);
      ai.set({
        drag: {
          x: event.clientX,
          y: event.clientY,
          over,
          label: nodeMention(getDoc(), id)?.label ?? "",
        },
      });
      if (over) release();
      else follow(event.clientX, event.clientY, id);
    };
    const finish = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("keydown", onKey, true);
      release();
      ai.set({ drag: null });
    };
    const onUp = (event: PointerEvent) => {
      if (dragging && overAi(event.clientX, event.clientY)) {
        finish();
        const all = ui.get().selection;
        mentionNodes(all.includes(id) ? all : [id]);
        return;
      }
      const drop = dragging ? dropAtRef.current(event.clientX, event.clientY, id, true) : null;
      finish();
      const selected = ui.get().selection;
      if (drop) moveNodes(selected.includes(id) ? selected : [id], drop.target);
      else if (!dragging && kept && !down.ctrlKey && !down.metaKey && !down.shiftKey) select([id]);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      finish();
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("keydown", onKey, true);
  };

  return (
    <div className="panel layers-panel" data-testid="layers-panel">
      <div className="layers-head">
        <span className="ui-micro" data-testid="layers-hidden-comments">
          {hiddenComments > 0 ? t("layers.comments.count", { count: hiddenComments }) : ""}
        </span>
        <IconButton
          size="sm"
          label={t(comments ? "layers.comments.hide" : "layers.comments.show")}
          active={comments}
          onClick={toggleComments}
          data-testid="layers-comments"
        >
          {comments ? <MessageSquare size={13} /> : <MessageSquareOff size={13} />}
        </IconButton>
      </div>
      <div
        className="panel-body ui-scroll"
        ref={scroller}
        data-dragging={drag?.id ? true : undefined}
        data-dropping={drag ? true : undefined}
        onPointerLeave={() => setHover(null)}
      >
        {rows.length === 0 && <p className="panel-empty">{t("layers.empty")}</p>}
        <div
          role="tree"
          aria-label={t("panel.layers")}
          style={{ height: virtual.getTotalSize(), position: "relative" }}
        >
          {virtual.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            return (
              <Row
                key={row.id}
                row={row}
                top={item.start}
                selected={selection.includes(row.id)}
                hovered={hoverId === row.id}
                comments={comments}
                drop={drag?.drop?.rowId === row.id ? drag.drop.mode : null}
                onToggle={toggle}
                onPress={press}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
