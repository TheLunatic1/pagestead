import { acceptsChildren, isFree, isTextEditable } from "@pagestead/canvas-protocol";
import { componentOf, isLeafKind } from "@pagestead/doc";
import { ContextMenu, type MenuItem } from "@pagestead/ui";
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Component,
  Copy,
  CopyPlus,
  CornerLeftUp,
  Group,
  LibraryBig,
  Move,
  Pencil,
  Plus,
  Redo2,
  Ruler,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Ungroup,
  Unlink,
} from "lucide-react";
import { useEffect } from "react";
import { askAi } from "./App.tsx";
import { can } from "./access/access.ts";
import {
  actionIds,
  addChildTo,
  canUnwrap,
  canvasState,
  copySelection,
  cutSelection,
  moveSelectionBy,
  pasteClipboard,
  startCanvasActions,
  toggleFree,
  toggleMeasure,
  unwrapSelection,
  useCanvasState,
  wrapSelection,
} from "./canvas-actions.ts";
import {
  canSaveAsComponent,
  detachInstance,
  instanceAt,
  saveAsComponent,
} from "./components/actions.ts";
import { t } from "./i18n.ts";
import {
  duplicateSelection,
  editComponent,
  editText,
  getDoc,
  getDropContext,
  redo,
  removeSelection,
  selectParent,
  ui,
  undo,
  useUi,
} from "./session.ts";

/** What the clicked node can do as, or become of, a component. */
function componentActions(id: string | null, single: boolean): MenuItem[] {
  const doc = getDoc();
  const instanceId = instanceAt(doc, id ?? undefined);
  const component = instanceId ? componentOf(doc, doc.nodes[instanceId]) : undefined;
  if (instanceId && component)
    return [
      {
        id: "edit-component",
        label: t("action.editComponent"),
        icon: <Component size={13} />,
        onSelect: () => editComponent(component.id),
      },
      {
        id: "detach",
        label: t("action.detach"),
        icon: <Unlink size={13} />,
        disabled: !single,
        onSelect: () => detachInstance(instanceId),
      },
    ];
  return [
    {
      id: "save-component",
      label: t("action.saveComponent"),
      icon: <Component size={13} />,
      disabled: !single || !canSaveAsComponent(doc, id ?? undefined),
      onSelect: () => {
        if (id) saveAsComponent(id);
      },
    },
  ];
}

function historyActions(history: { canUndo: boolean; canRedo: boolean }): MenuItem[] {
  return [
    {
      id: "undo",
      label: t("top.undo"),
      icon: <Undo2 size={13} />,
      shortcut: "Ctrl+Z",
      disabled: !history.canUndo,
      onSelect: undo,
    },
    {
      id: "redo",
      label: t("top.redo"),
      icon: <Redo2 size={13} />,
      shortcut: "Ctrl+Shift+Z",
      disabled: !history.canRedo,
      onSelect: redo,
    },
  ];
}

/**
 * The actions of the selection; the right-click menu shows all of them and the toolbar's
 * "more" button opens the same list. `id` is the node that was clicked: with several
 * nodes selected, what acts on a selection acts on all of them.
 */
