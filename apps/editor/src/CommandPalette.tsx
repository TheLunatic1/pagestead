import { Button, Input, Kbd } from "@pagestead/ui";
import { Command } from "cmdk";
import { useEffect, useMemo, useState } from "react";
import { resetLayout, togglePanel, usePanels } from "./App.tsx";
import { useAccess, useCan } from "./access/access.ts";
import { type FormField, formFields, formInput } from "./command-form.ts";
import { hasEngine } from "./engine.ts";
import { openMessages } from "./forms/state.ts";
import { t } from "./i18n.ts";
import { openImport } from "./imports/state.ts";
import { openInsights } from "./insights/state.ts";
import { openLanguages } from "./languages/state.ts";
import { openImages } from "./media/library.ts";
import { openMembers } from "./members/state.ts";
import { openNewSite } from "./NewSite.tsx";
import { openOutreach } from "./outreach/state.ts";
import { openSiteSettings } from "./SiteSettings.tsx";
import {
  dispatch,
  duplicateSelection,
  getDoc,
  notify,
  redo,
  registry,
  removeSelection,
  selectParent,
  setBreakpoint,
  setPage,
  ui,
  undo,
  useDoc,
  useUi,
} from "./session.ts";
import { openShop } from "./shop/state.ts";

interface Running {
  name: string;
  description: string;
  fields: FormField[];
}

/** Sensible starting values: the selection for ids, the active breakpoint. */
function prefill(fields: readonly FormField[], command: string): Record<string, string> {
  const state = ui.get();
  const doc = getDoc();
  const selected = state.selection[0] ?? "";
  const values: Record<string, string> = {};
  for (const field of fields) {
    // The id a page or breakpoint command means is the open page or the active breakpoint.
    if (field.name === "id" && command.startsWith("page.")) values.id = state.pageId;
    else if (field.name === "id" && command.startsWith("breakpoint."))
      values.id = state.breakpointId;
    else if (field.name === "id" || field.name === "sourceId") values[field.name] = selected;
    else if (field.name === "parentId")
      values[field.name] = selected || (doc.pages[state.pageId]?.rootNodeId ?? "");
    else if (field.name === "breakpointId") values[field.name] = state.breakpointId;
    else if (field.name === "node") values[field.name] = '{ "tag": "p", "text": "New paragraph" }';
    else if (field.name === "declarations") values[field.name] = '{ "color": "#ff7500" }';
    else values[field.name] = "";
  }
  return values;
}

