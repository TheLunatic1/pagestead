import type { BatchStep } from "@pagestead/commands";
import { styleDeclId } from "@pagestead/schema";
import { IconButton, NumberField, Popover, Segmented } from "@pagestead/ui";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Italic,
  Squircle,
  Type,
  Underline,
} from "lucide-react";
import type * as React from "react";
import { t } from "../i18n.ts";
import { commitStyle } from "../inspector/state.ts";
import { type StyleBinding, useStyle } from "../inspector/use-style.ts";
import { stackBreakpoint } from "../placement.ts";
import { getDoc, localSource } from "../session.ts";

/** The looks one reaches for on the page itself: the Inspector has every other setting. */

const SHAPES = [
  { key: "square", radius: "0px" },
  { key: "soft", radius: "8px" },
  { key: "round", radius: "24px" },
  { key: "pill", radius: "9999px" },
  { key: "circle", radius: "50%" },
] as const;

const SHADOWS = [
  { key: "none", value: "none" },
  { key: "soft", value: "0 4px 16px rgba(0, 0, 0, 0.12)" },
  { key: "strong", value: "0 16px 48px rgba(0, 0, 0, 0.28)" },
] as const;

const CORNERS = {
  "border-top-left-radius": "",
  "border-top-right-radius": "",
  "border-bottom-right-radius": "",
  "border-bottom-left-radius": "",
};

/** One corner value for the whole box, and for a circle as tall as it is wide. */
function setShape(id: string, radius: string, circle: boolean): void {
  const doc = getDoc();
  const source = localSource(id);
  const before: BatchStep[] = [];
  const stack = stackBreakpoint(doc);
  // The proportions it had on a phone would make an oval of the circle.
  if (circle && stack && doc.styles[styleDeclId(source, stack, "", "aspect-ratio")])
    before.push({
      name: "style.unset",
      input: { sourceId: source, breakpointId: stack, state: "", properties: ["aspect-ratio"] },
    });
  commitStyle(
    {
      ...CORNERS,
      "border-radius": radius,
      ...(circle ? { "aspect-ratio": "1 / 1", height: "auto", "object-fit": "cover" } : {}),
    },
    before,
  );
}

function Slider(props: {
  label: string;
  style: StyleBinding;
  max: number;
  step?: number;
  unit: string;
  testId: string;
}) {
  const { style, unit } = props;
  const now = Number.parseFloat(style.value ?? style.placeholder);
  return (
    <input
      type="range"
      className="look-slider"
      aria-label={props.label}
      min={0}
      max={props.max}
      step={props.step ?? 1}
      value={Number.isFinite(now) ? Math.min(now, props.max) : 0}
      onChange={(event) => style.preview(`${event.target.value}${unit}`)}
      onPointerUp={(event) => style.commit(`${event.currentTarget.value}${unit}`)}
      onKeyUp={(event) => style.commit(`${event.currentTarget.value}${unit}`)}
      data-testid={props.testId}
    />
  );
}

export function ShapeMenu({ id, picture }: { id: string; picture: boolean }) {
  const radius = useStyle("border-radius");
  const shadow = useStyle("box-shadow");
  const opacity = useStyle("opacity");
  const fit = useStyle("object-fit");
  return (
    <Popover
      align="start"
      trigger={
        <IconButton label={t("look.shape")} size="sm" data-testid="tb-shape">
          <Squircle size={13} />
        </IconButton>
      }
    >
      <div className="look-menu">
        <span className="ui-micro">{t("look.shape")}</span>
        <div className="look-shapes">
          {SHAPES.filter((shape) => picture || shape.key !== "circle").map((shape) => (
            <button
              key={shape.key}
              type="button"
              className="look-shape"
              data-active={radius.value === shape.radius || undefined}
              onClick={() => setShape(id, shape.radius, shape.key === "circle")}
              data-testid={`shape-${shape.key}`}
            >
              <span data-shape={shape.key} />
              {t(`look.shape.${shape.key}`)}
            </button>
          ))}
        </div>
        <div className="look-row">
          <span>{t("look.radius")}</span>
          <Slider
            label={t("look.radius")}
            style={radius}
            max={120}
            unit="px"
            testId="shape-radius"
          />
          <NumberField
            className="look-number"
            ariaLabel={t("look.radius")}
            value={radius.value ?? ""}
            placeholder={radius.placeholder}
            defaultUnit="px"
            compact
            min={0}
            onScrub={radius.preview}
            onCommit={(value) => setShape(id, value, false)}
          />
        </div>
        <p className="look-hint">{t("look.radius.hint")}</p>
        {picture && (
          <div className="look-row">
            <span>{t("look.fit")}</span>
            <Segmented
              ariaLabel={t("look.fit")}
              size="sm"
              value={fit.value ?? fit.placeholder}
              options={[
                { value: "cover", label: t("look.fit.cover") },
                { value: "contain", label: t("look.fit.contain") },
                { value: "fill", label: t("look.fit.fill") },
              ]}
              onChange={fit.commit}
            />
          </div>
        )}
        <div className="look-row">
          <span>{t("look.shadow")}</span>
          <Segmented
            ariaLabel={t("look.shadow")}
            size="sm"
            value={shadow.value ?? "none"}
            options={SHADOWS.map((each) => ({
              value: each.value,
              label: t(`look.shadow.${each.key}`),
            }))}
            onChange={shadow.commit}
          />
        </div>
        <div className="look-row">
          <span>{t("look.opacity")}</span>
          <Slider
            label={t("look.opacity")}
            style={opacity.value === undefined ? { ...opacity, value: "1" } : opacity}
            max={1}
            step={0.05}
            unit=""
            testId="shape-opacity"
          />
        </div>
      </div>
    </Popover>
  );
}

