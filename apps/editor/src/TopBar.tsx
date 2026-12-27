import { Button, IconButton, Input, Popover, Segmented, Select } from "@pagestead/ui";
import {
  ChartColumn,
  Code,
  Command,
  FilePlus2,
  Maximize2,
  Minus,
  Monitor,
  Plus,
  Redo2,
  Settings,
  Smartphone,
  Sparkles,
  Tablet,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { askAi } from "./App.tsx";
import { AccountMenu } from "./access/AccountMenu.tsx";
import { useCan } from "./access/access.ts";
import { openCode } from "./code/state.ts";
import { pageName } from "./content/page-name.ts";
import { closeContent, openContent, useContentUi } from "./content/state.ts";
import { DraftsButton } from "./drafts/DraftsButton.tsx";
import { hasEngine } from "./engine.ts";
import { t } from "./i18n.ts";
import { openInsights } from "./insights/state.ts";
import { openNewSite } from "./NewSite.tsx";
import { SaveVersion } from "./SaveVersion.tsx";
import { openSiteSettings } from "./SiteSettings.tsx";
import { dispatch, redo, setBreakpoint, setPage, ui, undo, useDoc, useUi } from "./session.ts";
import { ShellActions } from "./shell/ShellActions.tsx";
import { frameWidth } from "./style-origin.ts";

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

function NewPage() {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("/");
  const [title, setTitle] = useState("");
  const create = () => {
    const clean = path.startsWith("/") ? path : `/${path}`;
    const result = dispatch("page.create", { path: clean, title: title || "Untitled" });
    if (result && typeof result === "object" && !Array.isArray(result)) {
      setPage(String(result.pageId));
      setOpen(false);
      setPath("/");
      setTitle("");
    }
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      trigger={
        <Button size="sm" variant="ghost" title={t("top.newPage")} data-testid="new-page">
          <Plus size={13} /> <span className="top-label">{t("top.newPage")}</span>
        </Button>
      }
    >
      <form
        className="form-pop"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <label className="ui-micro" htmlFor="new-page-path">
          {t("top.newPage.path")}
        </label>
        <Input
          id="new-page-path"
          mono
          value={path}
          onChange={setPath}
          data-testid="new-page-path"
        />
        <label className="ui-micro" htmlFor="new-page-title">
          {t("top.newPage.title")}
        </label>
        <Input id="new-page-title" value={title} onChange={setTitle} data-testid="new-page-title" />
        <Button type="submit" variant="primary" size="sm" data-testid="new-page-create">
          {t("top.newPage.create")}
        </Button>
      </form>
    </Popover>
  );
}

function bpIcon(width: number) {
  if (width >= 1000) return <Monitor size={14} />;
  if (width >= 600) return <Tablet size={14} />;
  return <Smartphone size={14} />;
}

export function TopBar() {
  const pages = useDoc((doc) =>
    Object.values(doc.pages)
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .map((page) => `${page.id}\n${pageName(doc, page)}\n${page.path}`),
  );
  const breakpoints = useDoc((doc) =>
    Object.values(doc.breakpoints)
      .map((bp) => ({ id: bp.id, label: bp.label, width: frameWidth(doc, bp.id) }))
      .sort((a, b) => b.width - a.width)
      .map((bp) => `${bp.id}\n${bp.label}\n${bp.width}`),
  );
  const state = useUi((s) => ({
    // While a component is edited, the page it was opened from.
    pageId: s.returnPageId ?? s.pageId,
    breakpointId: s.breakpointId,
    zoom: s.zoom,
    fit: s.fit,
    connection: s.connection,
    pending: s.pending,
    canUndo: s.canUndo,
    canRedo: s.canRedo,
  }));
  const step = (direction: 1 | -1) => {
    const next =
      direction > 0
        ? ZOOMS.find((z) => z > state.zoom + 0.001)
        : [...ZOOMS].reverse().find((z) => z < state.zoom - 0.001);
    if (next) ui.set({ zoom: next, fit: false });
  };
  const saving = state.pending > 0;
  const inContent = useContentUi((s) => s.open);
  const design = useCan("design.write");
  const write = useCan("content.write");
  const admin = useCan("admin");
  const coder = useCan("code.write");
  return (
    <header className="topbar">
      <div className="brand" aria-hidden="true">
        <svg viewBox="0 0 28 28" width="20" height="20" aria-hidden="true">
          <path
            d="M3 12.2 14 2.5l11 9.7V23a2.5 2.5 0 0 1-2.5 2.5h-17A2.5 2.5 0 0 1 3 23z"
            fill="var(--ui-text)"
          />
          <path
            d="M8.5 15h11M8.5 19.5h6"
            stroke="var(--ui-bg-1)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="18.6" cy="19.5" r="1.7" fill="var(--ui-accent)" />
        </svg>
      </div>
      <Segmented
        ariaLabel={t("view.label")}
        value={inContent ? "content" : "design"}
        onChange={(view) => (view === "content" ? openContent() : closeContent())}
        options={[
          { value: "design", label: t(design ? "view.design" : "access.view.page") },
          { value: "content", label: t("view.content") },
        ]}
      />
      {!inContent && (
        <>
          <Select
            ariaLabel={t("top.page")}
            size="sm"
            value={state.pageId}
            onChange={setPage}
            data-testid="page-select"
            options={pages.map((entry) => {
              const [id, title, path] = entry.split("\n");
              return { value: id!, label: `${title}  ${path}` };
            })}
          />
          {design && <NewPage />}
        </>
      )}
      <span className="topbar-spacer" />
      {!inContent && (
        <>
          <Segmented
            ariaLabel={t("top.breakpoint")}
            value={state.breakpointId}
            onChange={setBreakpoint}
            options={breakpoints.map((entry) => {
              const [id, label, width] = entry.split("\n");
              return {
                value: id!,
                label: `${label} · ${width}px`,
                title: `${label} · ${width}px`,
                icon: bpIcon(Number(width)),
              };
            })}
          />
          <div className="zoom">
            <IconButton label={t("top.zoomOut")} size="sm" onClick={() => step(-1)}>
              <Minus size={13} />
            </IconButton>
            <span className="zoom-value" data-testid="zoom-value">
              {Math.round(state.zoom * 100)}%
            </span>
            <IconButton label={t("top.zoomIn")} size="sm" onClick={() => step(1)}>
              <Plus size={13} />
            </IconButton>
            <IconButton
              label={t("top.fit")}
              size="sm"
              active={state.fit}
              onClick={() => ui.set({ fit: true })}
              data-testid="zoom-fit"
            >
              <Maximize2 size={13} />
            </IconButton>
          </div>
        </>
      )}
      <span className="topbar-spacer" />
      <button type="button" className="ai-ask-top" onClick={() => askAi()} data-testid="ask-ai">
        <Sparkles size={13} /> {t("ai.ask")}
      </button>
      <DraftsButton />
      {coder && hasEngine() && (
        <Button
          size="sm"
          variant="ghost"
          onClick={openCode}
          title={t("code.open")}
          data-testid="open-code"
        >
          <Code size={13} /> <span className="top-label">{t("code.open")}</span>
        </Button>
      )}
      <ShellActions />
      <IconButton
        label={t("top.undo")}
        shortcut="Ctrl+Z"
        onClick={undo}
        disabled={!state.canUndo}
        data-testid="undo"
      >
        <Undo2 size={15} />
      </IconButton>
      <IconButton
        label={t("top.redo")}
        shortcut="Ctrl+Shift+Z"
        onClick={redo}
        disabled={!state.canRedo}
        data-testid="redo"
      >
        <Redo2 size={15} />
      </IconButton>
      <IconButton
        label={t("top.palette")}
        shortcut="Ctrl+K"
        onClick={() => ui.set({ paletteOpen: true })}
        data-testid="open-palette"
      >
        <Command size={15} />
      </IconButton>
      {hasEngine() && (
        <IconButton
          label={t("insights.open")}
          onClick={() => openInsights()}
          data-testid="open-insights"
        >
          <ChartColumn size={15} />
        </IconButton>
      )}
      {admin && (
        <>
          <IconButton label={t("newSite.open")} onClick={openNewSite} data-testid="open-new-site">
            <FilePlus2 size={15} />
          </IconButton>
          <IconButton
            label={t("settings.open")}
            onClick={openSiteSettings}
            data-testid="open-settings"
          >
            <Settings size={15} />
          </IconButton>
        </>
      )}
      <AccountMenu />
      {write && <SaveVersion />}
      <span
        className="conn"
        data-state={saving ? "saving" : state.connection}
        data-testid="connection"
        role="status"
      >
        <span className="conn-dot" />
        <span className="top-conn">
          {saving ? t("conn.saving") : t(`conn.${state.connection}`)}
        </span>
      </span>
    </header>
  );
}
