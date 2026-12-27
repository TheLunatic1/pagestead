const NUMBER_WITH_UNIT = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i;

/** Reads a plain CSS number with an optional unit. Keywords, functions and "" give null. */
export function parseCssNumber(value: string): { number: number; unit: string } | null {
  const match = NUMBER_WITH_UNIT.exec(value.trim());
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number)) return null;
  return { number, unit: match[2] ?? "" };
}

/** Writes a number and unit as CSS: at most 3 decimals, no trailing zeros, never "-0". */
export function formatCssNumber(number: number, unit: string): string {
  if (!Number.isFinite(number)) return `0${unit}`;
  const rounded = Math.round(number * 1000) / 1000;
  // Small negatives round to -0; normalise so callers never see a signed zero.
  return `${rounded === 0 ? 0 : rounded}${unit}`;
}

export function clampNumber(number: number, min?: number, max?: number): number {
  let next = number;
  if (min !== undefined && next < min) next = min;
  if (max !== undefined && next > max) next = max;
  return next;
}

export interface StepModifiers {
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * The shared maths of arrow keys and drag-to-scrub: move `current` by `delta` steps
 * (one per key press, one per pixel), Shift for coarse and Alt for fine, kept inside the range.
 */
export function stepNumber(
  current: number,
  delta: number,
  step: number,
  modifiers: StepModifiers,
  min?: number,
  max?: number,
): number {
  const factor = modifiers.shiftKey ? 10 : modifiers.altKey ? 0.1 : 1;
  // Rounded so repeated fine steps do not pile up binary floating-point noise.
  const next = Math.round((current + delta * step * factor) * 1e6) / 1e6;
  return clampNumber(next, min, max);
}

/**
 * The number a scrub or arrow key starts from. A non-numeric value ("", "auto") falls back
 * to the placeholder, then to 0.
 */
export function resolveNumeric(
  value: string,
  placeholder: string | undefined,
  defaultUnit: string | undefined,
): { number: number; unit: string } {
  const parsed = parseCssNumber(value) ?? (placeholder ? parseCssNumber(placeholder) : null);
  if (!parsed) return { number: 0, unit: defaultUnit ?? "" };
  return { number: parsed.number, unit: parsed.unit || defaultUnit || "" };
}

/**
 * Turns typed text into the value to commit: numbers are clamped and get the default unit,
 * anything else (keywords, calc(), var()) passes through untouched.
 */
export function normalizeCssInput(
  text: string,
  defaultUnit: string | undefined,
  min?: number,
  max?: number,
): string {
  const trimmed = text.trim();
  const parsed = parseCssNumber(trimmed);
  if (!parsed) return trimmed;
  return formatCssNumber(clampNumber(parsed.number, min, max), parsed.unit || defaultUnit || "");
}

/**
 * What a number box shows when a unit picker sits beside it: the number alone, because the
 * picker already says the unit. Keywords, functions and "" are shown as they are.
 */
export function numberWithoutUnit(value: string): string {
  const match = NUMBER_WITH_UNIT.exec(value.trim());
  return match?.[1] !== undefined && parseCssNumber(value) ? match[1] : value;
}
