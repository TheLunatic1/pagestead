import type { BatchStep } from "@pagestead/commands";
import { MOTIONS, type MotionKey, motionName, motionOf } from "@pagestead/css";
import { type Document, styleDeclId } from "@pagestead/schema";
import { Button, IconButton, Popover, Segmented } from "@pagestead/ui";
import { Play, Wind } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n.ts";
import { styleSources } from "../inspector/state.ts";
import { bridge, dispatchAll, getDoc, ui, useDoc, useUi } from "../session.ts";

/**
 * How an element comes in, what it keeps doing, and what it does under the mouse. Always for
 * every screen size: a movement that is on one size only is made with the CSS panel.
 */

const APPEAR = ["fade", "up", "down", "left", "right", "zoom", "blur", "wipe", "flip"] as const;
const SCROLLS = ["drift", "rush", "glide", "turn", "grow", "pass"] as const;
const LOOPS = ["float", "pulse", "spin"] as const;
const SPEEDS = [
  { key: "slow", appear: "1200ms", loop: "6s" },
  { key: "normal", appear: "700ms", loop: "3s" },
  { key: "fast", appear: "350ms", loop: "1.5s" },
] as const;

/** `translate` and `scale`, never `transform`: an element keeps the transform it has. */
const HOVERS = {
  lift: { translate: "0 -6px", "box-shadow": "0 16px 40px rgba(0, 0, 0, 0.18)" },
  grow: { scale: "1.04" },
  shrink: { scale: "0.97" },
  dim: { opacity: "0.7" },
} as const satisfies Record<string, Record<string, string>>;
type HoverKey = keyof typeof HOVERS;
const HOVER_KEYS = Object.keys(HOVERS) as HoverKey[];
const HOVER_PROPERTIES = ["translate", "scale", "opacity", "box-shadow"];
const HOVER_TRANSITION = ["translate", "scale", "opacity", "box-shadow"]
  .map((property) => `${property} 220ms ease`)
  .join(", ");

const BASE = "base";
const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";
const ANIMATION = [
  "animation-name",
  "animation-duration",
  "animation-timing-function",
  "animation-delay",
  "animation-fill-mode",
  "animation-iteration-count",
  "animation-timeline",
  "animation-range",
];

type Declared = Readonly<Record<string, string>>;

const declared = (doc: Document, source: string, state: string, property: string) =>
  doc.styles[styleDeclId(source, BASE, state, property)]?.value;

/** Exactly these of `all` for a state: the rest of them go. One step of a batch, or two. */
function exactly(source: string, state: string, all: readonly string[], set: Declared) {
  const doc = getDoc();
  const where = { sourceId: source, breakpointId: BASE, state };
  const gone = all.filter(
    (property) => !Object.hasOwn(set, property) && declared(doc, source, state, property),
  );
  const steps: BatchStep[] = [];
  if (gone.length > 0) steps.push({ name: "style.unset", input: { ...where, properties: gone } });
  if (Object.keys(set).length > 0)
    steps.push({ name: "style.set", input: { ...where, declarations: { ...set } } });
  return steps;
}

interface Choice {
  motion: MotionKey | null;
  /** Plays as the element scrolls into view, not when the page opens. */
  scroll: boolean;
  speed: (typeof SPEEDS)[number]["key"];
  delay: string;
}

function declarations({ motion, scroll, speed, delay }: Choice): Declared {
  if (!motion) return {};
  const pace = SPEEDS.find((each) => each.key === speed)!;
  if (MOTIONS[motion].kind === "loop")
    return {
      "animation-name": motionName(motion),
      "animation-duration": pace.loop,
      "animation-timing-function": motion === "spin" ? "linear" : "ease-in-out",
      "animation-iteration-count": "infinite",
    };
  if (MOTIONS[motion].kind === "scroll")
    return {
      "animation-name": motionName(motion),
      // A browser without scroll timelines does not know `auto` either, and nothing moves.
      "animation-duration": "auto",
      "animation-timing-function": "linear",
      "animation-fill-mode": "both",
      "animation-timeline": "view()",
      "animation-range": "cover 0% cover 100%",
    };
  return {
    "animation-name": motionName(motion),
    "animation-duration": pace.appear,
    "animation-timing-function": EASE,
    // Not `both`: once it is there, what the mouse does to it has to show.
    "animation-fill-mode": "backwards",
    // A browser without scroll timelines leaves these two out and plays it on load.
    ...(scroll
      ? { "animation-timeline": "view()", "animation-range": "entry 0% entry 100%" }
      : delay !== "0ms"
        ? { "animation-delay": delay }
        : {}),
  };
}

function play(choice: Choice): void {
  const id = ui.get().selection[0];
  if (!id || !choice.motion) return;
  const set = declarations(choice);
  bridge.post({
    type: "playMotion",
    id,
    motion: choice.motion,
    duration:
      MOTIONS[choice.motion].kind === "scroll"
        ? 1600
        : Number.parseFloat(set["animation-duration"]!) *
          (set["animation-duration"]!.endsWith("ms") ? 1 : 1000),
    easing: set["animation-timing-function"]!,
  });
}

const DELAYS = ["0ms", "150ms", "300ms", "600ms"] as const;

