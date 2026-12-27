import type { FontFamily } from "@pagestead/css";
import { t } from "../i18n.ts";

/** Font stacks made only of fonts that devices already have: nothing to download. */
export const SYSTEM_STACKS = [
  {
    key: "theme.font.system.sans",
    value: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  },
  {
    key: "theme.font.system.serif",
    value: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
  },
  {
    key: "theme.font.system.mono",
    value: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace',
  },
  {
    key: "theme.font.system.rounded",
    value:
      'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, "Arial Rounded MT Bold", Calibri, sans-serif',
  },
  {
    key: "theme.font.system.humanist",
    value: 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", sans-serif',
  },
] as const;

const FALLBACK_STACK: Record<FontFamily["fallback"], string> = {
  "sans-serif": "ui-sans-serif, system-ui, sans-serif",
  serif: "Georgia, serif",
  monospace: "ui-monospace, Menlo, Consolas, monospace",
  cursive: "cursive",
  "system-ui": "system-ui, sans-serif",
};

/** The `font-family` value that uses a self-hosted family, with fallbacks while it loads. */
export function fontStack(font: Pick<FontFamily, "family" | "fallback">): string {
  return `"${font.family.replace(/["\\]/g, "")}", ${FALLBACK_STACK[font.fallback]}`;
}

/** What a font-family control offers: the site's own fonts first, then system stacks. */
export function fontOptions(
  fonts: readonly FontFamily[],
  current: string,
): { value: string; label: string }[] {
  const options = [
    ...fonts.map((font) => ({ value: fontStack(font), label: font.family })),
    ...SYSTEM_STACKS.map((stack) => ({ value: stack.value, label: t(stack.key) })),
  ];
  if (current !== "" && !options.some((option) => option.value === current))
    options.unshift({ value: current, label: current });
  return options;
}
