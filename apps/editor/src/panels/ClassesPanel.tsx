import { classUsage } from "@pagestead/commands";
import { classOrder } from "@pagestead/css";
import { isLeafKind } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { IconButton, Input, Menu, type MenuItem, Select } from "@pagestead/ui";
import { GripVertical, Lock, MoreHorizontal, Plus, X } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, getDoc, notify, select, setPage, ui, useDoc, useUi } from "../session.ts";
import { CLASS_NAME, Confirm, Prompt } from "../theme/shared.tsx";
import "../theme/theme.css";

interface ClassRow {
  id: string;
  name: string;
  count: number;
  /** The class an element puts before this one, which this one can therefore never precede. */
  pinnedAfter: string | null;
}

function rowsOf(doc: Document): ClassRow[] {
  const usage = classUsage(doc);
  const pins = new Map<string, string>();
  for (const node of Object.values(doc.nodes))
    for (let i = 1; i < node.classes.length; i++)
      if (!pins.has(node.classes[i]!)) pins.set(node.classes[i]!, node.classes[i - 1]!);
  return classOrder(doc).map((id) => ({
    id,
    name: doc.styleSources[id]!.name,
    count: usage.get(id)?.length ?? 0,
    pinnedAfter: doc.styleSources[pins.get(id) ?? ""]?.name ?? null,
  }));
}

const DRAG_TYPE = "application/x-cms-class";
const CHIP_TYPE = "application/x-cms-class-chip";

/** Select every element that uses a class; on another page if this one has none. */
function selectUsers(id: string): void {
  const doc = getDoc();
  const users = (classUsage(doc).get(id) ?? []).filter((nodeId) => doc.nodes[nodeId]);
  if (users.length === 0) return;
  const here = users.filter((nodeId) => doc.nodes[nodeId]!.pageId === ui.get().pageId);
  if (here.length > 0) {
    select(here);
    return;
  }
  const pageId = doc.nodes[users[0]!]!.pageId;
  const there = users.filter((nodeId) => doc.nodes[nodeId]!.pageId === pageId);
  setPage(pageId);
  select(there);
  notify(
    t("classes.select.other", {
      page: doc.pages[pageId]?.title ?? doc.components[pageId]?.name ?? pageId,
      count: there.length,
    }),
  );
}

/** Move a class and say so when an element's own order kept it from landing where it was put. */
function reorder(id: string, beforeId: string | null): void {
  if (dispatch("class.reorder", { id, beforeId }) === undefined) return;
  const doc = getDoc();
  const order = classOrder(doc);
  const at = order.indexOf(id);
  const landed = beforeId === null ? at === order.length - 1 : order[at + 1] === beforeId;
  if (landed) return;
  const row = rowsOf(doc).find((entry) => entry.id === id);
  if (row?.pinnedAfter)
    notify(t("classes.moved.pinned", { name: row.name, before: row.pinnedAfter }));
}

