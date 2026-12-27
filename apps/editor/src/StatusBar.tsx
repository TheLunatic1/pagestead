import { nodeLabel } from "@pagestead/canvas-protocol";
import { Menu, type MenuItem } from "@pagestead/ui";
import { ChevronRight, Keyboard, Moon, Sun } from "lucide-react";
import { t } from "./i18n.ts";
import { select, setBreakpoint, setHover, ui, useDoc, useUi } from "./session.ts";
import { openDialog, toggleTheme, useShell } from "./shell/shell.ts";
import { ZOOM_STEPS } from "./shell/stage-math.ts";

/** The primary selection and its ancestors, outermost first: click one to select it. */
function Breadcrumb() {
  const id = useUi((s) => s.selection[0]);
  const trail = useDoc((doc) => {
    const out: string[] = [];
    let current = id ? doc.nodes[id] : undefined;
    // The depth guard covers a parent chain that does not end, which validation forbids.
    for (let depth = 0; current && depth < 200; depth++) {
      out.unshift(`${current.id}\n${nodeLabel(doc, current.id)}`);
      current = current.parentId ? doc.nodes[current.parentId] : undefined;
    }
    return out;
  });
  if (trail.length === 0) return null;
  return (
    <nav className="crumbs" aria-label={t("status.path")} data-testid="breadcrumb">
      {trail.map((entry, index) => {
        const [nodeId = "", label = ""] = entry.split("\n");
        const last = index === trail.length - 1;
        return (
          <span key={nodeId} className="crumb-part">
            {index > 0 && <ChevronRight size={10} aria-hidden="true" />}
            <button
              type="button"
              className="crumb"
              aria-current={last ? "true" : undefined}
              onClick={() => select([nodeId])}
              onPointerEnter={() => setHover(nodeId)}
              onPointerLeave={() => setHover(null)}
              data-testid="crumb"
            >
              {label}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

export function StatusBar() {
  const nodes = useDoc((doc) => Object.keys(doc.nodes).length);
  const breakpoints = useDoc((doc) =>
    Object.values(doc.breakpoints).map((bp) => `${bp.id}\n${bp.label}`),
  );
  const state = useUi((s) => ({
    pending: s.pending,
    fps: s.fps,
    frameMs: s.frameMs,
    dragging: s.dragging,
    selection: s.selection.length,
    dropLabel: s.dropLabel,
    connection: s.connection,
    breakpointId: s.breakpointId,
    zoom: s.zoom,
    fit: s.fit,
  }));
  const theme = useShell((s) => s.theme);
  const breakpointLabel =
    breakpoints.find((entry) => entry.startsWith(`${state.breakpointId}\n`))?.split("\n")[1] ??
    state.breakpointId;
  const sync =
    state.connection === "offline" || state.connection === "connecting"
      ? state.connection
      : state.pending > 0
        ? "saving"
        : state.connection === "demo"
          ? "demo"
          : "saved";
  const breakpointItems: MenuItem[] = breakpoints.map((entry) => {
    const [id = "", label = ""] = entry.split("\n");
    return { id, label, onSelect: () => setBreakpoint(id) };
  });
  const zoomItems: MenuItem[] = [
    { id: "fit", label: t("status.zoom.fit"), onSelect: () => ui.set({ fit: true }) },
    { type: "separator" },
    ...ZOOM_STEPS.map(
      (stop): MenuItem => ({
        id: `zoom-${stop}`,
        label: `${Math.round(stop * 100)}%`,
        onSelect: () => ui.set({ zoom: stop, fit: false }),
      }),
    ),
  ];
  return (
    <footer className="statusbar" data-testid="statusbar">
      <Breadcrumb />
      <span className="stat">
        <b data-testid="stat-nodes">{nodes}</b> {t("status.nodes")}
      </span>
      <span className="stat">
        <b data-testid="stat-pending">{state.pending}</b> {t("status.pending")}
      </span>
      <span className="stat">
        <b>{state.selection}</b> {t("status.selection")}
      </span>
      {state.dragging && state.fps !== null && (
        <span className="stat" data-testid="stat-fps">
          <b>{state.fps}</b> {t("status.fps")}
          {state.frameMs !== null && (
            <span className="stat-dim"> {state.frameMs.toFixed(1)} ms</span>
          )}
        </span>
      )}
      {state.dropLabel && (
        <span className="stat stat-accent">{t("status.drop", { target: state.dropLabel })}</span>
      )}
      <span className="status-spacer" />
      <span className="stat status-sync" data-state={sync} role="status" data-testid="status-sync">
        <span className="status-dot" />
        {t(`status.sync.${sync}`)}
      </span>
      <Menu
        align="end"
        items={breakpointItems}
        trigger={
          <button
            type="button"
            className="status-button"
            title={t("status.breakpoint", { label: breakpointLabel })}
            data-testid="status-breakpoint"
          >
            {breakpointLabel}
          </button>
        }
      />
      <Menu
        align="end"
        items={zoomItems}
        trigger={
          <button
            type="button"
            className="status-button"
            title={t("status.zoom")}
            data-testid="status-zoom"
          >
            {Math.round(state.zoom * 100)}%
          </button>
        }
      />
      <button
        type="button"
        className="status-button status-icon"
        title={t(theme === "dark" ? "view.theme.light" : "view.theme.dark")}
        aria-label={t(theme === "dark" ? "view.theme.light" : "view.theme.dark")}
        onClick={toggleTheme}
        data-testid="theme-toggle"
      >
        {theme === "dark" ? <Sun size={12} /> : <Moon size={12} />}
      </button>
      <button
        type="button"
        className="status-button status-icon"
        title={t("view.shortcuts")}
        aria-label={t("view.shortcuts")}
        onClick={() => openDialog({ kind: "shortcuts" })}
        data-testid="shortcuts-open"
      >
        <Keyboard size={12} />
      </button>
    </footer>
  );
}
