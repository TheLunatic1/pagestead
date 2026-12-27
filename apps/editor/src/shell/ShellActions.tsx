import { Button, Menu, type MenuItem } from "@pagestead/ui";
import { Check, Eye, Keyboard, LayoutGrid, Moon, RotateCcw, Sun } from "lucide-react";
import { resetLayout, togglePanel, useOpenPanels, usePanels } from "../App.tsx";
import { t } from "../i18n.ts";
import { openDialog, setStageView, toggleTheme, useShell } from "./shell.ts";

/** Every panel, the layout, the stage view, the theme and the shortcut sheet, by mouse. */
function ViewMenu() {
  const open = useOpenPanels();
  const panels = usePanels();
  const { theme, view } = useShell((s) => ({ theme: s.theme, view: s.stageView }));
  const mark = (on: boolean) => (on ? <Check size={13} /> : <span />);
  const items: MenuItem[] = [
    { type: "label", label: t("view.panels") },
    ...panels.map(
      (panel): MenuItem => ({
        id: `panel-${panel}`,
        label: t(`panel.${panel}`),
        icon: mark(open.includes(panel)),
        // The stage is where the page is: it can be moved, not closed.
        disabled: panel === "canvas",
        onSelect: () => togglePanel(panel),
      }),
    ),
    {
      id: "reset",
      label: t("view.reset"),
      icon: <RotateCcw size={13} />,
      onSelect: resetLayout,
    },
    { type: "separator" },
    { type: "label", label: t("view.stage") },
    {
      id: "stage-single",
      label: t("view.oneFrame"),
      icon: mark(view === "single"),
      onSelect: () => setStageView("single"),
    },
    {
      id: "stage-all",
      label: t("view.sideBySide"),
      icon: mark(view === "all"),
      onSelect: () => setStageView("all"),
    },
    { type: "separator" },
    {
      id: "theme",
      label: t(theme === "dark" ? "view.theme.light" : "view.theme.dark"),
      icon: theme === "dark" ? <Sun size={13} /> : <Moon size={13} />,
      onSelect: toggleTheme,
    },
    {
      id: "shortcuts",
      label: t("view.shortcuts"),
      icon: <Keyboard size={13} />,
      shortcut: "?",
      onSelect: () => openDialog({ kind: "shortcuts" }),
    },
  ];
  return (
    <Menu
      align="end"
      items={items}
      trigger={
        <Button size="sm" variant="ghost" title={t("view.menu")} data-testid="view-menu">
          <LayoutGrid size={13} /> <span className="top-label">{t("view.menu")}</span>
        </Button>
      }
    />
  );
}

/** What the shell adds to the top bar: the View menu and Preview. */
export function ShellActions() {
  return (
    <>
      <ViewMenu />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => openDialog({ kind: "preview" })}
        title={t("preview.open")}
        data-testid="preview-open"
      >
        <Eye size={13} /> <span className="top-label">{t("preview.open")}</span>
      </Button>
    </>
  );
}
