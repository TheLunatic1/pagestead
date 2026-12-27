import { defineProps, type PropValues } from "@pagestead/sdk";
import { useState } from "react";

// What the Studio's Inspector can edit on a <c-counter>. Each entry becomes one control.
export const props = defineProps({
  label: { type: "text", default: "Clicks" },
  start: { type: "number", default: 0 },
  step: { type: "number", default: 1, min: 1 },
  tone: { type: "select", options: ["light", "dark"], default: "light" },
});

const tones = {
  light: { background: "#f4f4f5", color: "#18181b", button: "#18181b", buttonText: "#ffffff" },
  dark: { background: "#18181b", color: "#fafafa", button: "#fafafa", buttonText: "#18181b" },
};

// A component with state. On a published page it is rendered on the server and then
// hydrated in the browser, so the button works without the rest of the page needing
// any JavaScript.
export default function Counter({
  label = "Clicks",
  start = 0,
  step = 1,
  tone = "light",
}: PropValues<typeof props>) {
  const [count, setCount] = useState(start);
  const colors = tones[tone] ?? tones.light;
  return (
    <div
      className="counter"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 14px",
        borderRadius: 10,
        background: colors.background,
        color: colors.color,
        font: "500 15px/1.2 system-ui, sans-serif",
      }}
    >
      <span>
        {label}: <output>{count}</output>
      </span>
      <button
        type="button"
        onClick={() => setCount((value) => value + step)}
        style={{
          padding: "6px 12px",
          border: 0,
          borderRadius: 8,
          background: colors.button,
          color: colors.buttonText,
          font: "inherit",
          cursor: "pointer",
        }}
      >
        Add {step}
      </button>
    </div>
  );
}
