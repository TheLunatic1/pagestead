import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import type * as React from "react";
import { cx } from "./cx.ts";

export interface SelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}

export interface SelectProps {
  value: string;
  onChange(value: string): void;
  options: readonly SelectOption[];
  placeholder?: string;
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
  "data-testid"?: string;
}

export function Select({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  size = "md",
  className,
  "data-testid": testId,
}: SelectProps) {
  const selected = options.find((option) => option.value === value);
  // A value outside the options (a raw CSS value set in code) is shown as it is.
  const text = selected ? selected.label : value;

  return (
    <BaseSelect.Root<string>
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      modal={false}
    >
      <BaseSelect.Trigger
        className={cx("ui-select", size === "sm" && "ui-select--sm", className)}
        aria-label={ariaLabel}
        data-testid={testId}
      >
        {selected?.icon ? <span className="ui-select__icon">{selected.icon}</span> : null}
        <span className={cx("ui-select__value", text === "" && "is-placeholder")}>
          {text === "" ? placeholder : text}
        </span>
        <BaseSelect.Icon className="ui-select__chevron">
          <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className="ui-layer"
          sideOffset={4}
          collisionPadding={8}
          alignItemWithTrigger={false}
        >
          <BaseSelect.Popup className="ui-popup ui-listbox">
            <BaseSelect.List className="ui-listbox__list ui-scroll">
              {options.map((option) => (
                <BaseSelect.Item key={option.value} value={option.value} className="ui-item">
                  <span className="ui-item__icon">{option.icon}</span>
                  <BaseSelect.ItemText className="ui-item__label">
                    {option.label}
                  </BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="ui-item__check">
                    <Check size={12} strokeWidth={2.25} aria-hidden="true" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
