import { Menu as BaseMenu } from "@base-ui/react/menu";
import type * as React from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx.ts";

export type MenuItem =
  | {
      type?: "item";
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect(): void;
    }
  | { type: "separator" }
  | { type: "label"; label: string };

type ActionItem = Extract<MenuItem, { id: string }>;

function hasIcons(items: readonly MenuItem[]): boolean {
  return items.some((item) => "id" in item && item.icon != null);
}

function ItemBody({ item }: { item: ActionItem }) {
  return (
    <>
      <span className="ui-item__icon">{item.icon}</span>
      <span className="ui-item__label">{item.label}</span>
      {item.shortcut ? <span className="ui-item__shortcut">{item.shortcut}</span> : null}
    </>
  );
}

export interface MenuProps {
  trigger: React.ReactElement;
  items: readonly MenuItem[];
  align?: "start" | "center" | "end";
}

export function Menu({ trigger, items, align = "start" }: MenuProps) {
  return (
    <BaseMenu.Root modal={false}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="ui-layer" align={align} sideOffset={4} collisionPadding={8}>
          <BaseMenu.Popup className={cx("ui-popup ui-menu", hasIcons(items) && "ui-menu--icons")}>
            {items.map((item, index) => {
              if (item.type === "separator") {
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity beyond their position.
                  <BaseMenu.Separator key={`separator-${index}`} className="ui-menu__separator" />
                );
              }
              if (item.type === "label") {
                return (
                  <div key={`label-${item.label}`} className="ui-menu__label ui-micro">
                    {item.label}
                  </div>
                );
              }
              return (
                <BaseMenu.Item
                  key={item.id}
                  className="ui-item"
                  disabled={item.disabled}
                  data-danger={item.danger || undefined}
                  onClick={() => item.onSelect()}
                >
                  <ItemBody item={item} />
                </BaseMenu.Item>
              );
            })}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export interface ContextMenuProps {
  open: boolean;
  /** Viewport coordinates of the right-click. */
  x: number;
  y: number;
  items: readonly MenuItem[];
  onClose(): void;
}

/**
 * A menu at a point. It takes coordinates instead of wrapping a trigger because the
 * right-click usually happens inside the canvas frame, where this document has no event target.
 */
export function ContextMenu({ open, x, y, items, onClose }: ContextMenuProps) {
  if (!open) return null;
  return createPortal(
    <ContextMenuPanel x={x} y={y} items={items} onClose={onClose} />,
    document.body,
  );
}

const VIEWPORT_MARGIN = 8;

function isAction(item: MenuItem | undefined): item is ActionItem {
  return item !== undefined && "id" in item && !item.disabled;
}

function ContextMenuPanel({ x, y, items, onClose }: Omit<ContextMenuProps, "open">) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const baseId = useId();
  // Browsers send a pointermove when content appears or changes under a resting pointer.
  // Only a move to new coordinates may take the highlight, or it would fight the arrow keys.
  const pointerRef = useRef({ x, y });
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Placed before paint so the menu never flashes at a spot that overflows the window.
  // No dependency list: the items decide the measured size, so every render re-checks.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const { width, height } = panel.getBoundingClientRect();
    const maxLeft = window.innerWidth - width - VIEWPORT_MARGIN;
    const maxTop = window.innerHeight - height - VIEWPORT_MARGIN;
    // Near the bottom edge the menu opens upwards from the pointer, like a native one.
    const top = y > maxTop && y - height >= VIEWPORT_MARGIN ? y - height : Math.min(y, maxTop);
    panel.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(x, maxLeft))}px`;
    panel.style.top = `${Math.max(VIEWPORT_MARGIN, top)}px`;
  });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previous = document.activeElement;
    panel.focus({ preventScroll: true });

    const close = () => onCloseRef.current();
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && panel.contains(event.target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape closes the menu and nothing else (it must not also clear the selection).
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    // A click inside the canvas frame never reaches this document; it shows up as a blur.
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      // Hand focus back only if the menu still has it: when the user clicked into the
      // canvas frame, pulling focus back here would steal it from them.
      if (
        panel.contains(document.activeElement) &&
        previous instanceof HTMLElement &&
        previous.isConnected
      ) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  const select = (item: ActionItem) => {
    onClose();
    item.onSelect();
  };

  const move = (from: number, direction: 1 | -1) => {
    for (let offset = 1; offset <= items.length; offset++) {
      const index = (from + direction * offset + items.length * 2) % items.length;
      if (isAction(items[index])) {
        setActive(index);
        return;
      }
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    switch (event.key) {
      case "ArrowDown":
        move(active, 1);
        break;
      case "ArrowUp":
        move(Math.max(active, 0), -1);
        break;
      case "Home":
        move(-1, 1);
        break;
      case "End":
        move(0, -1);
        break;
      case "Enter":
      case " ": {
        const item = items[active];
        if (isAction(item)) select(item);
        break;
      }
      case "Tab":
        onClose();
        break;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
        // Type a letter to jump to the next item starting with it.
        const letter = event.key.toLowerCase();
        for (let offset = 1; offset <= items.length; offset++) {
          const index = (Math.max(active, -1) + offset) % items.length;
          const item = items[index];
          if (isAction(item) && item.label.toLowerCase().startsWith(letter)) {
            setActive(index);
            break;
          }
        }
        return;
      }
    }
    event.preventDefault();
  };

  return (
    <div
      ref={panelRef}
      role="menu"
      tabIndex={-1}
      aria-activedescendant={active >= 0 ? `${baseId}-${active}` : undefined}
      className={cx("ui-popup ui-menu ui-context-menu", hasIcons(items) && "ui-menu--icons")}
      style={{ left: x, top: y }}
      onKeyDown={onKeyDown}
      onPointerLeave={() => setActive(-1)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) => {
        if (item.type === "separator") {
          // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity beyond their position.
          return <hr key={`separator-${index}`} className="ui-menu__separator" />;
        }
        if (item.type === "label") {
          return (
            <div key={`label-${item.label}`} className="ui-menu__label ui-micro">
              {item.label}
            </div>
          );
        }
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the menu, which keeps focus and points at the current item with aria-activedescendant.
          <div
            key={item.id}
            id={`${baseId}-${index}`}
            role="menuitem"
            // Focus stays on the menu itself; aria-activedescendant names the current item.
            tabIndex={-1}
            aria-disabled={item.disabled || undefined}
            data-disabled={item.disabled || undefined}
            data-highlighted={index === active || undefined}
            data-danger={item.danger || undefined}
            className="ui-item"
            onPointerMove={(event) => {
              const last = pointerRef.current;
              if (last.x === event.clientX && last.y === event.clientY) return;
              pointerRef.current = { x: event.clientX, y: event.clientY };
              if (!item.disabled && active !== index) setActive(index);
            }}
            onClick={() => {
              if (!item.disabled) select(item);
            }}
          >
            <ItemBody item={item} />
          </div>
        );
      })}
    </div>
  );
}
