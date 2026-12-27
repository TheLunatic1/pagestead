import type * as React from "react";

/**
 * Arrow-key navigation shared by the radio group and the tab list: both select as they move.
 * Returns the value to move to, or null when the key is not a navigation key.
 */
export function rovingTarget(
  event: React.KeyboardEvent,
  values: readonly string[],
  current: string,
): string | null {
  if (values.length === 0) return null;
  const index = values.indexOf(current);
  const last = values.length - 1;
  let next: number;
  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = index >= last ? 0 : index + 1;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = index <= 0 ? last : index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return null;
  }
  return values[next] ?? null;
}

/** Moves DOM focus to the sibling carrying `data-value`, after the selection has moved. */
export function focusValue(container: HTMLElement, value: string): void {
  for (const element of container.querySelectorAll<HTMLElement>("[data-value]")) {
    if (element.dataset.value === value) {
      element.focus();
      return;
    }
  }
}
