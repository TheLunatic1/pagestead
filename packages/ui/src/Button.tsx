import type * as React from "react";
import { cx } from "./cx.ts";

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: "sm" | "md";
  /** Accent-tinted "on" state, for toggles and for the trigger of an open panel. */
  active?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

export function Button({
  variant = "default",
  size = "md",
  active,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      aria-pressed={active}
      data-active={active || undefined}
      {...rest}
      className={cx("ui-btn", `ui-btn--${variant}`, size === "sm" && "ui-btn--sm", className)}
    />
  );
}
