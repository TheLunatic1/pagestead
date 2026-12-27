import { Button, IconButton, Input, NumberField } from "@pagestead/ui";
import { Plus, X } from "lucide-react";
import { t } from "../i18n.ts";
import { ColorInput } from "./ColorInput.tsx";

interface Layer {
  inset: boolean;
  /** X, Y, blur, spread. */
  lengths: [string, string, string, string];
  color: string;
}

/** Split on a separator that is not inside brackets: `rgba(0, 0, 0, 0.1)` stays whole. */
function splitTop(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && separator.test(ch)) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

const LENGTH = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[a-z%]+)?$/i;

/** The layers of a `box-shadow` value, or null when it is not one this editor understands. */
export function parseShadow(value: string): Layer[] | null {
  if (value.trim() === "" || value.trim() === "none") return [];
  const layers: Layer[] = [];
  for (const text of splitTop(value, /,/)) {
    const words = splitTop(text, /\s/);
    const lengths: string[] = [];
    const colors: string[] = [];
    let inset = false;
    for (const word of words) {
      if (word.toLowerCase() === "inset") inset = true;
      else if (LENGTH.test(word)) lengths.push(word);
      else colors.push(word);
    }
    if (lengths.length < 2 || lengths.length > 4 || colors.length > 1) return null;
    layers.push({
      inset,
      lengths: [lengths[0]!, lengths[1]!, lengths[2] ?? "0", lengths[3] ?? "0"],
      color: colors[0] ?? "",
    });
  }
  return layers;
}

export function formatShadow(layers: readonly Layer[]): string {
  if (layers.length === 0) return "none";
  return layers
    .map((layer) => {
      const [x, y, blur, spread] = layer.lengths;
      const lengths = spread === "0" || spread === "0px" ? [x, y, blur] : [x, y, blur, spread];
      return [layer.inset ? "inset" : "", ...lengths, layer.color].filter(Boolean).join(" ");
    })
    .join(", ");
}

const FIELDS = [
  "theme.shadow.x",
  "theme.shadow.y",
  "theme.shadow.blur",
  "theme.shadow.spread",
] as const;

interface ShadowEditorProps {
  value: string;
  onCommit(value: string): void;
  "data-testid"?: string;
}

/** A shadow as layers of offsets, blur, spread and color, with the raw CSS below. */
export function ShadowEditor({ value, onCommit, "data-testid": testId }: ShadowEditorProps) {
  const layers = parseShadow(value);
  const change = (index: number, patch: Partial<Layer>) => {
    if (!layers) return;
    onCommit(
      formatShadow(layers.map((layer, at) => (at === index ? { ...layer, ...patch } : layer))),
    );
  };
  return (
    <div className="theme-shadow">
      {layers?.map((layer, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a layer has no identity but its place
        <div className="theme-shadow-layer" key={index}>
          <div className="theme-shadow-head">
            <span className="ui-micro">{t("theme.shadow.layer", { index: index + 1 })}</span>
            <IconButton
              size="sm"
              label={t("theme.shadow.removeLayer", { index: index + 1 })}
              onClick={() => onCommit(formatShadow(layers.filter((_, at) => at !== index)))}
            >
              <X size={12} />
            </IconButton>
          </div>
          <div className="theme-shadow-grid">
            {FIELDS.map((key, at) => (
              <NumberField
                key={key}
                label={t(key)}
                ariaLabel={t(key)}
                value={layer.lengths[at]!}
                defaultUnit="px"
                units={["px", "rem", "em"]}
                onCommit={(next) => {
                  const lengths = [...layer.lengths] as Layer["lengths"];
                  lengths[at] = next === "" ? "0" : next;
                  change(index, { lengths });
                }}
                data-testid={testId ? `${testId}-${index}-${at}` : undefined}
              />
            ))}
          </div>
          <ColorInput
            ariaLabel={t("theme.shadow.color")}
            value={layer.color}
            onCommit={(color) => change(index, { color })}
          />
        </div>
      ))}
      {layers && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            onCommit(
              formatShadow([
                ...layers,
                { inset: false, lengths: ["0", "4px", "12px", "0"], color: "rgba(0, 0, 0, 0.12)" },
              ]),
            )
          }
        >
          <Plus size={12} /> {t("theme.shadow.addLayer")}
        </Button>
      )}
      <div className="ui-micro theme-shadow-raw">
        {t("theme.shadow.raw")}
        <Input
          mono
          aria-label={t("theme.shadow.raw")}
          value={value}
          onCommit={(text) => onCommit(text.trim())}
          data-testid={testId ? `${testId}-raw` : undefined}
        />
      </div>
    </div>
  );
}
