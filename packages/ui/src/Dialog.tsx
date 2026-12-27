import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type * as React from "react";
import { cx } from "./cx.ts";

export interface DialogProps {
  open: boolean;
  onClose(): void;
  title: string;
  /** One line under the title saying what the dialog is about to do. */
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** The buttons, right-aligned along the bottom edge. */
  footer?: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}

/** A small modal: a question or a short form over the dimmed Studio. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
  "data-testid": testId,
}: DialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="ui-dialog__backdrop" />
        <BaseDialog.Popup className={cx("ui-popup ui-dialog", className)} data-testid={testId}>
          <BaseDialog.Title className="ui-dialog__title">{title}</BaseDialog.Title>
          {description != null && description !== false ? (
            <BaseDialog.Description className="ui-dialog__description">
              {description}
            </BaseDialog.Description>
          ) : null}
          {children}
          {footer != null && footer !== false ? (
            <div className="ui-dialog__footer">{footer}</div>
          ) : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