function ElementClasses() {
  const nodeId = useUi((state) => state.selection[0] ?? null);
  const classes = useDoc((doc) => {
    const node = nodeId ? doc.nodes[nodeId] : undefined;
    if (!node || isLeafKind(node.kind)) return null;
    return node.classes.map((id) => `${id}\n${doc.styleSources[id]?.name ?? id}`);
  });
  const all = useDoc((doc) => classOrder(doc).map((id) => `${id}\n${doc.styleSources[id]!.name}`));
  const [dropAt, setDropAt] = useState<number | null>(null);
  if (nodeId === null || classes === null)
    return <p className="theme-hint">{t("classes.element.none")}</p>;
  const ids = classes.map((entry) => entry.split("\n")[0]!);
  const set = (next: string[]) => dispatch("node.setClasses", { id: nodeId, classes: next });
  const move = (id: string, index: number) => {
    const rest = ids.filter((entry) => entry !== id);
    const from = ids.indexOf(id);
    rest.splice(from < index ? index - 1 : index, 0, id);
    if (rest.join() !== ids.join()) set(rest);
  };
  const free = all.filter((entry) => !ids.includes(entry.split("\n")[0]!));
  return (
    <div className="class-element" data-testid="element-classes">
      {classes.length === 0 ? (
        <p className="theme-hint">{t("classes.element.empty")}</p>
      ) : (
        <>
          <ul
            className="class-chips"
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(CHIP_TYPE)) return;
              event.preventDefault();
              if (event.target === event.currentTarget) setDropAt(ids.length);
            }}
            onDrop={(event) => {
              const id = event.dataTransfer.getData(CHIP_TYPE);
              setDropAt(null);
              if (id === "") return;
              event.preventDefault();
              move(id, dropAt ?? ids.length);
            }}
          >
            {classes.map((entry, index) => {
              const [id, name] = entry.split("\n") as [string, string];
              return (
                <li
                  key={id}
                  className="class-chip"
                  draggable
                  data-drop={dropAt === index || undefined}
                  data-testid={`element-class-${name}`}
                  title={t("classes.element.drag", { name })}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(CHIP_TYPE, id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDropAt(null)}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(CHIP_TYPE)) return;
                    event.preventDefault();
                    const box = event.currentTarget.getBoundingClientRect();
                    setDropAt(event.clientX < box.left + box.width / 2 ? index : index + 1);
                  }}
                >
                  <span>.{name}</span>
                  <button
                    type="button"
                    aria-label={t("classes.element.remove", { name })}
                    onClick={() => set(ids.filter((other) => other !== id))}
                  >
                    <X size={10} />
                  </button>
                </li>
              );
            })}
          </ul>
          {classes.length > 1 && <p className="ui-micro">{t("classes.element.hint")}</p>}
        </>
      )}
      {free.length > 0 && (
        <Select
          size="sm"
          ariaLabel={t("classes.element.add")}
          placeholder={t("classes.element.add")}
          value=""
          data-testid="element-class-add"
          options={free.map((entry) => {
            const [id, name] = entry.split("\n") as [string, string];
            return { value: id, label: `.${name}` };
          })}
          onChange={(id) => set([...ids, id])}
        />
      )}
    </div>
  );
}

type DialogState = { kind: "rename" | "delete"; id: string } | null;

