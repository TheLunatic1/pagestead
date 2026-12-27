import { defineProps, type PropValues } from "@pagestead/sdk";
import { type PointerEvent, type ReactNode, useRef } from "react";

export const props = defineProps({
  angle: { type: "number", label: "Lean", default: 10, min: 0, max: 30, step: 1 },
  lift: { type: "number", label: "Lift", default: 12, min: 0, max: 60, step: 1 },
  radius: { type: "number", label: "Corners", default: 18, min: 0, max: 60, step: 1 },
  light: { type: "boolean", label: "Light", default: true },
});

export default function TiltCard({
  angle = 10,
  lift = 12,
  radius = 18,
  light = true,
  children,
}: PropValues<typeof props> & { children?: ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  const shine = useRef<HTMLDivElement>(null);

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = card.current;
    if (!el || event.pointerType === "touch") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Measured on what does not turn, or the card would run from under the mouse.
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    el.style.transform = `rotateX(${(0.5 - y) * 2 * angle}deg) rotateY(${(x - 0.5) * 2 * angle}deg) translateZ(${lift}px)`;
    if (shine.current) {
      shine.current.style.opacity = "1";
      shine.current.style.background = `radial-gradient(420px circle at ${x * 100}% ${y * 100}%, rgba(255,255,255,.22), transparent 60%)`;
    }
  };
  const onLeave = () => {
    if (card.current) card.current.style.transform = "";
    if (shine.current) shine.current.style.opacity = "0";
  };

  return (
    <div onPointerMove={onMove} onPointerLeave={onLeave} style={{ perspective: 900 }}>
      <div
        ref={card}
        style={{
          position: "relative",
          borderRadius: radius,
          overflow: "hidden",
          transition: "transform 260ms cubic-bezier(.2,.7,.2,1)",
        }}
      >
        {children}
        {light && (
          <div
            ref={shine}
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              opacity: 0,
              pointerEvents: "none",
              transition: "opacity 260ms",
            }}
          />
        )}
      </div>
    </div>
  );
}
