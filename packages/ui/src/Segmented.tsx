import type * as React from "react";
import { cx } from "./cx.ts";
import { focusValue, rovingTarget } from "./roving.ts";
import { Tooltip } from "./Tooltip.tsx";

export interface SegmentedOption {
  value: string;
  label: string;
  /** When given, the option shows only the icon; the label names it and becomes its tooltip. */
  icon?: React.ReactNode;
  /** Tooltip text, when it should say more than the label. */
  title?: string;
}

export interface SegmentedProps {
  value: string;
  onChange(value: string): void;
  options: readonly SegmentedOption[];
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
}

export function Segmented({
  value,
  onChange,
  options,
  ariaLabel,
  size = "md",
  className,
}: SegmentedProps) {
  const values = options.map((option) => option.value);
  // With nothing selected the first option must still be reachable by Tab.
  const tabStop = values.includes(value) ? value : values[0];

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cx("ui-seg", size === "sm" && "ui-seg--sm", className)}
      onKeyDown={(event) => {
        const next = rovingTarget(event, values, tabStop ?? "");
        if (next === null) return;
        event.preventDefault();
        if (next !== value) onChange(next);
        focusValue(event.currentTarget, next);
      }}
    >
      {options.map((option) => {
        const checked = option.value === value;
        const tooltip = option.title ?? (option.icon ? option.label : undefined);
        const button = (
          // biome-ignore lint/a11y/useSemanticElements: a pill of buttons with radio semantics; native radios cannot be styled as one control.
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.icon ? option.label : undefined}
            tabIndex={option.value === tabStop ? 0 : -1}
            data-value={option.value}
            className={cx("ui-seg__item", option.icon ? "ui-seg__item--icon" : undefined)}
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
          >
            {option.icon ?? option.label}
          </button>
        );
        return tooltip ? (
          <Tooltip key={option.value} content={tooltip}>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}
