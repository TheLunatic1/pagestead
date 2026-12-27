import type * as React from "react";
import { cx } from "./cx.ts";
import { Tooltip } from "./Tooltip.tsx";

export type IconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** The accessible name, also shown as the tooltip. */
  label: string;
  active?: boolean;
  size?: "sm" | "md";
  tooltipSide?: "top" | "bottom" | "left" | "right";
  shortcut?: string;
  ref?: React.Ref<HTMLButtonElement>;
};

export function IconButton({
  label,
  active,
  size = "md",
  tooltipSide,
  shortcut,
  className,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={label} shortcut={shortcut} side={tooltipSide}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={active}
        data-active={active || undefined}
        {...rest}
        className={cx(
          "ui-btn ui-btn--ghost ui-btn--icon",
          size === "sm" && "ui-btn--sm",
          className,
        )}
      />
    </Tooltip>
  );
}
