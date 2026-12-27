import { cx } from "./cx.ts";
import { focusValue, rovingTarget } from "./roving.ts";

export interface TabsProps {
  value: string;
  onChange(value: string): void;
  items: readonly { value: string; label: string }[];
  className?: string;
}

/** The tab list only: the caller renders the panel for `value`. */
export function Tabs({ value, onChange, items, className }: TabsProps) {
  const values = items.map((item) => item.value);
  const tabStop = values.includes(value) ? value : values[0];

  return (
    <div
      role="tablist"
      className={cx("ui-tabs", className)}
      onKeyDown={(event) => {
        // Up and Down stay free for the page: this list is horizontal.
        if (event.key === "ArrowUp" || event.key === "ArrowDown") return;
        const next = rovingTarget(event, values, tabStop ?? "");
        if (next === null) return;
        event.preventDefault();
        if (next !== value) onChange(next);
        focusValue(event.currentTarget, next);
      }}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={item.value === tabStop ? 0 : -1}
            data-value={item.value}
            className="ui-tabs__tab"
            onClick={() => {
              if (!selected) onChange(item.value);
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
