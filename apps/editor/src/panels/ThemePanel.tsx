import { tokenOrder } from "@pagestead/commands";
import {
  compileFonts,
  DARK_MODE,
  darkModeOf,
  LIGHT_MODE,
  PAGE_TRANSITION_KEYS,
  pageTransitionOf,
} from "@pagestead/css";
import { Segmented, Select, Tabs } from "@pagestead/ui";
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, useDoc } from "../session.ts";
import { BaseStylesView } from "../theme/BaseStylesView.tsx";
import { FontsView } from "../theme/FontsView.tsx";
import { PresetsView } from "../theme/PresetsView.tsx";
import { modesOf, tokenVars } from "../theme/shared.tsx";
import { followCanvas, setPreviewMode, useThemeUi } from "../theme/state.ts";
import { TokensView } from "../theme/TokensView.tsx";
import "../theme/theme.css";

const AUTO = "\0auto";
type Tab = "tokens" | "presets" | "elements" | "fonts";

/** Which mode the canvas shows. Looking, not editing: nothing in the document changes. */
export function ModePreview() {
  const mode = useThemeUi((state) => state.previewMode);
  const modes = useDoc((doc) => modesOf(tokenOrder(doc)));
  useEffect(followCanvas, []);
  if (modes.length === 0) return null;
  return (
    <Segmented
      size="sm"
      ariaLabel={t("theme.mode")}
      value={mode ?? AUTO}
      onChange={(next) => setPreviewMode(next === AUTO ? null : next)}
      options={[
        {
          value: AUTO,
          label: t("theme.mode.auto"),
          title: t("theme.mode.auto.hint"),
          icon: <Monitor size={12} />,
        },
        {
          value: LIGHT_MODE,
          label: t("theme.mode.light"),
          title: t("theme.mode.hint", { mode: t("theme.mode.light") }),
          icon: <Sun size={12} />,
        },
        ...modes.map((entry) => ({
          value: entry,
          label: entry === DARK_MODE ? t("theme.mode.dark") : entry,
          title: t("theme.mode.hint", { mode: entry === DARK_MODE ? t("theme.mode.dark") : entry }),
          icon: entry === DARK_MODE ? <Moon size={12} /> : undefined,
        })),
      ]}
    />
  );
}

export function ThemePanel() {
  const [tab, setTab] = useState<Tab>("tokens");
  const mode = useThemeUi((state) => state.previewMode);
  const follows = useDoc((doc) => darkModeOf(doc) === "auto");
  const between = useDoc(pageTransitionOf);
  const hasDark = useDoc((doc) => modesOf(tokenOrder(doc)).includes(DARK_MODE));
  // Specimens read the tokens as custom properties, so they are the tokens, not a copy.
  const vars = useDoc((doc) => JSON.stringify(tokenVars(doc, mode)));
  const faces = useDoc((doc) => compileFonts(doc, true));
  return (
    <div className="panel theme-panel" data-testid="theme-panel" data-mode={mode ?? "auto"}>
      {faces !== "" && <style>{faces}</style>}
      <div className="panel-head">
        <Tabs
          value={tab}
          onChange={(next) => setTab(next as Tab)}
          items={[
            { value: "tokens", label: t("theme.tab.tokens") },
            { value: "presets", label: t("theme.tab.presets") },
            { value: "elements", label: t("theme.tab.elements") },
            { value: "fonts", label: t("theme.tab.fonts") },
          ]}
        />
        <ModePreview />
        {hasDark && (
          <label className="theme-follow" title={t("theme.follow.hint")}>
            <input
              type="checkbox"
              checked={follows}
              data-testid="theme-follow"
              onChange={(event) =>
                dispatch("theme.setDarkMode", { mode: event.target.checked ? "auto" : "manual" })
              }
            />
            {t("theme.follow")}
          </label>
        )}
        <div className="theme-follow" title={t("theme.between.hint")}>
          {t("theme.between")}
          <Select
            value={between}
            onChange={(transition) => dispatch("theme.setPageTransition", { transition })}
            options={PAGE_TRANSITION_KEYS.map((key) => ({
              value: key,
              label: t(`theme.between.${key}`),
            }))}
            ariaLabel={t("theme.between")}
            data-testid="theme-between"
          />
        </div>
      </div>
      <div className="panel-body ui-scroll" style={JSON.parse(vars)}>
        {tab === "tokens" && <TokensView onBrowsePresets={() => setTab("presets")} />}
        {tab === "presets" && <PresetsView />}
        {tab === "elements" && <BaseStylesView />}
        {tab === "fonts" && <FontsView />}
      </div>
    </div>
  );
}