export function MotionControls() {
  // Read again for another element, and for another class or variant of it.
  useUi((s) => s.selection);
  const now = useDoc((doc) => {
    const source = styleSources()[0];
    const read = (state: string, property: string) =>
      source ? declared(doc, source, state, property) : undefined;
    const duration = read("", "animation-duration");
    const hover = HOVER_KEYS.find((key) =>
      Object.entries(HOVERS[key]).every(([property, value]) => read(":hover", property) === value),
    );
    return {
      motion: motionOf(read("", "animation-name")),
      scroll: read("", "animation-timeline") !== undefined,
      speed:
        SPEEDS.find((each) => each.appear === duration || each.loop === duration)?.key ?? "normal",
      delay: read("", "animation-delay") ?? "0ms",
      hover: hover ?? null,
    };
  });
  const kind = now.motion === null ? null : MOTIONS[now.motion].kind;
  const loop = kind === "loop";

  const set = (change: Partial<Choice>) => {
    const { motion, scroll, speed, delay } = now;
    // Scrolling into view is what most people mean, so it is where a first effect starts.
    const next: Choice = {
      motion,
      scroll: kind === "appear" ? scroll : true,
      speed,
      delay,
      ...change,
    };
    const steps = styleSources().flatMap((source) =>
      exactly(source, "", ANIMATION, declarations(next)),
    );
    if (steps.length > 0) dispatchAll(steps);
    play(next);
  };
  const setHover = (key: HoverKey | null) => {
    const steps = styleSources().flatMap((source) => [
      ...exactly(source, ":hover", HOVER_PROPERTIES, key ? HOVERS[key] : {}),
      ...exactly(source, "", ["transition"], key ? { transition: HOVER_TRANSITION } : {}),
    ]);
    if (steps.length > 0) dispatchAll(steps);
  };

  const tile = (key: MotionKey | null) => (
    <button
      key={key ?? "none"}
      type="button"
      className="motion-tile"
      data-active={now.motion === key || undefined}
      onClick={() => set({ motion: key })}
      data-testid={`motion-${key ?? "none"}`}
    >
      {t(`motion.${key ?? "none"}`)}
    </button>
  );
  return (
    <div className="motion" data-testid="motion-controls">
      <span className="ui-micro">{t("motion.appear")}</span>
      <div className="motion-tiles">
        {tile(null)}
        {APPEAR.map(tile)}
      </div>
      <span className="ui-micro">{t("motion.scroll")}</span>
      <div className="motion-tiles">{SCROLLS.map(tile)}</div>
      <span className="ui-micro">{t("motion.loop")}</span>
      <div className="motion-tiles">{LOOPS.map(tile)}</div>
      {now.motion !== null && (
        <>
          {kind === "appear" && (
            <div className="look-row">
              <span>{t("motion.when")}</span>
              <Segmented
                ariaLabel={t("motion.when")}
                size="sm"
                value={now.scroll ? "scroll" : "load"}
                options={[
                  { value: "scroll", label: t("motion.when.scroll") },
                  { value: "load", label: t("motion.when.load") },
                ]}
                onChange={(value) => set({ scroll: value === "scroll" })}
              />
            </div>
          )}
          {/* What scrolls into view goes at the pace of the scrolling. */}
          {(loop || (kind === "appear" && !now.scroll)) && (
            <div className="look-row">
              <span>{t("motion.speed")}</span>
              <Segmented
                ariaLabel={t("motion.speed")}
                size="sm"
                value={now.speed}
                options={SPEEDS.map(({ key }) => ({ value: key, label: t(`motion.speed.${key}`) }))}
                onChange={(speed) => set({ speed: speed as Choice["speed"] })}
              />
            </div>
          )}
          {kind === "appear" && !now.scroll && (
            <div className="look-row">
              <span>{t("motion.delay")}</span>
              <Segmented
                ariaLabel={t("motion.delay")}
                size="sm"
                value={now.delay}
                options={DELAYS.map((value) => ({
                  value,
                  label:
                    value === "0ms" ? t("motion.none") : `${Number.parseInt(value, 10) / 1000}s`,
                }))}
                onChange={(delay) => set({ delay })}
              />
            </div>
          )}
          <Button size="sm" onClick={() => play(now)} data-testid="motion-play">
            <Play size={12} /> {t("motion.play")}
          </Button>
        </>
      )}
      <span className="ui-micro">{t("motion.hover")}</span>
      <div className="motion-tiles">
        {[null, ...HOVER_KEYS].map((key) => (
          <HoverTile key={key ?? "none"} name={key} active={now.hover === key} onPick={setHover} />
        ))}
      </div>
    </div>
  );
}

/** Points at an effect: the element on the page shows it, before anything is chosen. */
function HoverTile(props: {
  name: HoverKey | null;
  active: boolean;
  onPick(key: HoverKey | null): void;
}) {
  const { name } = props;
  const [over, setOver] = useState(false);
  useEffect(() => {
    const id = ui.get().selection[0];
    if (!over || !name || !id) return;
    bridge.post({
      type: "stylePreview",
      sourceId: id,
      state: "",
      declarations: { ...HOVERS[name], transition: HOVER_TRANSITION },
    });
    return () => bridge.post({ type: "stylePreviewClear" });
  }, [over, name]);
  return (
    <button
      type="button"
      className="motion-tile"
      data-active={props.active || undefined}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onClick={() => props.onPick(name)}
      data-testid={`hover-${name ?? "none"}`}
    >
      {t(`motion.hover.${name ?? "none"}`)}
    </button>
  );
}

export function MotionMenu() {
  return (
    <Popover
      align="start"
      trigger={
        <IconButton label={t("motion.title")} size="sm" data-testid="tb-motion">
          <Wind size={13} />
        </IconButton>
      }
    >
      <div className="look-menu">
        <MotionControls />
      </div>
    </Popover>
  );
}
