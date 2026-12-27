import type * as React from "react";
import { cx } from "./cx.ts";

export interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/**
 * A labelled row. The label is deliberately not a <label>: several controls put a drag
 * handle or a second button inside the row, and label click-forwarding would fight them.
 * Controls carry their own aria-label.
 */
export function Field({ label, hint, children, className }: FieldProps) {
  return (
    <div className={cx("ui-field", className)}>
      <div className="ui-field__label ui-micro">{label}</div>
      <div className="ui-field__control">{children}</div>
      {hint != null && hint !== false ? <div className="ui-field__hint">{hint}</div> : null}
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}
