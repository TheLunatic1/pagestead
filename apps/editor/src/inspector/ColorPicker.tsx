import { IconButton, Input, Popover, Select } from "@pagestead/ui";
import { Pipette } from "lucide-react";
import type * as React from "react";
import { useRef, useState } from "react";
import { t } from "../i18n.ts";
import { useDoc } from "../session.ts";
import {
  COLOR_FORMATS,
  type ColorFormat,
  channelsOf,
  colorFormatOf,
  formatColor,
  fromChannels,
  type Hsva,
  hsvaToRgba,
  parseCssColor,
  type Rgba,
  rgbaToHsva,
  tokenNameOf,
  tokenReference,
} from "./color.ts";

export interface ColorFieldProps {
  /** Any raw CSS color: hex, rgb(), oklch(), var(--token), a named color. "" means unset. */
  value: string;
  placeholder?: string;
  ariaLabel: string;
  /** Every pointer move while dragging in the picker, for live preview. */
  onPreview?(value: string): void;
  onCommit(value: string): void;
  "data-testid"?: string;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

const PRESETS = [
  "#ffffff",
  "#a3a3a3",
  "#525252",
  "#000000",
  "#ef4444",
  "#f59e0b",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
] as const;

const CHANNEL_LABELS: Record<Exclude<ColorFormat, "hex">, readonly [string, string, string]> = {
  rgb: ["R", "G", "B"],
  hsl: ["H", "S", "L"],
  oklch: ["L", "C", "H"],
};

interface EyeDropperLike {
  open(): Promise<{ sRGBHex: string }>;
}

/** The browser's screen color sampler, where there is one (Chromium today). */
function eyeDropper(): EyeDropperLike | null {
  const Ctor = (window as { EyeDropper?: new () => EyeDropperLike }).EyeDropper;
  return Ctor ? new Ctor() : null;
}

/** The site's color tokens as `name\nvalue`, a shape that compares cheaply. */
function useColorTokens(): readonly string[] {
  return useDoc((doc) =>
    Object.values(doc.tokens)
      .filter((token) => token.kind === "color")
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map((token) => `${token.name}\n${token.value}`),
  );
}

/**
 * A color as a swatch that opens the picker and a text box for the raw value. The
 * picker writes the notation the value already uses (hex unless it says otherwise),
 * and a color picked from the site's tokens is stored as `var(--token)`.
 */
export function ColorField({
  value,
  placeholder,
  ariaLabel,
  onPreview,
  onCommit,
  "data-testid": testId,
}: ColorFieldProps) {
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState<Rgba>(WHITE);
  const fillRef = useRef<HTMLSpanElement>(null);
  const shown = value || placeholder || "";

  // The value may be var(--x) or a named color. The swatch already paints it, so the
  // browser's computed color is the way to read it.
  const readSeed = (): Rgba => {
    const direct = parseCssColor(shown);
    if (direct) return direct;
    const fill = fillRef.current;
    if (shown === "" || !fill) return WHITE;
    return parseCssColor(getComputedStyle(fill).backgroundColor) ?? WHITE;
  };

  return (
    <div className="ui-color insp-color">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setSeed(readSeed());
          setOpen(next);
        }}
        side="bottom"
        align="start"
        className="ui-picker insp-picker"
        trigger={
          <button
            type="button"
            className="ui-color__swatch"
            aria-label={t("inspector.color.open", { property: ariaLabel })}
            data-empty={value === "" || undefined}
          >
            <span
              ref={fillRef}
              className="ui-color__fill"
              style={shown ? { background: shown } : undefined}
            />
          </button>
        }
      >
        <ColorPicker value={value} seed={seed} onPreview={onPreview} onCommit={onCommit} />
      </Popover>
      <Input
        mono
        className="ui-color__input"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        data-testid={testId}
        onCommit={(text) => onCommit(text.trim())}
      />
    </div>
  );
}