const ALIGN = [
  { value: "left", key: "canvas.align.left", Icon: AlignLeft },
  { value: "center", key: "canvas.align.center", Icon: AlignCenter },
  { value: "right", key: "canvas.align.right", Icon: AlignRight },
  { value: "justify", key: "look.text.justify", Icon: AlignJustify },
] as const;

function Toggle(props: {
  property: string;
  on: string;
  off: string;
  label: string;
  children: React.ReactElement;
  testId: string;
}) {
  const style = useStyle(props.property);
  const active = (style.value ?? style.placeholder).split(" ")[0] === props.on;
  return (
    <IconButton
      size="sm"
      label={props.label}
      active={active}
      onClick={() => style.commit(active ? props.off : props.on)}
      data-testid={props.testId}
    >
      {props.children}
    </IconButton>
  );
}

export function TextMenu() {
  const align = useStyle("text-align");
  const line = useStyle("line-height");
  const spacing = useStyle("letter-spacing");
  const now = (align.value ?? align.placeholder) || "left";
  return (
    <Popover
      align="start"
      trigger={
        <IconButton label={t("look.text")} size="sm" data-testid="tb-text">
          <Type size={13} />
        </IconButton>
      }
    >
      <div className="look-menu">
        <div className="look-row">
          {ALIGN.map(({ value, key, Icon }) => (
            <IconButton
              key={value}
              label={t(key)}
              size="sm"
              active={now === value || (value === "left" && now === "start")}
              onClick={() => align.commit(value)}
              data-testid={`text-align-${value}`}
            >
              <Icon size={14} />
            </IconButton>
          ))}
          <span className="floatbar-sep" />
          <Toggle
            property="font-style"
            on="italic"
            off="normal"
            label={t("look.text.italic")}
            testId="text-italic"
          >
            <Italic size={14} />
          </Toggle>
          <Toggle
            property="text-decoration"
            on="underline"
            off="none"
            label={t("look.text.underline")}
            testId="text-underline"
          >
            <Underline size={14} />
          </Toggle>
          <Toggle
            property="text-transform"
            on="uppercase"
            off="none"
            label={t("look.text.uppercase")}
            testId="text-uppercase"
          >
            <span className="look-caps">AA</span>
          </Toggle>
        </div>
        <div className="look-row">
          <span>{t("look.text.line")}</span>
          <NumberField
            className="look-number"
            ariaLabel={t("look.text.line")}
            value={line.value ?? ""}
            placeholder={line.placeholder}
            defaultUnit=""
            compact
            min={0}
            onScrub={line.preview}
            onCommit={line.commit}
          />
        </div>
        <div className="look-row">
          <span>{t("look.text.spacing")}</span>
          <NumberField
            className="look-number"
            ariaLabel={t("look.text.spacing")}
            value={spacing.value ?? ""}
            placeholder={spacing.placeholder}
            defaultUnit="px"
            compact
            onScrub={spacing.preview}
            onCommit={spacing.commit}
          />
        </div>
      </div>
    </Popover>
  );
}
