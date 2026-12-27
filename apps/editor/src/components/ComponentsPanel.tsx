import { instancesOf } from "@pagestead/doc";
import { STARTER_COMPONENTS } from "@pagestead/library";
import type { Document } from "@pagestead/schema";
import { Button, Dialog, IconButton, Menu, type MenuItem } from "@pagestead/ui";
import { MoreHorizontal, PencilRuler, Plus, SquareDashedMousePointer } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, editComponent, getDoc, useDoc, useUi } from "../session.ts";
import { Confirm, Prompt } from "../theme/shared.tsx";
import {
  canSaveAsComponent,
  placeInstance,
  placeStarter,
  removeComponent,
  saveAsComponent,
  startTilePress,
} from "./actions.ts";
import "./components.css";
import { ComponentThumb, StarterThumb } from "./Thumb.tsx";

interface Row {
  id: string;
  name: string;
  uses: number;
  band: boolean;
}

const BANDS = new Set(["section", "header", "footer", "main", "nav", "article"]);

function rowsOf(doc: Document): Row[] {
  return Object.values(doc.components)
    .map((component) => {
      const frame = doc.nodes[component.rootNodeId];
      const root = Object.values(doc.nodes).find(
        (node) => node.parentId === frame?.id && node.kind !== "text" && node.kind !== "comment",
      );
      return {
        id: component.id,
        name: component.name,
        uses: instancesOf(doc, component.id).length,
        band: BANDS.has((root?.tag ?? "").toLowerCase()),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** Whether a search finds a component, of the site or a starter, by its name. */
export function useFindsComponent(query: string): boolean {
  const needle = query.trim().toLowerCase();
  return useDoc(
    (doc) =>
      needle !== "" &&
      [
        ...Object.values(doc.components),
        ...STARTER_COMPONENTS.filter((starter) => !Object.hasOwn(doc.components, starter.id)),
      ].some((entry) => entry.name.toLowerCase().includes(needle)),
  );
}

/** The site's components as tiles: press to place an instance, drag to choose where. */
export function ComponentTiles({ query = "" }: { query?: string }) {
  const rows = JSON.parse(useDoc((doc) => JSON.stringify(rowsOf(doc)))) as Row[];
  const current = useUi((s) => s.pageId);
  const [dialog, setDialog] = useState<{ kind: "rename" | "delete"; id: string } | null>(null);
  const active = dialog ? rows.find((row) => row.id === dialog.id) : undefined;
  const needle = query.trim().toLowerCase();
  const shown = rows.filter((row) => needle === "" || row.name.toLowerCase().includes(needle));
  const starters = STARTER_COMPONENTS.filter(
    (starter) =>
      !rows.some((row) => row.id === starter.id) &&
      (needle === "" || starter.name.toLowerCase().includes(needle)),
  );
  const menu = (row: Row): MenuItem[] => [
    {
      id: "edit",
      label: t("components.edit"),
      onSelect: () => editComponent(row.id),
    },
    {
      id: "rename",
      label: t("components.rename"),
      onSelect: () => setDialog({ kind: "rename", id: row.id }),
    },
    {
      id: "duplicate",
      label: t("components.duplicate"),
      onSelect: () => dispatch("component.duplicate", { id: row.id }),
    },
    { type: "separator" },
    {
      id: "delete",
      label: t("components.delete"),
      danger: true,
      onSelect: () => setDialog({ kind: "delete", id: row.id }),
    },
  ];
  const close = () => setDialog(null);
  return (
    <>
      {shown.length > 0 && (
        <ul className="cmp-list" data-testid="component-list">
          {shown.map((row) => (
            <li
              key={row.id}
              className="cmp-tile"
              data-current={row.id === current || undefined}
              data-testid={`component-${row.id}`}
            >
              <button
                type="button"
                className="cmp-place"
                aria-label={t("components.place", { name: row.name })}
                title={t("components.hint")}
                disabled={row.id === current}
                data-testid={`component-place-${row.id}`}
                onPointerDown={(event) =>
                  startTilePress(
                    { id: `component:${row.id}`, label: row.name, band: row.band },
                    event,
                    (target) => placeInstance(row.id, target),
                  )
                }
              >
                <ComponentThumb id={row.id} />
              </button>
              <div className="cmp-meta">
                <span
                  className="cmp-name"
                  title={row.name}
                  data-testid={`component-name-${row.id}`}
                >
                  {row.name}
                </span>
                <span className="cmp-uses ui-micro" data-testid={`component-uses-${row.id}`}>
                  {row.uses === 0
                    ? t("components.uses.none")
                    : row.uses === 1
                      ? t("components.uses.one")
                      : t("components.uses", { count: row.uses })}
                </span>
                <IconButton
                  size="sm"
                  label={t("components.edit")}
                  data-testid={`component-edit-${row.id}`}
                  onClick={() => editComponent(row.id)}
                >
                  <PencilRuler size={13} />
                </IconButton>
                <Menu
                  align="end"
                  items={menu(row)}
                  trigger={
                    <IconButton
                      size="sm"
                      label={t("components.menu", { name: row.name })}
                      data-testid={`component-menu-${row.id}`}
                    >
                      <MoreHorizontal size={13} />
                    </IconButton>
                  }
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {starters.length > 0 && (
        <>
          <h3 className="ui-panel-title cmp-heading">{t("components.starters")}</h3>
          <p className="cmp-hint">{t("components.starters.hint")}</p>
          <ul className="cmp-list" data-testid="starter-list">
            {starters.map((starter) => (
              <li key={starter.id} className="cmp-tile" data-testid={`starter-${starter.id}`}>
                <button
                  type="button"
                  className="cmp-place"
                  aria-label={t("components.place", { name: starter.name })}
                  title={t("components.hint")}
                  data-testid={`starter-place-${starter.id}`}
                  onPointerDown={(event) =>
                    startTilePress(
                      {
                        id: `starter:${starter.id}`,
                        label: starter.name,
                        band: starter.id === "header",
                      },
                      event,
                      (target) => placeStarter(starter, target),
                    )
                  }
                >
                  <StarterThumb starter={starter} />
                </button>
                <div className="cmp-meta">
                  <span className="cmp-name">{starter.name}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <Prompt
        open={dialog?.kind === "rename" && active !== undefined}
        title={t("components.rename.title", { name: active?.name ?? "" })}
        label={t("components.rename.label")}
        initial={active?.name ?? ""}
        confirm={t("components.rename.confirm")}
        problem={(text) => (text.trim() === "" || text.length > 80 ? "" : null)}
        onClose={close}
        onSubmit={(name) => active && dispatch("component.rename", { id: active.id, name })}
        data-testid="component-rename"
      />
      <Confirm
        open={dialog?.kind === "delete" && active !== undefined && active.uses === 0}
        title={t("components.delete.title", { name: active?.name ?? "" })}
        description={t("components.delete.unused")}
        confirm={t("components.delete.confirm")}
        onClose={close}
        onConfirm={() => active && removeComponent(active.id, "refuse")}
        data-testid="component-delete"
      />
      <Dialog
        open={dialog?.kind === "delete" && active !== undefined && active.uses > 0}
        onClose={close}
        title={t("components.delete.title", { name: active?.name ?? "" })}
        description={
          active?.uses === 1
            ? t("components.delete.used.one")
            : t("components.delete.used", { count: active?.uses ?? 0 })
        }
        data-testid="component-delete-used"
        footer={
          <>
            <Button variant="ghost" onClick={close} data-testid="component-delete-keep">
              {t("components.delete.keep")}
            </Button>
            <Button
              variant="danger"
              data-testid="component-delete-detach"
              onClick={() => {
                if (active) removeComponent(active.id, "detach");
                close();
              }}
            >
              {t("components.delete.detach")}
            </Button>
          </>
        }
      />
    </>
  );
}

/**
 * The components designed for this site: what there is, how much each is used, and the
 * way to make, place, open, rename, copy and delete one.
 */
export function ComponentsPanel() {
  const count = useDoc((doc) => Object.keys(doc.components).length);
  const saveable = useUi((s) => s.selection.length === 1 && s.selection[0]) || undefined;
  const canSave = useDoc((doc) => canSaveAsComponent(doc, saveable));
  const create = () => {
    const result = dispatch("component.create", { name: t("components.new.name") });
    const id = (result as { id?: unknown } | undefined)?.id;
    if (typeof id === "string" && getDoc().components[id]) editComponent(id);
  };
  return (
    <div className="panel components-panel" data-testid="components-panel">
      <div className="panel-head cmp-head">
        <Button
          size="sm"
          variant="primary"
          disabled={!canSave}
          title={canSave ? undefined : t("components.save.hint")}
          data-testid="component-save"
          onClick={() => saveable && saveAsComponent(saveable)}
        >
          <SquareDashedMousePointer size={13} />
          {t("components.save")}
        </Button>
        <IconButton label={t("components.new")} data-testid="component-new" onClick={create}>
          <Plus size={14} />
        </IconButton>
      </div>
      <div className="panel-body ui-scroll">
        {count === 0 ? (
          <p className="panel-empty">{t("components.empty")}</p>
        ) : (
          <p className="cmp-hint">{t("components.hint")}</p>
        )}
        <ComponentTiles />
      </div>
    </div>
  );
}
