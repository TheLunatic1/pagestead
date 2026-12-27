import { DEFAULT_PRESET_ID, THEME_PRESETS, type ThemePreset } from "@pagestead/commands";
import { themePresetOf } from "@pagestead/css";
import { Check } from "lucide-react";
import type * as React from "react";
import { t } from "../i18n.ts";
import { dispatch, notify, useDoc } from "../session.ts";

function vars(preset: ThemePreset, dark: boolean): React.CSSProperties {
  const out: Record<string, string> = {};
  for (const token of preset.tokens)
    out[`--${token.name}`] = dark && token.dark !== undefined ? token.dark : token.value;
  return out as React.CSSProperties;
}

/** A small page drawn with the preset's own tokens: what the site would look like. */
function Sample({ preset, dark }: { preset: ThemePreset; dark: boolean }) {
  return (
    <span className="preset-sample" style={vars(preset, dark)} data-mode={dark ? "dark" : "light"}>
      <span className="preset-heading">Aa</span>
      <span className="preset-text" />
      <span className="preset-text preset-text--short" />
      <span className="preset-card">
        <span className="preset-button" />
        <span className="preset-dot" />
      </span>
    </span>
  );
}

export function PresetsView() {
  const current = useDoc((doc) =>
    Object.keys(doc.tokens).length === 0 ? null : (themePresetOf(doc) ?? DEFAULT_PRESET_ID),
  );
  const apply = (preset: ThemePreset) => {
    if (dispatch("theme.applyPreset", { preset: preset.id }) !== undefined)
      notify(t("theme.presets.applied", { name: preset.name }), "success");
  };
  return (
    <div className="theme-presets">
      <p className="theme-hint">{t("theme.presets.hint")}</p>
      <div className="preset-grid">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="preset"
            aria-pressed={current === preset.id}
            aria-label={t("theme.presets.apply", { name: preset.name })}
            title={preset.description}
            onClick={() => apply(preset)}
            data-testid={`preset-${preset.id}`}
          >
            <span className="preset-samples">
              <Sample preset={preset} dark={false} />
              <Sample preset={preset} dark />
            </span>
            <span className="preset-name">
              {preset.name}
              {current === preset.id && (
                <span className="preset-current">
                  <Check size={11} /> {t("theme.presets.current")}
                </span>
              )}
            </span>
            <span className="preset-description">{preset.description}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
