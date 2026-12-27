import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { cx } from "./cx.ts";

export type InputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value" | "prefix"
> & {
  value: string;
  /** Every keystroke (and the revert on Escape). */
  onChange?(value: string): void;
  /** Enter, and blur when the text differs from what it was on focus or the last commit. */
  onCommit?(value: string): void;
  mono?: boolean;
  invalid?: boolean;
  prefix?: React.ReactNode;
  ref?: React.Ref<HTMLInputElement>;
};

export function Input({
  value,
  onChange,
  onCommit,
  mono,
  invalid,
  prefix,
  className,
  disabled,
  onFocus,
  onBlur,
  onKeyDown,
  type = "text",
  ...rest
}: InputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraftState] = useState(value);
  // Event handlers read these, so a commit never acts on a stale closure.
  const draftRef = useRef(value);
  const baselineRef = useRef(value);

  const setDraft = (next: string) => {
    draftRef.current = next;
    setDraftState(next);
  };
  // What is typed is the owner's own value when it hears every keystroke; when it makes
  // something else of it (a field cleared after Enter), that is what has to be shown.
  const live = onChange !== undefined;
  useEffect(() => {
    if (!live || value === draftRef.current) return;
    draftRef.current = value;
    setDraftState(value);
  }, [live, value]);

  return (
    <span
      className={cx("ui-input", mono && "ui-input--mono", invalid && "is-invalid", className)}
      data-disabled={disabled || undefined}
    >
      {prefix != null && prefix !== false ? (
        <span className="ui-input__prefix">{prefix}</span>
      ) : null}
      <input
        spellCheck={false}
        autoComplete="off"
        {...rest}
        type={type}
        className="ui-input__el"
        disabled={disabled}
        aria-invalid={invalid || undefined}
        value={focused ? draft : value}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange?.(event.target.value);
        }}
        onFocus={(event) => {
          baselineRef.current = value;
          setDraft(value);
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          if (draftRef.current !== baselineRef.current) onCommit?.(draftRef.current);
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            baselineRef.current = draftRef.current;
            onCommit?.(draftRef.current);
          } else if (event.key === "Escape") {
            const original = baselineRef.current;
            if (draftRef.current !== original) {
              setDraft(original);
              onChange?.(original);
            }
            event.currentTarget.blur();
          }
        }}
      />
    </span>
  );
}
