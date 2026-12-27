import { DARK_MODE, LIGHT_MODE } from "@pagestead/css";
import type { Document, Token } from "@pagestead/schema";
import { Button, Dialog, Input } from "@pagestead/ui";
import type * as React from "react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { useDoc } from "../session.ts";

/**
 * The site's tokens as custom properties, to put on an element of the Studio so that
 * specimens inside it resolve `var(--token)` as the page would in `mode`.
 */
export function tokenVars(doc: Document, mode: string | null): React.CSSProperties {
  const vars: Record<string, string> = {};
  for (const token of Object.values(doc.tokens)) {
    const override =
      mode !== null && mode !== LIGHT_MODE && Object.hasOwn(token.modes, mode)
        ? token.modes[mode]
        : undefined;
    vars[`--${token.name}`] = override ?? token.value;
  }
  return vars as React.CSSProperties;
}

/** What is inside is drawn with the tokens as they are in `mode`, whichever is previewed. */
export function InMode(props: { mode: string | null; children: React.ReactNode }) {
  const vars = useDoc((doc) => JSON.stringify(tokenVars(doc, props.mode)));
  return (
    <div className="theme-value" style={JSON.parse(vars) as React.CSSProperties}>
      {props.children}
    </div>
  );
}

/** Every mode some token has a value for, dark first. */
export function modesOf(tokens: readonly Token[]): string[] {
  const modes = new Set<string>();
  for (const token of tokens) for (const mode of Object.keys(token.modes)) modes.add(mode);
  modes.delete(LIGHT_MODE);
  const rest = [...modes].filter((mode) => mode !== DARK_MODE).sort();
  return modes.has(DARK_MODE) ? [DARK_MODE, ...rest] : rest;
}

interface PromptProps {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  initial: string;
  confirm: string;
  /** A message when the text cannot be accepted, or null. */
  problem?(text: string): string | null;
  allowEmpty?: boolean;
  onClose(): void;
  onSubmit(text: string): void;
  "data-testid"?: string;
}

/** A dialog that asks for one line of text. */
export function Prompt(props: PromptProps) {
  return props.open ? <PromptBody {...props} /> : null;
}

function PromptBody({
  title,
  description,
  label,
  initial,
  confirm,
  problem,
  allowEmpty,
  onClose,
  onSubmit,
  "data-testid": testId,
}: PromptProps) {
  const [text, setText] = useState(initial);
  const clean = text.trim();
  const issue = clean === "" ? null : (problem?.(clean) ?? null);
  const ready = (clean !== "" || allowEmpty === true) && issue === null;
  const submit = () => {
    if (!ready) return;
    onSubmit(clean);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      data-testid={testId}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("theme.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={submit}
            data-testid={testId ? `${testId}-confirm` : undefined}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <form
        className="theme-prompt"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          autoFocus
          mono
          aria-label={label}
          value={text}
          onChange={setText}
          invalid={issue !== null}
          data-testid={testId ? `${testId}-input` : undefined}
        />
        {issue !== null && <p className="theme-problem">{issue}</p>}
      </form>
    </Dialog>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  description: string;
  confirm: string;
  onClose(): void;
  onConfirm(): void;
  "data-testid"?: string;
}

export function Confirm({
  open,
  title,
  description,
  confirm,
  onClose,
  onConfirm,
  "data-testid": testId,
}: ConfirmProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      data-testid={testId}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("theme.cancel")}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            data-testid={testId ? `${testId}-confirm` : undefined}
          >
            {confirm}
          </Button>
        </>
      }
    />
  );
}

export const CLASS_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;
export const TOKEN_NAME = /^[a-zA-Z0-9_-]+$/;
