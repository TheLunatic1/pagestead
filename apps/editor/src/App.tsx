import { TooltipProvider } from "@pagestead/ui";
import {
  type DockviewApi,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  themeDark,
} from "dockview-react";
import { useEffect, useState } from "react";
import { can, useCan } from "./access/access.ts";
import { ContentInspector } from "./access/ContentInspector.tsx";
import { AiDragGhost, AiPanel } from "./ai/AiPanel.tsx";
import { mentionNodes } from "./ai/state.ts";
import { CommandPalette } from "./CommandPalette.tsx";
import { ContextMenuHost } from "./ContextMenuHost.tsx";
import { CodeScreen } from "./code/CodeScreen.tsx";
import { ComponentsPanel } from "./components/ComponentsPanel.tsx";
import { MasterBanner } from "./components/MasterBanner.tsx";
import { ContentView } from "./content/ContentView.tsx";
import { EntryBanner } from "./content/EntryBanner.tsx";
import { closeContent, contentUi } from "./content/state.ts";
import { DraftBanner } from "./drafts/DraftsButton.tsx";
import { DraftsScreen } from "./drafts/DraftsScreen.tsx";
import { engineSite } from "./engine.ts";
import { MessagesDialog } from "./forms/MessagesDialog.tsx";
import { t } from "./i18n.ts";
import { Imports } from "./imports/Imports.tsx";
import { InsightsDialog } from "./insights/InsightsDialog.tsx";
import { LibraryDialogs } from "./LibraryDialogs.tsx";
import { LanguagesDialog } from "./languages/LanguagesDialog.tsx";
import { ImagesDialog } from "./media/ImagesDialog.tsx";
import { MembersDialog } from "./members/MembersDialog.tsx";
import { NewSite } from "./NewSite.tsx";
import { OutreachDialogs } from "./outreach/index.tsx";
import { AddDragGhost, AddPanel } from "./panels/AddPanel.tsx";
import { ClassesPanel } from "./panels/ClassesPanel.tsx";
import { Inspector } from "./panels/Inspector.tsx";
import { LayersPanel } from "./panels/LayersPanel.tsx";
import { PagesPanel } from "./panels/PagesPanel.tsx";
import { Stage } from "./panels/Stage.tsx";
import { ThemePanel } from "./panels/ThemePanel.tsx";
import { VersionsPanel } from "./panels/VersionsPanel.tsx";
import { SiteSettings } from "./SiteSettings.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { handleKey, ui, useUi } from "./session.ts";
import { ShopDialog } from "./shop/ShopDialog.tsx";
import "./shell/shell.css";
import { startHistoryFollow } from "./shell/history-follow.ts";
import { ShellDialogs } from "./shell/ShellDialogs.tsx";
import { openDialog } from "./shell/shell.ts";
import { createStore, useSelector } from "./store.ts";
import { Toasts } from "./Toasts.tsx";
import { TopBar } from "./TopBar.tsx";
import { startLibrary } from "./user-library.ts";
import { startVersions } from "./versions.ts";

// v4: the Pages panel joined the default layout, and each site keeps a layout of its own.
const LAYOUT_KEY = "cms.studio.layout.v4";

/** Where the layout of the open site is kept; the in-page demo counts as a site. */
function layoutKey(): string {
  return `${LAYOUT_KEY}:${engineSite() ?? "demo"}${can("design.write") ? "" : ":content"}`;
}

export const PANELS = [
  "add",
  "layers",
  "pages",
  "versions",
  "canvas",
  "inspector",
  "theme",
  "classes",
  "components",
  "ai",
] as const;
export type PanelId = (typeof PANELS)[number];

/** For someone who does not design: the page, and what the selected element says or shows. */
const CONTENT_PANELS: readonly PanelId[] = ["canvas", "inspector", "ai"];
const allowedPanels = () => (can("design.write") ? PANELS : CONTENT_PANELS);

export function usePanels(): readonly PanelId[] {
  return useCan("design.write") ? PANELS : CONTENT_PANELS;
}

function InspectorPanel() {
  return useCan("design.write") ? <Inspector /> : <ContentInspector />;
}

const components: Record<PanelId, React.FunctionComponent<IDockviewPanelProps>> = {
  add: () => <AddPanel />,
  layers: () => <LayersPanel />,
  pages: () => <PagesPanel />,
  versions: () => <VersionsPanel />,
  canvas: () => (
    <div className="cmp-stage">
      <MasterBanner />
      <EntryBanner />
      <Stage />
    </div>
  ),
  inspector: () => <InspectorPanel />,
  theme: () => <ThemePanel />,
  classes: () => <ClassesPanel />,
  components: () => <ComponentsPanel />,
  ai: () => <AiPanel />,
};

let dock: DockviewApi | undefined;
const AI_ADDED = "cms.studio.ai.added";

/** The panels that are open, for menus that show and toggle them. */
const openPanels = createStore<{ ids: readonly PanelId[] }>({ ids: [] });

export function useOpenPanels(): readonly PanelId[] {
  return useSelector(openPanels.subscribe, openPanels.get, (state) => state.ids);
}

function noteOpenPanels(api: DockviewApi): void {
  const ids = PANELS.filter((id) => api.getPanel(id) !== undefined);
  if (ids.join() !== openPanels.get().ids.join()) openPanels.set({ ids });
}