interface ColorPickerProps {
  value: string;
  seed: Rgba;
  onPreview?(value: string): void;
  onCommit(value: string): void;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** The same color, give or take the rounding of hsl() and oklch() text. */
const near = (a: Rgba, b: Rgba) =>
  Math.abs(a.r - b.r) < 1.5 &&
  Math.abs(a.g - b.g) < 1.5 &&
  Math.abs(a.b - b.b) < 1.5 &&
  Math.abs(a.a - b.a) < 0.006;

export function ColorPicker({ value, seed, onPreview, onCommit }: ColorPickerProps) {
  // HSV lives here, not derived from `value`: at zero saturation or brightness the hue
  // cannot be recovered from RGB, and the hue slider would snap back to red mid-edit.
  const [hsva, setHsvaState] = useState<Hsva>(() => rgbaToHsva(parseCssColor(value) ?? seed));
  const [format, setFormat] = useState<ColorFormat>(() => colorFormatOf(value) ?? "hex");
  const hsvaRef = useRef(hsva);
  const draggingRef = useRef(false);
  const tokens = useColorTokens();
  const token = tokenNameOf(value);

  const setHsva = (next: Hsva) => {
    hsvaRef.current = next;
    setHsvaState(next);
  };
  const write = (color: Hsva) => formatColor(hsvaToRgba(color), format);

  // Follow outside changes (undo, typing in the text box), but ignore the echo of our own output.
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    const parsed = parseCssColor(value);
    if (parsed && !draggingRef.current && !near(parsed, hsvaToRgba(hsva)))
      setHsva(rgbaToHsva(parsed));
  }

  const rgba = hsvaToRgba(hsva);
  const opaque = formatColor({ ...rgba, a: 1 });

  const preview = (next: Hsva) => {
    setHsva(next);
    onPreview?.(write(next));
  };
  const commit = (next: Hsva) => {
    setHsva(next);
    onCommit(write(next));
  };
  const commitRgba = (next: Rgba | null) => {
    if (next) commit(rgbaToHsva(next));
  };

