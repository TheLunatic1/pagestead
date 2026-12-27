import { styleDeclId } from "@pagestead/schema";
import {
  formatCssNumber,
  IconButton,
  Input,
  NumberField,
  parseCssNumber,
  Segmented,
  type SegmentedOption,
  Select,
} from "@pagestead/ui";
import { ChevronDown, ChevronRight, RotateCcw, SlidersHorizontal } from "lucide-react";
import type * as React from "react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n.ts";
import { localSource, useDoc } from "../session.ts";
import { ColorField } from "./ColorPicker.tsx";
import {
  activeClass,
  clearPreview,
  selectedElements,
  toggleAdvanced,
  toggleSection,
  useInspector,
} from "./state.ts";
import { type Side, type StyleBinding, useScope, useStyle } from "./use-style.ts";

export const LENGTH_UNITS = ["px", "%", "rem", "em", "vw", "vh"] as const;

/** How many of `properties` are declared at exactly this target, breakpoint and state. */
function useDeclaredCount(properties: readonly string[] | undefined): number {
  const scope = useScope();
  const key = (properties ?? []).join("|");
  const select = useCallback(
    (doc: Parameters<typeof activeClass>[0]) => {
      if (key === "") return 0;
      const classId = activeClass(doc, scope.selection, scope.classId);
      const first = selectedElements(doc, scope.selection)[0];
      if (classId === null && first === undefined) return 0;
      const sourceId = classId ?? localSource(first!, scope.variantId);
      let count = 0;
      for (const property of key.split("|"))
        if (doc.styles[styleDeclId(sourceId, scope.breakpointId, scope.styleState, property)])
          count++;
      return count;
    },
    [scope, key],
  );
  return useDoc(select);
}

/**
 * One group of controls. The simple view is its children; `advanced` is the drawer
 * with everything else, opened from the header. Both folds are remembered.
 */
