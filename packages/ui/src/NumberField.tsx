import { Select as BaseSelect } from "@base-ui/react/select";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import {
  clampNumber,
  formatCssNumber,
  normalizeCssInput,
  numberWithoutUnit,
  parseCssNumber,
  resolveNumeric,
  stepNumber,
} from "./css-number.ts";
import { cx } from "./cx.ts";

export interface NumberFieldProps {
  /** A raw CSS value: "12px", "1.5", "auto", "calc(1rem + 2px)". "" means unset. */
  value: string;
  placeholder?: string;
  /** Shows a unit picker with these units. */
  units?: readonly string[];
  /** Appended when a bare number is typed. */
  defaultUnit?: string;
  min?: number;
  max?: number;
  step?: number;
  /** The drag-to-scrub handle. Without one, a small grip at the left edge does the job. */
  label?: React.ReactNode;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  /**
   * For a box too narrow to read an expression in (`var(--space-6, 24px)`): until it is
   * focused it shows what the expression comes to, taken from `placeholder`, and keeps the
   * expression in its tooltip.
   */
  compact?: boolean;
  /** Every pointer move of a scrub, for live preview. Escape sends the original value back. */
  onScrub?(value: string): void;
  onCommit(value: string): void;
  "data-testid"?: string;
}

/** Pixels the pointer may wander before a press on the handle counts as a drag, not a click. */
const DRAG_THRESHOLD = 3;

interface ScrubSession {
  pointerId: number;
  handle: HTMLElement;
  startX: number;
  lastX: number;
  original: string;
  number: number;
  unit: string;
  latest: string;
  moved: boolean;
  stopKeys(): void;
}