export function ClassesPanel() {
  const rows = useDoc((doc) => JSON.stringify(rowsOf(doc)));
  const list = JSON.parse(rows) as ClassRow[];
  const [name, setName] = useState("");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const active = dialog ? list.find((row) => row.id === dialog.id) : undefined;
  const taken = (text: string, exceptId?: string) =>
    list.some((row) => row.name === text && row.id !== exceptId);
  const ready = CLASS_NAME.test(name) && !taken(name);
  const create = () => {
    if (!ready) return;
    if (dispatch("class.create", { name }) !== undefined) setName("");
  };
  const menu = (row: ClassRow): MenuItem[] => [
    {
      id: "rename",
      label: t("classes.rename"),
      onSelect: () => setDialog({ kind: "rename", id: row.id }),
    },
    {
      id: "duplicate",
      label: t("classes.duplicate"),
      onSelect: () => dispatch("class.duplicate", { id: row.id }),
    },
    {
      id: "select",
      label: t("classes.select", { count: row.count }),
      disabled: row.count === 0,
      onSelect: () => selectUsers(row.id),
    },
    { type: "separator" },
    {
      id: "delete",
      label: t("classes.delete"),
      danger: true,
      onSelect: () => setDialog({ kind: "delete", id: row.id }),
    },
  ];
  return (
    <div className="panel classes-panel" data-testid="classes-panel">
      <div className="panel-head">
        <form
          className="class-new"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <Input
            mono
            prefix="."
            value={name}
            onChange={setName}
            placeholder={t("classes.new")}
            aria-label={t("classes.new")}
            invalid={name !== "" && !ready}
            title={name !== "" && !CLASS_NAME.test(name) ? t("classes.name.invalid") : undefined}
            data-testid="class-new-name"
          />
          <IconButton
            type="submit"
            label={t("classes.create")}
            disabled={!ready}
            data-testid="class-create"
          >
            <Plus size={14} />
          </IconButton>
        </form>
      </div>
      <div className="panel-body ui-scroll">
        {list.length === 0 ? (
          <p className="panel-empty">{t("classes.empty")}</p>
        ) : (
          <>
            <p className="theme-hint">{t("classes.hint")}</p>
            <ol
              className="class-list"
              data-testid="class-list"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault();
              }}
              onDrop={(event) => {
                const id = event.dataTransfer.getData(DRAG_TYPE);
                setDropId(null);
                if (id === "" || event.defaultPrevented) return;
                event.preventDefault();
                reorder(id, null);
              }}
            >
              {list.map((row) => (
                <li
                  key={row.id}
                  className="class-row"
                  data-drop={dropId === row.id || undefined}
                  data-testid={`class-row-${row.name}`}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                    event.preventDefault();
                    setDropId(row.id);
                  }}
                  onDrop={(event) => {
                    const id = event.dataTransfer.getData(DRAG_TYPE);
                    setDropId(null);
                    if (id === "") return;
                    event.preventDefault();
                    if (id !== row.id) reorder(id, row.id);
                  }}
                >
                  <span
                    className="theme-grip"
                    draggable
                    role="img"
                    aria-label={t("classes.drag", { name: row.name })}
                    title={t("classes.drag", { name: row.name })}
                    data-testid={`class-grip-${row.name}`}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, row.id);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setDropId(null)}
                  >
                    <GripVertical size={12} />
                  </span>
                  <button
                    type="button"
                    className="class-name"
                    disabled={row.count === 0}
                    title={t("classes.select", { count: row.count })}
                    onClick={() => selectUsers(row.id)}
                    data-testid={`class-select-${row.name}`}
                  >
                    .{row.name}
                  </button>
                  {row.pinnedAfter !== null && (
                    <span
                      className="class-pin"
                      role="img"
                      aria-label={t("classes.pinned", { name: row.name, before: row.pinnedAfter })}
                      title={t("classes.pinned", { name: row.name, before: row.pinnedAfter })}
                    >
                      <Lock size={10} />
                    </span>
                  )}
                  <span className="class-count ui-micro" data-testid={`class-count-${row.name}`}>
                    {row.count === 0
                      ? t("classes.usage.none")
                      : t("classes.usage", { count: row.count })}
                  </span>
                  <Menu
                    align="end"
                    items={menu(row)}
                    trigger={
                      <IconButton
                        size="sm"
                        label={t("classes.menu", { name: row.name })}
                        data-testid={`class-menu-${row.name}`}
                      >
                        <MoreHorizontal size={13} />
                      </IconButton>
                    }
                  />
                </li>
              ))}
            </ol>
          </>
        )}
        <h3 className="ui-panel-title class-element-title">{t("classes.element")}</h3>
        <ElementClasses />
      </div>
      <Prompt
        open={dialog?.kind === "rename" && active !== undefined}
        title={t("classes.rename.title", { name: active?.name ?? "" })}
        label={t("classes.new")}
        initial={active?.name ?? ""}
        confirm={t("classes.rename.confirm")}
        problem={(text) =>
          !CLASS_NAME.test(text) || taken(text, active?.id) ? t("classes.name.invalid") : null
        }
        onClose={() => setDialog(null)}
        onSubmit={(next) => active && dispatch("class.rename", { id: active.id, name: next })}
        data-testid="class-rename"
      />
      <Confirm
        open={dialog?.kind === "delete" && active !== undefined}
        title={t("classes.delete.title", { name: active?.name ?? "" })}
        description={
          (active?.count ?? 0) === 0
            ? t("classes.delete.unused")
            : t("classes.delete.used", { count: active?.count ?? 0 })
        }
        confirm={
          (active?.count ?? 0) === 0
            ? t("classes.delete.confirm")
            : t("classes.delete.detach", { count: active?.count ?? 0 })
        }
        onClose={() => setDialog(null)}
        onConfirm={() =>
          active &&
          dispatch("class.remove", {
            id: active.id,
            inUse: active.count === 0 ? "refuse" : "detach",
          })
        }
        data-testid="class-delete"
      />
    </div>
  );
}
