import { ColorField } from "../inspector/ColorPicker.tsx";

interface ColorInputProps {
  /** Any CSS color, or "" for none. */
  value: string;
  placeholder?: string;
  ariaLabel: string;
  onCommit(value: string): void;
  "data-testid"?: string;
}

/**
 * The color control of the Theme panel. One wrapper around the Inspector's picker, so
 * the panel does not depend on how that picker is built and it can be swapped in one place.
 */
export function ColorInput(props: ColorInputProps) {
  return <ColorField {...props} />;
}