  /** Pointer handlers for a drag surface; `onDrag` gets the pointer as 0..1 fractions of it. */
  const dragArea = (onDrag: (x: number, y: number) => void) => {
    const report = (event: React.PointerEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      onDrag(
        clamp01((event.clientX - rect.left) / rect.width),
        clamp01((event.clientY - rect.top) / rect.height),
      );
    };
    const finish = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      onCommit(write(hsvaRef.current));
    };
    return {
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        draggingRef.current = true;
        report(event);
      },
      onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
        if (draggingRef.current && event.currentTarget.hasPointerCapture(event.pointerId))
          report(event);
      },
      onPointerUp: finish,
      onLostPointerCapture: finish,
    };
  };

  /** -1, 0 or 1 for the arrow keys along one axis, times 10 with Shift. */
  const arrow = (event: React.KeyboardEvent, negative: string, positive: string): number => {
    const direction = event.key === positive ? 1 : event.key === negative ? -1 : 0;
    return direction * (event.shiftKey ? 10 : 1);
  };

  const dropper = eyeDropper();
  const sample = () => {
    dropper?.open().then(
      (result) => commitRgba(parseCssColor(result.sRGBHex)),
      // Escape closes the sampler with a rejection; nothing was picked.
      () => {},
    );
  };

  const channels = format === "hex" ? [] : channelsOf(rgba, format);

  return (
    <div className="ui-picker__body" data-testid="color-picker">
      <div
        className="ui-picker__area"
        role="slider"
        tabIndex={0}
        aria-label={t("inspector.color.area")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsva.s * 100)}
        aria-valuetext={t("inspector.color.areaValue", {
          saturation: Math.round(hsva.s * 100),
          brightness: Math.round(hsva.v * 100),
        })}
        style={{ backgroundColor: `hsl(${hsva.h} 100% 50%)` }}
        {...dragArea((x, y) => preview({ ...hsvaRef.current, s: x, v: 1 - y }))}
        onKeyDown={(event) => {
          const dx = arrow(event, "ArrowLeft", "ArrowRight");
          const dy = arrow(event, "ArrowDown", "ArrowUp");
          if (dx === 0 && dy === 0) return;
          event.preventDefault();
          commit({ ...hsva, s: clamp01(hsva.s + dx / 100), v: clamp01(hsva.v + dy / 100) });
        }}
      >
        <span
          className="ui-picker__thumb"
          style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%`, background: opaque }}
        />
      </div>

      <div className="insp-picker-sliders">
        {dropper && (
          <IconButton
            size="sm"
            label={t("inspector.color.eyedropper")}
            onClick={sample}
            data-testid="color-eyedropper"
          >
            <Pipette size={13} />
          </IconButton>
        )}
        <div className="insp-picker-tracks">
          <div
            className="ui-picker__slider ui-picker__slider--hue"
            role="slider"
            tabIndex={0}
            aria-label={t("inspector.color.hue")}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsva.h)}
            data-testid="color-hue"
            {...dragArea((x) => preview({ ...hsvaRef.current, h: x * 360 }))}
            onKeyDown={(event) => {
              const delta =
                arrow(event, "ArrowLeft", "ArrowRight") + arrow(event, "ArrowDown", "ArrowUp");
              if (delta === 0) return;
              event.preventDefault();
              commit({ ...hsva, h: Math.min(360, Math.max(0, hsva.h + delta)) });
            }}
          >
            <span
              className="ui-picker__thumb"
              style={{ left: `${(hsva.h / 360) * 100}%`, background: `hsl(${hsva.h} 100% 50%)` }}
            />
          </div>
          <div
            className="ui-picker__slider ui-picker__slider--alpha"
            role="slider"
            tabIndex={0}
            aria-label={t("inspector.color.alpha")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsva.a * 100)}
            data-testid="color-alpha"
            {...dragArea((x) => preview({ ...hsvaRef.current, a: Math.round(x * 100) / 100 }))}
            onKeyDown={(event) => {
              const delta =
                arrow(event, "ArrowLeft", "ArrowRight") + arrow(event, "ArrowDown", "ArrowUp");
              if (delta === 0) return;
              event.preventDefault();
              commit({ ...hsva, a: clamp01(Math.round(hsva.a * 100 + delta) / 100) });
            }}
          >
            <span
              className="ui-picker__track"
              style={{ background: `linear-gradient(to right, transparent, ${opaque})` }}
            />
            <span className="ui-picker__thumb" style={{ left: `${hsva.a * 100}%` }} />
          </div>
        </div>
      </div>

      <div className="insp-picker-inputs" data-format={format}>
        <Select
          size="sm"
          ariaLabel={t("inspector.color.format")}
          data-testid="color-format"
          value={format}
          options={COLOR_FORMATS.map((option) => ({
            value: option,
            label: option === "oklch" ? "OKLCH" : option.toUpperCase(),
          }))}
          onChange={(next) => {
            const picked = next as ColorFormat;
            setFormat(picked);
            // The notation is part of the stored value: switching it rewrites the value.
            if (parseCssColor(value)) onCommit(formatColor(rgba, picked));
          }}
        />
        {format === "hex" ? (
          <Input
            mono
            aria-label={t("inspector.color.hex")}
            data-testid="color-hex"
            value={formatColor(rgba, "hex")}
            onCommit={(text) => {
              const trimmed = text.trim();
              commitRgba(parseCssColor(trimmed.startsWith("#") ? trimmed : `#${trimmed}`));
            }}
          />
        ) : (
          CHANNEL_LABELS[format].map((label, index) => (
            <Input
              key={`${format}-${index === 0 ? "a" : index === 1 ? "b" : "c"}`}
              mono
              aria-label={label}
              prefix={label}
              data-testid={`color-channel-${index}`}
              value={channels[index] ?? ""}
              onCommit={(text) => {
                const next = [...channels];
                next[index] = text;
                commitRgba(fromChannels(format, next, hsva.a));
              }}
            />
          ))
        )}
        <Input
          mono
          className="insp-picker-alpha"
          aria-label={t("inspector.color.alpha")}
          data-testid="color-alpha-input"
          value={`${Math.round(hsva.a * 100)}%`}
          onCommit={(text) => {
            const percent = Number.parseFloat(text);
            if (Number.isFinite(percent)) commit({ ...hsva, a: clamp01(percent / 100) });
          }}
        />
      </div>

      {tokens.length > 0 && (
        <div className="insp-picker-group">
          <span className="ui-micro">{t("inspector.color.tokens")}</span>
          <div className="insp-picker-swatches" data-testid="color-tokens">
            {tokens.map((entry) => {
              const [name = "", tokenValue = ""] = entry.split("\n");
              return (
                <button
                  key={name}
                  type="button"
                  className="insp-swatch"
                  title={`--${name}`}
                  aria-label={t("inspector.color.token", { name })}
                  aria-pressed={token === name}
                  data-token={name}
                  style={{ background: tokenValue }}
                  onClick={() => onCommit(tokenReference(name))}
                />
              );
            })}
          </div>
        </div>
      )}

      <div className="insp-picker-group">
        <span className="ui-micro">{t("inspector.color.presets")}</span>
        <div className="ui-picker__presets">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="ui-picker__preset"
              aria-label={preset}
              style={{ background: preset }}
              onClick={() => commitRgba(parseCssColor(preset))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