export function Section(props: {
  name: string;
  title: string;
  /** The properties this section edits, for the count of those set here. */
  properties?: readonly string[];
  advanced?: () => ReactNode;
  children: ReactNode;
}) {
  const { name, title } = props;
  const open = useInspector((s) => !s.closed[name]);
  const drawer = useInspector((s) => s.advanced[name] === true);
  const count = useDeclaredCount(props.properties);
  return (
    <section className="insp-section" data-testid={`section-${name}`} data-open={open}>
      <div className="insp-section-bar">
        <button
          type="button"
          className="insp-section-head"
          aria-expanded={open}
          onClick={() => toggleSection(name)}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="ui-panel-title">{title}</span>
          {count > 0 && (
            <span
              className="insp-count"
              title={t("inspector.section.count", { count })}
              data-testid={`count-${name}`}
            >
              {count}
            </span>
          )}
        </button>
        {props.advanced && open && (
          <IconButton
            size="sm"
            className="insp-advanced-toggle"
            label={t(drawer ? "inspector.advanced.hide" : "inspector.advanced.show", {
              section: title,
            })}
            aria-expanded={drawer}
            active={drawer}
            onClick={() => toggleAdvanced(name)}
            data-testid={`advanced-${name}`}
          >
            <SlidersHorizontal size={12} />
          </IconButton>
        )}
      </div>
      {open && (
        <div className="insp-section-body">
          {props.children}
          {props.advanced && drawer && (
            <div className="insp-advanced" data-testid={`drawer-${name}`}>
              <span className="ui-micro insp-advanced-title">{t("inspector.advanced")}</span>
              {props.advanced()}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** A titled group inside a section or drawer. */
export function Group(props: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="insp-group">
      <div className="insp-group-head">
        <span className="ui-micro">{props.title}</span>
        {props.action}
      </div>
      {props.children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scrubbing a row's label

export interface ScrubOptions {
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
}

interface ScrubSession {
  pointerId: number;
  startX: number;
  lastX: number;
  original: string;
  number: number;
  unit: string;
  latest: string;
  moved: boolean;
  stopKeys(): void;
}

/**
 * Drag a label sideways to change its number: each pixel is one step, Shift ten, Alt a
 * tenth. The canvas follows live; releasing commits once, Escape puts the value back.
 */
function useScrub(style: StyleBinding, options: ScrubOptions | undefined) {
  const session = useRef<ScrubSession | null>(null);
  const latest = useRef({ style, options });
  latest.current = { style, options };
  useEffect(() => () => session.current?.stopKeys(), []);

  if (!options) return undefined;

  const end = (target: HTMLElement) => {
    const current = session.current;
    if (!current) return undefined;
    current.stopKeys();
    session.current = null;
    if (target.hasPointerCapture(current.pointerId))
      target.releasePointerCapture(current.pointerId);
    return current;
  };

  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || session.current) return;
      const { style: now, options: opts } = latest.current;
      const base = parseCssNumber(now.value ?? "") ??
        parseCssNumber(now.placeholder) ?? { number: 0, unit: "" };
      const target = event.currentTarget;
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Escape") return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        if (end(target)?.moved) clearPreview();
      };
      window.addEventListener("keydown", onKeyDown, true);
      session.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        lastX: event.clientX,
        original: now.value ?? "",
        number: base.number,
        unit: base.unit || opts?.unit || "",
        latest: now.value ?? "",
        moved: false,
        stopKeys: () => window.removeEventListener("keydown", onKeyDown, true),
      };
      target.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const current = session.current;
      if (!current || event.pointerId !== current.pointerId) return;
      if (!current.moved && Math.abs(event.clientX - current.startX) < 3) return;
      current.moved = true;
      const { style: now, options: opts } = latest.current;
      const factor = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
      const raw = current.number + (event.clientX - current.lastX) * (opts?.step ?? 1) * factor;
      current.number = Math.min(
        opts?.max ?? Number.POSITIVE_INFINITY,
        Math.max(opts?.min ?? Number.NEGATIVE_INFINITY, Math.round(raw * 1e6) / 1e6),
      );
      current.lastX = event.clientX;
      const next = formatCssNumber(current.number, current.unit);
      if (next === current.latest) return;
      current.latest = next;
      now.preview(next);
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      const done = end(event.currentTarget);
      if (done?.moved) latest.current.style.commit(done.latest);
    },
    // Capture lost without a pointerup (the window was switched): undo the preview.
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => {
      if (end(event.currentTarget)?.moved) clearPreview();
    },
  };
}

// ---------------------------------------------------------------------------
// Rows

export interface RowProps {
  property: string;
  /** Shown instead of the property, which the tooltip still names. */
  label?: string;
  /** Names the row's test ids when one property has two controls on screen. Default: the property. */
  testId?: string;
  /** Label over the control instead of beside it, for long names and wide controls. */
  stacked?: boolean;
  /** Makes the label a scrub handle for the number. */
  scrub?: ScrubOptions;
  /** Buttons that belong to the row, before its reset (add an item, link the sides). */
  actions?: ReactNode;
}

/**
 * One row per CSS property: where the value comes from (dot), the real property
 * name, the control, and a reset that removes the declaration at this breakpoint.
 */
export function RowShell(props: RowProps & { style: StyleBinding; children: ReactNode }) {
  const { style } = props;
  const id = props.testId ?? props.property;
  const scrub = useScrub(style, props.scrub);
  return (
    <div
      className={props.stacked ? "style-row style-row--stacked" : "style-row"}
      data-origin={style.origin}
      data-mixed={style.mixed || undefined}
      data-overridden={style.overriddenBy}
      data-property={props.property}
    >
      <span
        className="origin-dot"
        title={style.title}
        data-testid={`origin-${id}`}
        data-origin={style.origin}
      />
      <span
        className={scrub ? "style-name style-name--scrub" : "style-name"}
        title={`${props.property} · ${style.title}`}
        data-testid={scrub ? `scrub-${id}` : undefined}
        {...scrub}
      >
        {props.label ?? props.property}
      </span>
      <div className="style-control">{props.children}</div>
      {props.actions && <div className="style-actions">{props.actions}</div>}
      <IconButton
        className="style-reset"
        size="sm"
        label={t("inspector.reset", { property: props.property })}
        disabled={!style.declared}
        onClick={style.reset}
        data-testid={`reset-${id}`}
      >
        <RotateCcw size={11} />
      </IconButton>
    </div>
  );
}

export function StyleRow(
  props: RowProps & { side?: Side; children: (style: StyleBinding) => ReactNode },
) {
  const style = useStyle(props.property, props.side);
  return (
    <RowShell {...props} style={style}>
      {props.children(style)}
    </RowShell>
  );
}

/** `12auto` is what a unit picker makes of choosing the keyword "auto"; read it as the keyword. */
function keywordOf(value: string, keywords: readonly string[]): string {
  const match = /^[+-]?(?:\d+\.?\d*|\.\d+)([a-z-]+)$/i.exec(value);
  return match?.[1] !== undefined && keywords.includes(match[1]) ? match[1] : value;
}

export interface NumProps {
  property: string;
  side?: Side;
  units?: readonly string[];
  /** Keywords offered beside the units (`auto`, `none`). */
  keywords?: readonly string[];
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  stacked?: boolean;
}

/** The number box of a style, on its own: for rows that lay out several of them. */
export function NumControl(props: NumProps & { style: StyleBinding; ariaLabel?: string }) {
  const { style, keywords = [] } = props;
  return (
    <NumberField
      ariaLabel={props.ariaLabel ?? props.property}
      data-testid={`style-${props.property}`}
      value={style.value ?? ""}
      placeholder={style.placeholder}
      units={props.units ? [...props.units, ...keywords] : undefined}
      defaultUnit={props.unit}
      min={props.min}
      max={props.max}
      step={props.step}
      onScrub={style.preview}
      onCommit={(value) => style.commit(keywordOf(value, keywords))}
    />
  );
}

export function Num(props: NumProps) {
  return (
    <StyleRow
      property={props.property}
      side={props.side}
      stacked={props.stacked}
      scrub={{ unit: props.unit, step: props.step, min: props.min, max: props.max }}
    >
      {(style) => <NumControl {...props} style={style} />}
    </StyleRow>
  );
}

export function Length(props: Omit<NumProps, "units" | "unit">) {
  return <Num {...props} units={LENGTH_UNITS} unit="px" />;
}

export function Raw(props: {
  property: string;
  stacked?: boolean;
  placeholder?: string;
  testId?: string;
}) {
  return (
    <StyleRow property={props.property} stacked={props.stacked} testId={props.testId}>
      {(style) => (
        <Input
          mono
          aria-label={props.property}
          data-testid={`style-${props.testId ?? props.property}`}
          value={style.value ?? ""}
          placeholder={style.placeholder || props.placeholder}
          onCommit={(value) => style.commit(value.trim())}
        />
      )}
    </StyleRow>
  );
}

export function Choice(props: {
  property: string;
  options: readonly string[];
  stacked?: boolean;
  testId?: string;
}) {
  return (
    <StyleRow property={props.property} stacked={props.stacked} testId={props.testId}>
      {(style) => (
        <Select
          ariaLabel={props.property}
          data-testid={`style-${props.testId ?? props.property}`}
          size="sm"
          value={style.value ?? ""}
          placeholder={style.placeholder || "—"}
          options={props.options.map((value) => ({ value, label: value }))}
          onChange={style.commit}
        />
      )}
    </StyleRow>
  );
}

/** A slider for a value with a natural range (opacity); it previews live and commits on release. */
export function Slider(props: {
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  testId?: string;
  onPreview(value: number): void;
  onCommit(value: number): void;
}) {
  // While it is dragged the slider shows its own position; the document only has the old value.
  const [dragged, setDragged] = useState<number | null>(null);
  const dirty = useRef<number | null>(null);
  const finish = () => {
    if (dirty.current === null) return;
    const value = dirty.current;
    dirty.current = null;
    setDragged(null);
    props.onCommit(value);
  };
  const value = dragged ?? props.value;
  return (
    <input
      type="range"
      className="insp-slider"
      aria-label={props.ariaLabel}
      data-testid={props.testId}
      min={props.min}
      max={props.max}
      step={props.step}
      value={value}
      style={{
        ["--fill" as string]: `${((value - props.min) / (props.max - props.min)) * 100}%`,
      }}
      onChange={(event) => {
        const next = Number(event.target.value);
        dirty.current = next;
        setDragged(next);
        props.onPreview(next);
      }}
      // A drag ends with the pointer, a key press with the key: either is one commit.
      onPointerUp={finish}
      onKeyUp={finish}
      onBlur={finish}
    />
  );
}

/** A few values as a row of buttons, each drawn as what it does. */
export function Toggle(props: {
  property: string;
  side?: Side;
  options: readonly SegmentedOption[];
  stacked?: boolean;
}) {
  return (
    <StyleRow property={props.property} side={props.side} stacked={props.stacked}>
      {(style) => (
        <span className="insp-toggle" data-testid={`style-${props.property}`}>
          <Segmented
            ariaLabel={props.property}
            size="sm"
            // With nothing declared, the pressed button is what the browser computed.
            value={style.value ?? (style.mixed ? "" : style.placeholder)}
            onChange={style.commit}
            options={props.options}
          />
        </span>
      )}
    </StyleRow>
  );
}

export function Color(props: { property: string; side?: Side; stacked?: boolean }) {
  return (
    <StyleRow property={props.property} side={props.side} stacked={props.stacked}>
      {(style) => (
        <ColorField
          ariaLabel={props.property}
          data-testid={`style-${props.property}`}
          value={style.value ?? ""}
          placeholder={style.placeholder}
          onPreview={style.preview}
          onCommit={style.commit}
        />
      )}
    </StyleRow>
  );
}

/** A plain value box with a caption, for the parts of a composite value (a shadow's blur). */
export function Part(props: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the child, which carries the same name
    <label className="insp-part">
      <span className="ui-micro">{props.label}</span>
      {props.children}
    </label>
  );
}

/** A number box for one part of a composite value; scrubs, previews and commits like any other. */
export function PartNumber(props: {
  label: string;
  ariaLabel: string;
  value: string;
  units?: readonly string[];
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  testId?: string;
  onPreview?(value: string): void;
  onCommit(value: string): void;
}) {
  return (
    <div className="insp-part">
      <span className="ui-micro">{props.label}</span>
      <NumberField
        ariaLabel={props.ariaLabel}
        data-testid={props.testId}
        value={props.value}
        units={props.units}
        defaultUnit={props.unit}
        min={props.min}
        max={props.max}
        step={props.step}
        onScrub={props.onPreview}
        onCommit={props.onCommit}
      />
    </div>
  );
}