export function NumberField({
  value,
  placeholder,
  units,
  defaultUnit,
  min,
  max,
  step = 1,
  label,
  ariaLabel,
  disabled,
  className,
  compact,
  onScrub,
  onCommit,
  "data-testid": testId,
}: NumberFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hasUnits = units !== undefined && units.length > 0;
  const parsed = parseCssNumber(value);
  // The unit the picker shows: the value's own, or for an unset field the one it would get.
  const unitHint = parsed
    ? parsed.unit
    : value === ""
      ? resolveNumeric("", placeholder, defaultUnit).unit
      : "";
  // A bare number typed beside a picker takes the unit the picker shows, so "50%" edited
  // to "60" stays a percentage. Typing a unit ("12px") still wins.
  const bareUnit = hasUnits ? unitHint || defaultUnit : defaultUnit;
  // The picker says the unit, so the box does not repeat it.
  const shown = (text: string) => (hasUnits ? numberWithoutUnit(text) : text);
  const [focused, setFocused] = useState(false);
  const [draft, setDraftState] = useState(() => shown(value));
  const draftRef = useRef(draft);
  // True only after the user typed: a blur must not re-commit text they never touched.
  const dirtyRef = useRef(false);
  const [scrubbed, setScrubbed] = useState<string | null>(null);
  const comesTo =
    compact && value.includes("(") && placeholder !== undefined && parseCssNumber(placeholder)
      ? numberWithoutUnit(placeholder)
      : undefined;
  const scrubRef = useRef<ScrubSession | null>(null);

  useEffect(() => () => scrubRef.current?.stopKeys(), []);

  const setDraft = (next: string) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const commitDraft = () => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const next = normalizeCssInput(draftRef.current, bareUnit, min, max);
    setDraft(shown(next));
    if (next !== value) onCommit(next);
  };

  const endScrub = (session: ScrubSession) => {
    session.stopKeys();
    scrubRef.current = null;
    if (session.handle.hasPointerCapture(session.pointerId)) {
      session.handle.releasePointerCapture(session.pointerId);
    }
    setScrubbed(null);
  };

  const cancelScrub = () => {
    const session = scrubRef.current;
    if (!session) return;
    endScrub(session);
    if (session.moved) onScrub?.(session.original);
  };

  const onHandlePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (disabled || event.button !== 0 || scrubRef.current) return;
    const current = focused ? normalizeCssInput(draftRef.current, bareUnit, min, max) : value;
    const base = resolveNumeric(current, placeholder, defaultUnit);
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      // The Escape belongs to the scrub; it must not also close a panel or clear the selection.
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancelScrub();
    };
    window.addEventListener("keydown", onKeyDown, true);
    scrubRef.current = {
      pointerId: event.pointerId,
      handle: event.currentTarget,
      startX: event.clientX,
      lastX: event.clientX,
      original: value,
      number: base.number,
      unit: base.unit,
      latest: value,
      moved: false,
      stopKeys: () => window.removeEventListener("keydown", onKeyDown, true),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onHandlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const session = scrubRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    if (!session.moved && Math.abs(event.clientX - session.startX) < DRAG_THRESHOLD) return;
    session.moved = true;
    // Stepped from the last position, not the start, so pressing Shift or Alt mid-drag
    // changes the speed from here on instead of making the value jump.
    session.number = stepNumber(
      session.number,
      event.clientX - session.lastX,
      step,
      event,
      min,
      max,
    );
    session.lastX = event.clientX;
    const next = formatCssNumber(session.number, session.unit);
    if (next === session.latest) return;
    session.latest = next;
    setScrubbed(next);
    onScrub?.(next);
  };

  const onHandlePointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const session = scrubRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    endScrub(session);
    if (session.moved) {
      onCommit(session.latest);
    } else {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      // The draft may be the number alone; its unit is then the one the picker shows.
      const base = resolveNumeric(draftRef.current, placeholder, bareUnit);
      const direction = event.key === "ArrowUp" ? 1 : -1;
      const next = formatCssNumber(
        stepNumber(base.number, direction, step, event, min, max),
        base.unit,
      );
      dirtyRef.current = false;
      setDraft(shown(next));
      if (next !== value) onCommit(next);
    } else if (event.key === "Enter") {
      commitDraft();
      event.currentTarget.select();
    } else if (event.key === "Escape") {
      dirtyRef.current = false;
      setDraft(shown(value));
      event.currentTarget.blur();
    }
  };

  return (
    <div
      className={cx("ui-num", scrubbed !== null && "is-scrubbing", className)}
      data-disabled={disabled || undefined}
    >
      <span
        className={cx("ui-num__handle", label == null && "ui-num__handle--grip")}
        aria-hidden="true"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        // Capture lost without a pointerup (touch cancelled, window switched): undo the preview.
        onLostPointerCapture={cancelScrub}
      >
        {label ?? <span className="ui-num__grip" />}
      </span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        spellCheck={false}
        autoComplete="off"
        className="ui-num__input"
        aria-label={ariaLabel}
        data-testid={testId}
        placeholder={placeholder === undefined ? undefined : shown(placeholder)}
        disabled={disabled}
        value={scrubbed !== null ? shown(scrubbed) : focused ? draft : (comesTo ?? shown(value))}
        title={comesTo === undefined ? undefined : value}
        onChange={(event) => {
          dirtyRef.current = true;
          setDraft(event.target.value);
        }}
        onFocus={() => {
          dirtyRef.current = false;
          setDraft(shown(value));
          setFocused(true);
        }}
        onBlur={() => {
          commitDraft();
          setFocused(false);
        }}
        onKeyDown={onInputKeyDown}
      />
      {hasUnits ? (
        <BaseSelect.Root<string>
          // Selected only when the real value carries the unit, so that picking the hinted
          // unit of an unset field still counts as a change and commits.
          value={parsed ? parsed.unit : null}
          onValueChange={(unit) => {
            if (unit === null) return;
            const base = resolveNumeric(value, placeholder, defaultUnit);
            onCommit(formatCssNumber(clampNumber(base.number, min, max), unit));
          }}
          disabled={disabled}
          modal={false}
        >
          <BaseSelect.Trigger
            className={cx("ui-num__unit", !parsed && "is-hint")}
            aria-label={`${ariaLabel} unit`}
          >
            {unitHint || "–"}
          </BaseSelect.Trigger>
          <BaseSelect.Portal>
            <BaseSelect.Positioner
              className="ui-layer"
              align="end"
              sideOffset={4}
              collisionPadding={8}
              alignItemWithTrigger={false}
            >
              <BaseSelect.Popup className="ui-popup ui-listbox ui-listbox--compact">
                <BaseSelect.List className="ui-listbox__list ui-scroll">
                  {units.map((unit) => (
                    <BaseSelect.Item key={unit} value={unit} className="ui-item ui-item--mono">
                      <BaseSelect.ItemText className="ui-item__label">{unit}</BaseSelect.ItemText>
                    </BaseSelect.Item>
                  ))}
                </BaseSelect.List>
              </BaseSelect.Popup>
            </BaseSelect.Positioner>
          </BaseSelect.Portal>
        </BaseSelect.Root>
      ) : null}
    </div>
  );
}
