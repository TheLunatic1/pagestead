export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ToolbarPlacement {
  left: number;
  top: number;
  /**
   * For a selection as wide as the page: beside the page, in the empty stage, or, when it
   * holds other things, docked at the bottom of the view. Otherwise above or below the selection, or inside its top edge
   * when nothing else has room.
   */
  side: "beside" | "docked" | "above" | "below" | "inside";
}

export interface PlacementInput {
  /** The selected element, in the same coordinates as everything else here. */
  selection: Box;
  /** The part of the page that can be seen: the toolbar stays inside it vertically. */
  view: Box;
  /** How far the toolbar may go sideways (the stage, which is wider than a narrow page). */
  bounds: Box;
  toolbar: { width: number; height: number };
  /** The strip above the selection's top edge that holds its name tag. */
  label: number;
  /** Space kept between the toolbar and what it sits next to. */
  gap: number;
  /** It holds other things: its toolbar may go to the bottom of the view (`docked`). */
  container?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** How much of the page's width a selection takes before the toolbar moves off the page. */
const WIDE = 0.6;

/**
 * Where the floating toolbar goes. A selection about as wide as the page (a section, a
 * row) has other content right above and below it, so the toolbar goes beside the page
 * when the stage has empty room there: it then covers nothing. Without that room it is
 * docked at the bottom of the view (a text keeps it close), away from what follows, as long as
 * the section's own bottom edge, which is a handle, stays clear. Otherwise it goes above
 * the selection (clear of its name tag), or below it, or inside its top edge under the tag. It
 * never leaves the visible page and never covers the tag. Returns null when the
 * selection is scrolled out of view: a toolbar pointing at nothing helps nobody.
 */
export function placeToolbar(input: PlacementInput): ToolbarPlacement | null {
  const { selection, view, bounds, toolbar, label, gap } = input;
  if (selection.bottom <= view.top || selection.top >= view.bottom) return null;
  if (selection.right <= view.left || selection.left >= view.right) return null;

  const minLeft = bounds.left + gap;
  const maxLeft = Math.max(minLeft, bounds.right - gap - toolbar.width);
  const left = clamp(selection.left, minLeft, maxLeft);

  const wide = selection.right - selection.left >= (view.right - view.left) * WIDE;
  if (wide) {
    const right = view.right + gap;
    const beside =
      right + toolbar.width <= bounds.right - gap
        ? right
        : view.left - gap - toolbar.width >= bounds.left + gap
          ? view.left - gap - toolbar.width
          : undefined;
    if (beside !== undefined)
      return {
        left: beside,
        top: clamp(
          selection.top,
          view.top + gap,
          Math.max(view.top + gap, view.bottom - gap - toolbar.height),
        ),
        side: "beside",
      };
    const top = view.bottom - gap - toolbar.height;
    // Next to the edge there is no "away": it would cover the neighbour all the same.
    if (input.container && selection.bottom + toolbar.height + 2 * gap <= top)
      return {
        left: clamp((view.left + view.right - toolbar.width) / 2, minLeft, maxLeft),
        top,
        side: "docked",
      };
  }

  const above = selection.top - label - gap - toolbar.height;
  if (above >= view.top + gap) return { left, top: above, side: "above" };

  const below = selection.bottom + gap;
  if (below + toolbar.height <= view.bottom - gap) return { left, top: below, side: "below" };

  // Taller than the view, or filling it: sit inside, under where the tag is drawn. The
  // tag moves inside the element too when there is no room above it, so stay below both.
  const visibleTop = Math.max(selection.top, view.top);
  const top = clamp(
    visibleTop + label + gap,
    view.top + gap,
    Math.max(view.top + gap, view.bottom - gap - toolbar.height),
  );
  return { left: clamp(selection.left + gap, minLeft, maxLeft), top, side: "inside" };
}

export function intersects(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