export function elementActions(
  id: string | null,
  history: { canUndo: boolean; canRedo: boolean },
): MenuItem[] {
  const doc = getDoc();
  const node = id ? doc.nodes[id] : undefined;
  const isRoot = !node || node.parentId === null;
  const none = actionIds().length === 0;
  const single = ui.get().selection.length <= 1;
  const container = !!id && !!node && acceptsChildren(doc, id, getDropContext());
  const items: MenuItem[] = [];
  if (id && single && can("content.write") && isTextEditable(doc, id))
    items.push(
      {
        id: "edit",
        label: t("action.edit"),
        icon: <Pencil size={13} />,
        shortcut: "Enter",
        onSelect: () => editText(id),
      },
      { type: "separator" },
    );
  if (!can("design.write")) {
    items.push(
      {
        id: "parent",
        label: t("action.selectParent"),
        icon: <CornerLeftUp size={13} />,
        shortcut: "Esc",
        disabled: isRoot,
        onSelect: selectParent,
      },
      { type: "separator" },
      ...historyActions(history),
    );
    return items;
  }
  items.push(
    {
      id: "cut",
      label: t("canvas.cut"),
      icon: <Scissors size={13} />,
      shortcut: "Ctrl+X",
      disabled: none,
      onSelect: () => void cutSelection(),
    },
    {
      id: "copy",
      label: t("canvas.copy"),
      icon: <Copy size={13} />,
      shortcut: "Ctrl+C",
      disabled: none,
      onSelect: () => void copySelection(),
    },
    {
      id: "paste",
      label: t("canvas.paste"),
      icon: <ClipboardPaste size={13} />,
      shortcut: "Ctrl+V",
      onSelect: () => void pasteClipboard(),
    },
    {
      id: "duplicate",
      label: t("action.duplicate"),
      icon: <CopyPlus size={13} />,
      shortcut: "Ctrl+D",
      disabled: none,
      onSelect: duplicateSelection,
    },
    {
      id: "delete",
      label: t("action.delete"),
      icon: <Trash2 size={13} />,
      shortcut: "Del",
      danger: true,
      disabled: none,
      onSelect: removeSelection,
    },
    { type: "separator" },
    {
      id: "wrap",
      label: t("canvas.wrap"),
      icon: <Group size={13} />,
      disabled: none,
      onSelect: wrapSelection,
    },
    {
      id: "unwrap",
      label: t("canvas.unwrap"),
      icon: <Ungroup size={13} />,
      disabled: !single || !canUnwrap(doc, id ?? undefined),
      onSelect: unwrapSelection,
    },
    {
      id: "up",
      label: t("action.moveUp"),
      icon: <ArrowUp size={13} />,
      disabled: none,
      onSelect: () => moveSelectionBy(-1),
    },
    {
      id: "down",
      label: t("action.moveDown"),
      icon: <ArrowDown size={13} />,
      disabled: none,
      onSelect: () => moveSelectionBy(1),
    },
    {
      id: "parent",
      label: t("action.selectParent"),
      icon: <CornerLeftUp size={13} />,
      shortcut: "Esc",
      disabled: isRoot,
      onSelect: selectParent,
    },
    { type: "separator" },
  );
  if (id && container && single)
    items.push(
      {
        id: "add-child",
        label: t("canvas.addChild"),
        icon: <Plus size={13} />,
        onSelect: () => addChildTo(id),
      },
      {
        id: "free",
        label: t(isFree(doc, id) ? "canvas.free.off" : "canvas.free.on"),
        icon: <Move size={13} />,
        disabled: isRoot,
        onSelect: () => toggleFree(id),
      },
    );
  items.push(
    {
      id: "ask-ai",
      label: t("ai.ask.about"),
      icon: <Sparkles size={13} />,
      disabled: !id,
      onSelect: () => askAi(single && id ? [id] : ui.get().selection),
    },
    {
      id: "library",
      label: t("library.add"),
      icon: <LibraryBig size={13} />,
      // Text and comments on their own are not building blocks; their element is.
      disabled: isRoot || !single || !node || isLeafKind(node.kind),
      onSelect: () => {
        if (id) ui.set({ dialog: { kind: "library-add", nodeId: id } });
      },
    },
    ...componentActions(id, single),
    {
      id: "measure",
      label: t("canvas.measure"),
      icon: <Ruler size={13} />,
      shortcut: canvasState.get().measure ? "✓" : "Alt",
      onSelect: toggleMeasure,
    },
    { type: "separator" },
    ...historyActions(history),
  );
  return items;
}

export function ContextMenuHost() {
  const menu = useUi((s) => s.contextMenu);
  const history = useUi((s) => ({ canUndo: s.canUndo, canRedo: s.canRedo }));
  // Redraw the check mark when the toggle flips.
  useCanvasState((s) => s.measure);
  useEffect(startCanvasActions, []);
  return (
    <ContextMenu
      open={menu !== null}
      x={menu?.x ?? 0}
      y={menu?.y ?? 0}
      items={menu ? elementActions(menu.id, history) : []}
      onClose={() => ui.set({ contextMenu: null })}
    />
  );
}
