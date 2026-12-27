import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type * as React from "react";
import { Kbd } from "./Field.tsx";

const OPEN_DELAY = 350;

export interface TooltipProps {
  content: React.ReactNode;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  children: React.ReactElement;
}

export function Tooltip({ content, shortcut, side = "top", children }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} delay={OPEN_DELAY} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="ui-layer" side={side} sideOffset={6}>
          <BaseTooltip.Popup className="ui-tooltip">
            <span>{content}</span>
            {shortcut ? <Kbd>{shortcut}</Kbd> : null}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/**
 * Optional at the app root: once one tooltip has shown, its neighbours open without the delay,
 * which is what makes sweeping across a toolbar feel instant.
 */
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return (
    <BaseTooltip.Provider delay={OPEN_DELAY} closeDelay={0} timeout={400}>
      {children}
    </BaseTooltip.Provider>
  );
}
