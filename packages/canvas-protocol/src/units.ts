/**
 * CSS lengths as the canvas handles them while something is dragged: a drag is measured
 * in pixels, and what is written keeps the unit the value already had.
 */

export interface Length {
  value: number;
  unit: string;
}

/** Units a drag can be converted into. Anything else (`auto`, `calc()`, `fr`…) becomes px. */
export const DRAG_UNITS: ReadonlySet<string> = new Set(["px", "%", "rem", "em", "vw", "vh"]);

const LENGTH = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i;

/** A plain number with a unit ("12px", "1.5rem", "50%", "0"), or null for anything else. */
export function parseLength(text: string | undefined): Length | null {
  const match = LENGTH.exec((text ?? "").trim());
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: match[2]!.toLowerCase() || "px" };
}

/** What one unit is worth in pixels where the value is used. */
export interface UnitContext {
  rootFontSize: number;
  fontSize: number;
  /** What 100% refers to for this property, in px. */
  percentBase: number;
  viewportWidth: number;
  viewportHeight: number;
}

export function pxPerUnit(unit: string, context: UnitContext): number {
  switch (unit) {
    case "%":
      return context.percentBase / 100;
    case "rem":
      return context.rootFontSize;
    case "em":
      return context.fontSize;
    case "vw":
      return context.viewportWidth / 100;
    case "vh":
      return context.viewportHeight / 100;
    default:
      return 1;
  }
}

/** The unit a dragged value is written in: the authored one when a drag can express it. */
export function dragUnit(authored: string | undefined): string {
  const unit = parseLength(authored)?.unit;
  return unit !== undefined && DRAG_UNITS.has(unit) ? unit : "px";
}

/** Whole pixels; two decimals for everything else, without trailing zeros. */
export function formatLength(value: number, unit: string): string {
  const rounded = unit === "px" ? Math.round(value) : Math.round(value * 100) / 100;
  // Never "-0".
  return `${rounded === 0 ? 0 : rounded}${unit}`;
}

/** `px` pixels written in `unit`. A unit worth nothing here (0% of nothing) falls back to px. */
export function fromPx(px: number, unit: string, context: UnitContext): string {
  const each = pxPerUnit(unit, context);
  if (!DRAG_UNITS.has(unit) || !Number.isFinite(each) || each <= 0) return formatLength(px, "px");
  return formatLength(px / each, unit);
}