function addPanel(api: DockviewApi, id: PanelId): void {
  const base = { id, component: id, title: t(`panel.${id}`) };
  const has = (other: PanelId) => api.getPanel(other) !== undefined;
  if (id === "canvas") api.addPanel(base);
  else if (id === "inspector")
    api.addPanel({
      ...base,
      initialWidth: 300,
      position: has("canvas") ? { referencePanel: "canvas", direction: "right" } : undefined,
    });
  else if (id === "theme" || id === "classes" || id === "ai")
    // Tabs behind the Inspector: the design system sits where styles are edited.
    api.addPanel({
      ...base,
      inactive: true,
      position: has("inspector")
        ? { referencePanel: "inspector", direction: "within" }
        : has("canvas")
          ? { referencePanel: "canvas", direction: "right" }
          : undefined,
    });
  else if (id === "versions" || id === "pages" || id === "components")
    // A tab behind Layers: there when wanted, never taking room from building.
    api.addPanel({
      ...base,
      inactive: true,
      position: has("layers")
        ? { referencePanel: "layers", direction: "within" }
        : has("inspector")
          ? { referencePanel: "inspector", direction: "within" }
          : undefined,
    });
  else if (id === "add")
    api.addPanel({
      ...base,
      initialWidth: 288,
      position: has("layers")
        ? { referencePanel: "layers", direction: "above" }
        : has("canvas")
          ? { referencePanel: "canvas", direction: "left" }
          : undefined,
    });
  else
    api.addPanel({
      ...base,
      initialWidth: 288,
      initialHeight: 320,
      position: has("add")
        ? { referencePanel: "add", direction: "below" }
        : has("canvas")
          ? { referencePanel: "canvas", direction: "left" }
          : undefined,
    });
}

function defaultLayout(api: DockviewApi): void {
  api.clear();
  for (const id of [
    "canvas",
    "add",
    "layers",
    "pages",
    "versions",
    "components",
    "inspector",
    "theme",
    "classes",
    "ai",
  ] as const)
    if (allowedPanels().includes(id)) addPanel(api, id);
  api.getPanel("canvas")?.api.setActive();
}

export function resetLayout(): void {
  if (dock) defaultLayout(dock);
}

export function togglePanel(id: PanelId): void {
  if (!dock || !allowedPanels().includes(id)) return;
  const panel = dock.getPanel(id);
  if (panel) panel.api.close();
  else addPanel(dock, id);
}

function onReady(event: DockviewReadyEvent): void {
  const api = event.api;
  dock = api;
  let restored = false;
  try {
    const saved = localStorage.getItem(layoutKey());
    if (saved) {
      api.fromJSON(JSON.parse(saved));
      restored = api.getPanel("canvas") !== undefined;
      // A layout saved before there was a chat: it is added once, and can be closed for good.
      if (restored && !api.getPanel("ai") && localStorage.getItem(AI_ADDED) === null)
        addPanel(api, "ai");
    }
  } catch {
    // A layout from an older version that no longer loads: start over.
  }
  if (!restored) defaultLayout(api);
  try {
    localStorage.setItem(AI_ADDED, "1");
  } catch {
    // It is then offered again on the next visit.
  }
  noteOpenPanels(api);
  api.onDidLayoutChange(() => {
    noteOpenPanels(api);
    try {
      localStorage.setItem(layoutKey(), JSON.stringify(api.toJSON()));
    } catch {
      // Not being able to save the layout is not worth interrupting anyone for.
    }
  });
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/** Bring a panel to the front, adding it back if it was closed. */
export function showPanel(id: PanelId): void {
  if (!dock || !allowedPanels().includes(id)) return;
  if (!dock.getPanel(id)) addPanel(dock, id);
  dock.getPanel(id)?.api.setActive();
}

/** Open the chat, about the given nodes if any, ready to type. */
export function askAi(ids: readonly string[] = []): void {
  closeContent();
  showPanel("ai");
  mentionNodes(ids);
}

/**
 * True once it is known which site is open, which is what the saved layout is filed under.
 * The transport names the site before it reports anything but "connecting"; the timer is
 * for an Engine that never answers, so the panels still appear.
 */
function useSiteKnown(): boolean {
  const known = useUi((s) => s.ready || s.connection !== "connecting");
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  return known || waited;
}

export function App() {
  const siteKnown = useSiteKnown();
  const design = useCan("design.write");
  useEffect(() => {
    startVersions();
    startLibrary();
    startHistoryFollow();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = event.ctrlKey || event.metaKey;
      const palette = command && event.key.toLowerCase() === "k";
      // Typing in a field, or driving a menu or dialog, keeps its own keys.
      if (!palette && (isTyping(event.target) || event.defaultPrevented)) return;
      if (
        !palette &&
        (event.target as HTMLElement | null)?.closest?.(
          "[role=menu],[role=dialog],[role=listbox],[cmdk-root]",
        )
      )
        return;
      if (event.key === "?" && !command && !ui.get().textEditingId) {
        openDialog({ kind: "shortcuts" });
        event.preventDefault();
        return;
      }
      // Over the canvas there is nothing to nudge or delete: only what is about the site.
      if (contentUi.get().open && !palette && !(command && /^[zy]$/i.test(event.key))) return;
      if (
        handleKey({
          key: event.key,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          alt: event.altKey,
        })
      )
        event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <TooltipProvider>
      <div className="ui-root studio">
        <DraftBanner />
        <TopBar />
        <div className="studio-dock">
          {siteKnown && (
            <DockviewReact
              key={design ? "design" : "content"}
              components={components}
              onReady={onReady}
              theme={themeDark}
            />
          )}
          <ContentView />
        </div>
        <StatusBar />
        <AddDragGhost />
        <AiDragGhost />
        <ContextMenuHost />
        <CommandPalette />
        <LibraryDialogs />
        <NewSite />
        <SiteSettings />
        <ImagesDialog />
        <MessagesDialog />
        <MembersDialog />
        <ShopDialog />
        <Imports />
        <LanguagesDialog />
        <OutreachDialogs />
        <InsightsDialog />
        <ShellDialogs />
        <DraftsScreen />
        <CodeScreen />
        <Toasts />
      </div>
    </TooltipProvider>
  );
}