function CommandForm({
  running,
  onDone,
  onBack,
}: {
  running: Running;
  onDone(): void;
  onBack(): void;
}) {
  const [values, setValues] = useState(() => prefill(running.fields, running.name));
  const [error, setError] = useState("");
  const run = () => {
    let input: unknown;
    try {
      input = formInput(running.fields, values);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return;
    }
    if (dispatch(running.name, input) !== undefined) onDone();
    else setError(ui.get().message ?? "");
  };
  return (
    <form
      className="palette-form"
      data-testid="palette-form"
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      <header>
        <code>{running.name}</code>
        <p>{running.description}</p>
      </header>
      {running.fields.map((field, index) => (
        <div key={field.name} className="palette-field">
          <label className="ui-micro" htmlFor={`palette-field-${field.name}`}>
            {field.name}
            {field.required ? "" : " (optional)"}
            {field.kind === "json" ? ` · ${t("palette.json")}` : ""}
          </label>
          {field.kind === "json" ? (
            <textarea
              id={`palette-field-${field.name}`}
              className="palette-json"
              spellCheck={false}
              rows={4}
              data-testid={`palette-field-${field.name}`}
              value={values[field.name] ?? ""}
              onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
            />
          ) : (
            <Input
              id={`palette-field-${field.name}`}
              mono
              autoFocus={index === 0}
              inputMode={field.kind === "number" ? "numeric" : undefined}
              data-testid={`palette-field-${field.name}`}
              value={values[field.name] ?? ""}
              onChange={(value) => setValues((old) => ({ ...old, [field.name]: value }))}
            />
          )}
        </div>
      ))}
      {error && (
        <p className="palette-error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          {t("palette.back")}
        </Button>
        <Button type="submit" variant="primary" size="sm" data-testid="palette-run">
          {t("palette.run")}
        </Button>
      </footer>
    </form>
  );
}

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const canUndo = useUi((s) => s.canUndo);
  const canRedo = useUi((s) => s.canRedo);
  const [running, setRunning] = useState<Running | null>(null);
  const pages = useDoc((doc) =>
    Object.values(doc.pages).map((p) => `${p.id}\n${p.title}\n${p.path}`),
  );
  const breakpoints = useDoc((doc) =>
    Object.values(doc.breakpoints).map((b) => `${b.id}\n${b.label}`),
  );
  const panels = usePanels();
  const admin = useCan("admin");
  const writer = useCan("content.write");
  const permissions = useAccess((s) => s.permissions);
  const commands = useMemo(
    () =>
      registry
        .list()
        .filter((each) => permissions === "*" || permissions.includes(each.permission)),
    [permissions],
  );
  useEffect(() => {
    if (!open) setRunning(null);
  }, [open]);
  const close = () => ui.set({ paletteOpen: false });
  const act = (action: () => void) => () => {
    close();
    action();
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(next) => ui.set({ paletteOpen: next })}
      label={t("top.palette")}
      className="palette"
      overlayClassName="palette-overlay"
      contentClassName="palette-content"
    >
      {running ? (
        <CommandForm
          running={running}
          onBack={() => setRunning(null)}
          onDone={() => {
            notify(running.name);
            close();
          }}
        />
      ) : (
        <>
          <Command.Input placeholder={t("palette.placeholder")} data-testid="palette-input" />
          <Command.List className="ui-scroll">
            <Command.Empty>{t("palette.empty")}</Command.Empty>
            <Command.Group heading={t("palette.actions")}>
              <Command.Item onSelect={act(undo)} disabled={!canUndo}>
                {t("top.undo")} <Kbd>Ctrl Z</Kbd>
              </Command.Item>
              <Command.Item onSelect={act(redo)} disabled={!canRedo}>
                {t("top.redo")} <Kbd>Ctrl ⇧ Z</Kbd>
              </Command.Item>
              <Command.Item onSelect={act(duplicateSelection)}>
                {t("action.duplicate")} <Kbd>Ctrl D</Kbd>
              </Command.Item>
              <Command.Item onSelect={act(removeSelection)}>
                {t("action.delete")} <Kbd>Del</Kbd>
              </Command.Item>
              <Command.Item onSelect={act(selectParent)}>{t("action.selectParent")}</Command.Item>
              {pages.map((entry) => {
                const [id = "", title = "", path = ""] = entry.split("\n");
                return (
                  <Command.Item
                    key={`page-${id}`}
                    value={`page ${title} ${path}`}
                    onSelect={act(() => setPage(id))}
                  >
                    {t("palette.switchPage", { title })}{" "}
                    <span className="palette-hint">{path}</span>
                  </Command.Item>
                );
              })}
              {breakpoints.map((entry) => {
                const [id = "", label = ""] = entry.split("\n");
                return (
                  <Command.Item
                    key={`bp-${id}`}
                    value={`breakpoint ${label} ${id}`}
                    onSelect={act(() => setBreakpoint(id))}
                  >
                    {t("palette.switchBreakpoint", { label })}
                  </Command.Item>
                );
              })}
              {panels.map((panel) => (
                <Command.Item
                  key={`panel-${panel}`}
                  value={`toggle panel ${panel}`}
                  onSelect={act(() => togglePanel(panel))}
                >
                  {t("palette.togglePanel", { panel: t(`panel.${panel}`) })}
                </Command.Item>
              ))}
              <Command.Item onSelect={act(resetLayout)}>{t("palette.resetLayout")}</Command.Item>
              <Command.Item onSelect={act(() => openImages())} data-testid="palette-images">
                {t("media.open")}
              </Command.Item>
              <Command.Item onSelect={act(openLanguages)} data-testid="palette-languages">
                {t("lang.open")}
              </Command.Item>
              {admin &&
                (["newsletter", "automations"] as const).map((screen) => (
                  <Command.Item
                    key={screen}
                    onSelect={act(() => openOutreach(screen))}
                    data-testid={`palette-${screen}`}
                  >
                    {t(screen === "newsletter" ? "news.open" : "auto.open")}
                  </Command.Item>
                ))}
              {admin && (
                <Command.Item onSelect={act(openShop)} data-testid="palette-shop">
                  {t("shop.open")}
                </Command.Item>
              )}
              {admin && (
                <Command.Item onSelect={act(openMembers)} data-testid="palette-members">
                  {t("members.open")}
                </Command.Item>
              )}
              <Command.Item onSelect={act(() => openInsights())} data-testid="palette-insights">
                {t("insights.open")}
              </Command.Item>
              <Command.Item onSelect={act(() => openInsights("check"))}>
                {t("insights.check")}
              </Command.Item>
              {writer && (
                <Command.Item onSelect={act(() => openMessages())} data-testid="palette-messages">
                  {t("forms.open")}
                </Command.Item>
              )}
              {admin && (
                <>
                  <Command.Item
                    onSelect={act(openSiteSettings)}
                    data-testid="palette-site-settings"
                  >
                    {t("settings.open")}
                  </Command.Item>
                  <Command.Item onSelect={act(openNewSite)} data-testid="palette-new-site">
                    {t("newSite.open")}
                  </Command.Item>
                  {hasEngine() && (
                    <>
                      <Command.Item
                        onSelect={act(() => openImport("wordpress"))}
                        data-testid="palette-wordpress"
                      >
                        {t("wp.open")}
                      </Command.Item>
                      <Command.Item
                        onSelect={act(() => openImport("packs"))}
                        data-testid="palette-packs"
                      >
                        {t("packs.open")}
                      </Command.Item>
                    </>
                  )}
                </>
              )}
            </Command.Group>
            <Command.Group heading={t("palette.commands")}>
              {commands.map((command) => (
                <Command.Item
                  key={command.name}
                  value={`${command.name} ${command.description}`}
                  data-testid={`palette-command-${command.name}`}
                  onSelect={() =>
                    setRunning({
                      name: command.name,
                      description: command.description,
                      fields: formFields(command.input),
                    })
                  }
                >
                  <code>{command.name}</code>
                  <span className="palette-desc">{command.description}</span>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </>
      )}
    </Command.Dialog>
  );
}
