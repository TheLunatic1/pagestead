import { defineProps, type PropValues } from "@pagestead/sdk";
import type { ReactNode } from "react";

export const props = defineProps({
  title: { type: "text", default: "A card" },
  featured: { type: "boolean", default: false },
});

// A component that takes `children`: whatever is dropped into it on the canvas ends up
// where `{children}` is. Those children stay ordinary page elements, editable like any
// other, and are published as plain HTML inside the component.
export default function Card({
  title = "A card",
  featured = false,
  children,
}: PropValues<typeof props> & { children?: ReactNode }) {
  return (
    <section
      className="card"
      style={{
        padding: 20,
        borderRadius: 12,
        border: featured ? "2px solid #4f46e5" : "1px solid #d4d4d8",
        background: "#ffffff",
        font: "15px/1.5 system-ui, sans-serif",
      }}
    >
      <h2 style={{ margin: "0 0 8px", font: "600 18px/1.3 system-ui, sans-serif" }}>{title}</h2>
      <div className="card-body">{children}</div>
    </section>
  );
}
