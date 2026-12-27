import { Button, IconButton, Input, NumberField, Select } from "@pagestead/ui";
import { Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../i18n.ts";
import { ColorField } from "../ColorPicker.tsx";
import {
  EASINGS,
  FILTERS,
  type FilterFunction,
  formatFilters,
  formatShadows,
  formatTransform,
  formatTransitions,
  NEW_SHADOW,
  NEW_TRANSITION,
  parseFilters,
  parseShadows,
  parseTransform,
  parseTransitions,
  type Shadow,
  type Transform,
  type Transition,
} from "../css-values.ts";
import {
  Choice,
  LENGTH_UNITS,
  NumControl,
  Part,
  PartNumber,
  RowShell,
  Section,
  Slider,
  StyleRow,
} from "../rows.tsx";
import { type StyleBinding, useStyle } from "../use-style.ts";

export const EFFECTS_PROPERTIES = [
  "opacity",
  "box-shadow",
  "transform",
  "transition",
  "filter",
  "backdrop-filter",
  "cursor",
  "mix-blend-mode",
] as const;

/** A value the structured editor cannot show: its text, and a line saying why it is text. */
function RawValue({ style, note }: { style: StyleBinding; note: string }) {
  return (
    <div className="insp-stack">
      <Input
        mono
        aria-label={style.property}
        data-testid={`style-${style.property}`}
        value={style.value ?? ""}
        onCommit={(value) => style.commit(value.trim())}
      />
      <p className="insp-note">{note}</p>
    </div>
  );
}

function AddButton(props: { label: string; testId: string; onClick(): void }) {
  return (
    <IconButton size="sm" label={props.label} onClick={props.onClick} data-testid={props.testId}>
      <Plus size={12} />
    </IconButton>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="insp-note insp-empty">{children}</p>;
}

// ---------------------------------------------------------------------------

function Opacity() {
  return (
    <StyleRow property="opacity" scrub={{ step: 0.01, min: 0, max: 1 }}>
      {(style) => {
        const current = Number.parseFloat(style.value ?? style.placeholder);
        return (
          <div className="insp-slider-row">
            <Slider
              ariaLabel={t("inspector.opacity.slider")}
              testId="slider-opacity"
              min={0}
              max={1}
              step={0.01}
              value={Number.isFinite(current) ? Math.min(1, Math.max(0, current)) : 1}
              onPreview={(value) => style.preview(String(value))}
              onCommit={(value) => style.commit(String(value))}
            />
            <NumControl property="opacity" style={style} step={0.05} min={0} max={1} />
          </div>
        );
      }}
    </StyleRow>
  );
}

function Shadows() {
  const style = useStyle("box-shadow");
  const shadows = parseShadows(style.value ?? "");
  const write = (next: readonly Shadow[]) => formatShadows(next);
  const replace = (index: number, patch: Partial<Shadow>) =>
    (shadows ?? []).map((shadow, at) => (at === index ? { ...shadow, ...patch } : shadow));
  const lengths = ["x", "y", "blur", "spread"] as const;
  return (
    <RowShell
      property="box-shadow"
      stacked
      style={style}
      actions={
        shadows && (
          <AddButton
            label={t("inspector.shadow.add")}
            testId="shadow-add"
            onClick={() => style.commit(write([...shadows, NEW_SHADOW]))}
          />
        )
      }
    >
      {shadows === null ? (
        <RawValue style={style} note={t("inspector.raw.note")} />
      ) : shadows.length === 0 ? (
        <Empty>{t("inspector.shadow.empty")}</Empty>
      ) : (
        <div className="insp-items" data-testid="shadows">
          {shadows.map((shadow, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a shadow is its place in the list
            <div className="insp-item" key={index} data-testid={`shadow-${index}`}>
              <div className="insp-item-head">
                <ColorField
                  ariaLabel={t("inspector.shadow.color", { index: index + 1 })}
                  data-testid={`shadow-color-${index}`}
                  value={shadow.color}
                  onPreview={(color) => style.preview(write(replace(index, { color })))}
                  onCommit={(color) => style.commit(write(replace(index, { color })))}
                />
                <Button
                  size="sm"
                  active={shadow.inset}
                  data-testid={`shadow-inset-${index}`}
                  onClick={() => style.commit(write(replace(index, { inset: !shadow.inset })))}
                >
                  inset
                </Button>
                <IconButton
                  size="sm"
                  label={t("inspector.shadow.remove", { index: index + 1 })}
                  data-testid={`shadow-remove-${index}`}
                  onClick={() => style.commit(write(shadows.filter((_, at) => at !== index)))}
                >
                  <X size={11} />
                </IconButton>
              </div>
              <div className="insp-quad">
                {lengths.map((key) => (
                  <PartNumber
                    key={key}
                    label={key}
                    ariaLabel={t("inspector.shadow.part", { part: key, index: index + 1 })}
                    testId={`shadow-${key}-${index}`}
                    value={shadow[key]}
                    unit="px"
                    min={key === "blur" ? 0 : undefined}
                    onPreview={(value) => style.preview(write(replace(index, { [key]: value })))}
                    onCommit={(value) => style.commit(write(replace(index, { [key]: value })))}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </RowShell>
  );
}

const ANGLE_UNITS = ["deg", "turn", "rad"] as const;

function TransformFields() {
  const style = useStyle("transform");
  const transform = parseTransform(style.value ?? "");
  if (transform === null)
    return (
      <RowShell property="transform" stacked style={style}>
        <RawValue style={style} note={t("inspector.transform.raw")} />
      </RowShell>
    );
  const field = (
    key: keyof Transform,
    label: string,
    options: { units?: readonly string[]; unit?: string; step?: number },
    also?: keyof Transform,
  ) => {
    const next = (value: string): Transform => ({
      ...transform,
      [key]: value,
      // One scale box drives both axes until they are set apart.
      ...(also && transform[also] === transform[key] ? { [also]: value } : {}),
    });
    return (
      <PartNumber
        label={label}
        ariaLabel={`transform ${label}`}
        testId={`transform-${key}`}
        value={transform[key]}
        units={options.units}
        unit={options.unit}
        step={options.step}
        onPreview={(value) => style.preview(formatTransform(next(value)) || "none")}
        onCommit={(value) => style.commit(formatTransform(next(value)))}
      />
    );
  };
  return (
    <RowShell property="transform" stacked style={style}>
      <div className="insp-transform" data-testid="transform">
        {field("x", "translate x", { units: LENGTH_UNITS, unit: "px" })}
        {field("y", "translate y", { units: LENGTH_UNITS, unit: "px" })}
        {field("rotate", "rotate", { units: ANGLE_UNITS, unit: "deg" })}
        {field("scaleX", "scale x", { step: 0.01 }, "scaleY")}
        {field("scaleY", "scale y", { step: 0.01 })}
      </div>
    </RowShell>
  );
}

const TRANSITION_PROPERTIES = [
  "all",
  "opacity",
  "transform",
  "color",
  "background-color",
  "border-color",
  "box-shadow",
  "filter",
  "width",
  "height",
] as const;
const TIME_UNITS = ["ms", "s"] as const;

function Transitions() {
  const style = useStyle("transition");
  const transitions = parseTransitions(style.value ?? "");
  const write = (next: readonly Transition[]) => formatTransitions(next);
  const replace = (index: number, patch: Partial<Transition>) =>
    (transitions ?? []).map((item, at) => (at === index ? { ...item, ...patch } : item));
  return (
    <RowShell
      property="transition"
      stacked
      style={style}
      actions={
        transitions && (
          <AddButton
            label={t("inspector.transition.add")}
            testId="transition-add"
            onClick={() => style.commit(write([...transitions, NEW_TRANSITION]))}
          />
        )
      }
    >
      {transitions === null ? (
        <RawValue style={style} note={t("inspector.raw.note")} />
      ) : transitions.length === 0 ? (
        <Empty>{t("inspector.transition.empty")}</Empty>
      ) : (
        <div className="insp-items" data-testid="transitions">
          {transitions.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a transition is its place in the list
            <div className="insp-item" key={index} data-testid={`transition-${index}`}>
              <div className="insp-item-head">
                <Select
                  ariaLabel={t("inspector.transition.property", { index: index + 1 })}
                  data-testid={`transition-property-${index}`}
                  size="sm"
                  value={item.property}
                  options={TRANSITION_PROPERTIES.map((value) => ({ value, label: value }))}
                  onChange={(property) => style.commit(write(replace(index, { property })))}
                />
                <IconButton
                  size="sm"
                  label={t("inspector.transition.remove", { index: index + 1 })}
                  data-testid={`transition-remove-${index}`}
                  onClick={() => style.commit(write(transitions.filter((_, at) => at !== index)))}
                >
                  <X size={11} />
                </IconButton>
              </div>
              <div className="insp-triple">
                <PartNumber
                  label="duration"
                  ariaLabel={t("inspector.transition.duration", { index: index + 1 })}
                  testId={`transition-duration-${index}`}
                  value={item.duration}
                  units={TIME_UNITS}
                  unit="ms"
                  min={0}
                  step={item.duration.endsWith("ms") ? 10 : 0.01}
                  onCommit={(duration) => style.commit(write(replace(index, { duration })))}
                />
                <PartNumber
                  label="delay"
                  ariaLabel={t("inspector.transition.delay", { index: index + 1 })}
                  testId={`transition-delay-${index}`}
                  value={item.delay}
                  units={TIME_UNITS}
                  unit="ms"
                  step={item.delay.endsWith("ms") ? 10 : 0.01}
                  onCommit={(delay) => style.commit(write(replace(index, { delay })))}
                />
                <Part label="easing">
                  <Select
                    ariaLabel={t("inspector.transition.easing", { index: index + 1 })}
                    data-testid={`transition-easing-${index}`}
                    size="sm"
                    value={item.easing}
                    options={EASINGS.map((value) => ({ value, label: value }))}
                    onChange={(easing) => style.commit(write(replace(index, { easing })))}
                  />
                </Part>
              </div>
            </div>
          ))}
        </div>
      )}
    </RowShell>
  );
}

/** `filter` or `backdrop-filter` as a list of functions, each with its one value. */
function Filters({ property }: { property: "filter" | "backdrop-filter" }) {
  const style = useStyle(property);
  const filters = parseFilters(style.value ?? "");
  const write = (next: readonly FilterFunction[]) => formatFilters(next);
  const replace = (index: number, value: string) =>
    (filters ?? []).map((filter, at) => (at === index ? { ...filter, value } : filter));
  return (
    <RowShell property={property} stacked style={style}>
      {filters === null ? (
        <RawValue style={style} note={t("inspector.raw.note")} />
      ) : (
        <div className="insp-items" data-testid={`filters-${property}`}>
          {filters.map((filter, index) => {
            const known = FILTERS[filter.name];
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a filter is its place in the list
              <div className="insp-filter" key={index} data-testid={`${property}-${index}`}>
                <span className="style-name">{filter.name}</span>
                {known ? (
                  <NumberField
                    ariaLabel={`${property} ${filter.name}`}
                    data-testid={`${property}-value-${index}`}
                    value={filter.value}
                    defaultUnit={known.unit}
                    step={known.step}
                    min={known.min}
                    max={known.max}
                    onScrub={(value) => style.preview(write(replace(index, value)))}
                    onCommit={(value) => style.commit(write(replace(index, value)))}
                  />
                ) : (
                  <Input
                    mono
                    aria-label={`${property} ${filter.name}`}
                    value={filter.value}
                    onCommit={(value) => {
                      if (value.trim() !== "") style.commit(write(replace(index, value.trim())));
                    }}
                  />
                )}
                <IconButton
                  size="sm"
                  label={t("inspector.filter.remove", { name: filter.name })}
                  data-testid={`${property}-remove-${index}`}
                  onClick={() => style.commit(write(filters.filter((_, at) => at !== index)))}
                >
                  <X size={11} />
                </IconButton>
              </div>
            );
          })}
          <Select
            ariaLabel={t("inspector.filter.add", { property })}
            data-testid={`${property}-add`}
            size="sm"
            value=""
            placeholder={t("inspector.filter.add", { property })}
            options={Object.keys(FILTERS).map((name) => ({ value: name, label: name }))}
            onChange={(name) =>
              style.commit(write([...filters, { name, value: FILTERS[name]?.initial ?? "" }]))
            }
          />
        </div>
      )}
    </RowShell>
  );
}

const CURSORS = [
  "auto",
  "default",
  "pointer",
  "text",
  "move",
  "grab",
  "grabbing",
  "not-allowed",
  "crosshair",
  "zoom-in",
  "zoom-out",
  "help",
  "wait",
  "none",
] as const;

const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

export function EffectsSection() {
  return (
    <Section
      name="effects"
      title={t("inspector.effects")}
      properties={EFFECTS_PROPERTIES}
      advanced={() => (
        <>
          <Filters property="filter" />
          <Filters property="backdrop-filter" />
          <Choice property="mix-blend-mode" options={BLEND_MODES} />
          <Choice property="cursor" options={CURSORS} />
          <Choice
            property="transform-origin"
            options={["center", "top", "bottom", "left", "right", "top left", "top right"]}
          />
          <Choice property="pointer-events" options={["auto", "none"]} />
          <Choice property="visibility" options={["visible", "hidden"]} />
        </>
      )}
    >
      <Opacity />
      <Shadows />
      <TransformFields />
      <Transitions />
    </Section>
  );
}
