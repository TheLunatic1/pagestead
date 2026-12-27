import { defineProps, type PropValues } from "@pagestead/sdk";
import { useEffect, useRef, useState } from "react";

export const props = defineProps({
  pictures: {
    type: "text",
    label: "Pictures: address, then name; the next after a |",
    default: "",
  },
  screens: { type: "number", label: "Screens to scroll", default: 4, min: 2, max: 12, step: 1 },
});

/** Shown until there are pictures: each is a plain color with a number. */
const BLANK = ["#e2542b", "#2f49ff", "#1c6b4f", "#ffc531", "#7a3cff"].map((color, index) => ({
  src: "",
  name: `Picture ${index + 1}`,
  color,
}));

/** `/uploads/a.jpg First one | /uploads/b.jpg Second one` */
function read(text: string) {
  const items = text
    .split("|")
    .map((part) => /^\s*(\S+)\s*(.*?)\s*$/.exec(part))
    .filter((match) => match !== null)
    .map(([, src = "", name = ""]) => ({ src, name, color: "#8884" }));
  return items.length > 0 ? items : BLANK;
}

export default function PictureWheel({ pictures = "", screens = 4 }: PropValues<typeof props>) {
  const items = read(pictures);
  const last = items.length - 1;
  const outer = useRef<HTMLElement>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = outer.current;
      if (!el) return;
      const room = el.offsetHeight - innerHeight;
      const done = room > 0 ? -el.getBoundingClientRect().top / room : 0;
      setTurn(Math.min(1, Math.max(0, done)) * last);
    };
    const later = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", later);
      removeEventListener("resize", later);
    };
  }, [last]);

  const active = items[Math.round(turn)] ?? items[0]!;
  return (
    <section ref={outer} style={{ height: `${screens * 100}vh`, position: "relative" }}>
      <div style={{ position: "sticky", top: 0, height: "100vh", overflow: "hidden" }}>
        {items.map((item, index) => {
          const angle = (index - turn) * 38;
          const away = Math.abs(angle);
          return (
            <div
              key={`${index}-${item.src}`}
              style={{
                position: "absolute",
                left: "4%",
                top: "50%",
                width: "min(52vw, 760px)",
                aspectRatio: "16 / 10",
                marginTop: "calc(min(52vw, 760px) * -0.3125)",
                // The hub of the wheel is off the left edge.
                transformOrigin: "-95% 50%",
                transform: `rotate(${angle}deg)`,
                opacity: away > 80 ? 0 : 1 - away / 90,
                borderRadius: 16,
                overflow: "hidden",
                background: item.color,
              }}
            >
              {item.src && (
                <img
                  src={item.src}
                  alt={item.name}
                  style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
              )}
            </div>
          );
        })}
        <p
          style={{
            position: "absolute",
            right: "5%",
            top: "50%",
            margin: 0,
            width: "34%",
            transform: "translateY(-50%)",
            fontSize: "clamp(22px, 4vw, 60px)",
            lineHeight: 1.05,
            letterSpacing: "-.03em",
          }}
        >
          <span style={{ display: "block", fontSize: 14, letterSpacing: 0, marginBottom: 12 }}>
            {Math.round(turn) + 1} / {items.length}
          </span>
          {active.name}
        </p>
      </div>
    </section>
  );
}
