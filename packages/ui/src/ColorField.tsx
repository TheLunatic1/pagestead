import type * as React from "react";
import { useRef, useState } from "react";
import type { Hsva, Rgba } from "./color.ts";
import { formatColor, formatHex, hsvaToRgba, parseColor, rgbaToHsva } from "./color.ts";
import { cx } from "./cx.ts";
import { Input } from "./Input.tsx";
import { Popover } from "./Popover.tsx";

export interface ColorFieldProps {
  /** Any raw CSS color: hex, rgb(), var(--x, #fff), a named color. "" means unset. */
  value: string;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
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

export function ColorField({
  value,
  placeholder,
  ariaLabel,
  className,
  onPreview,
  onCommit,
  "data-testid": testId,
}: ColorFieldProps) {
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState<Rgba>(WHITE);
  const fillRef = useRef<HTMLSpanElement>(null);
  const shown = value || placeholder || "";

  // The picker works in RGB, but the value may be var(--x) or a named color. The swatch
  // already paints it, so the browser's computed color is the way to read it.
  const readSeed = (): Rgba => {
    const direct = parseColor(shown);
    if (direct) return direct;
    const fill = fillRef.current;
    if (shown === "" || !fill) return WHITE;
    return parseColor(getComputedStyle(fill).backgroundColor) ?? WHITE;
  };

  return (
    <div className={cx("ui-color", className)}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setSeed(readSeed());
          setOpen(next);
        }}
        side="bottom"
        align="start"
        className="ui-picker"
        trigger={
          <button
            type="button"
            className="ui-color__swatch"
            aria-label={`${ariaLabel}: open color picker`}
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

function clamp01(number: number): number {
  return Math.min(1, Math.max(0, number));
}

function ColorPicker({ value, seed, onPreview, onCommit }: ColorPickerProps) {
  // HSV lives here, not derived from `value`: at zero saturation or brightness the hue
  // cannot be recovered from RGB, and the hue slider would snap back to red mid-edit.
  const [hsva, setHsvaState] = useState<Hsva>(() => rgbaToHsva(parseColor(value) ?? seed));
  const hsvaRef = useRef(hsva);
  const draggingRef = useRef(false);

  const setHsva = (next: Hsva) => {
    hsvaRef.current = next;
    setHsvaState(next);
  };

  // Follow outside changes (undo, typing in the text box), but ignore the echo of our own output.
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    const parsed = parseColor(value);
    if (parsed && !draggingRef.current && formatColor(parsed) !== formatColor(hsvaToRgba(hsva))) {
      setHsva(rgbaToHsva(parsed));
    }
  }

  const rgba = hsvaToRgba(hsva);
  const opaque = formatColor({ ...rgba, a: 1 });

  const preview = (next: Hsva) => {
    setHsva(next);
    onPreview?.(formatColor(hsvaToRgba(next)));
  };
  const commit = (next: Hsva) => {
    setHsva(next);
    onCommit(formatColor(hsvaToRgba(next)));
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
      onCommit(formatColor(hsvaToRgba(hsvaRef.current)));
    };
    return {
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        draggingRef.current = true;
        report(event);
      },
      onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
        if (draggingRef.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          report(event);
        }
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

  return (
    <div className="ui-picker__body">
      <div
        className="ui-picker__area"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsva.s * 100)}
        aria-valuetext={`Saturation ${Math.round(hsva.s * 100)}%, brightness ${Math.round(hsva.v * 100)}%`}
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

      <div
        className="ui-picker__slider ui-picker__slider--hue"
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsva.h)}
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
        aria-label="Opacity"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsva.a * 100)}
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

      <div className="ui-picker__row">
        <Input
          mono
          className="ui-picker__hex"
          aria-label="Hex color"
          value={formatHex(rgba)}
          onCommit={(text) => {
            const trimmed = text.trim();
            const parsed = parseColor(trimmed.startsWith("#") ? trimmed : `#${trimmed}`);
            if (parsed) commit(rgbaToHsva(parsed));
          }}
        />
        <span className="ui-picker__alpha ui-micro">{Math.round(hsva.a * 100)}%</span>
      </div>

      <div className="ui-picker__presets">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="ui-picker__preset"
            aria-label={preset}
            style={{ background: preset }}
            onClick={() => {
              const parsed = parseColor(preset);
              if (parsed) commit(rgbaToHsva(parsed));
            }}
          />
        ))}
      </div>
    </div>
  );
}
