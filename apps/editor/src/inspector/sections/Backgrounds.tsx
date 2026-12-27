import { IconButton, Input, NumberField, Segmented, Select } from "@pagestead/ui";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Image, Plus, X } from "lucide-react";
import type * as React from "react";
import { useRef, useState } from "react";
import { t } from "../../i18n.ts";
import { ColorField } from "../ColorPicker.tsx";
import {
  BACKGROUND_PROPERTIES,
  type BackgroundLayer,
  cssUrl,
  formatGradient,
  formatLayers,
  type Gradient,
  type GradientStop,
  layerKind,
  parseGradient,
  parseLayers,
  stopPercents,
  urlOf,
} from "../css-values.ts";
import { Choice, Color, Part, Raw, RowShell, Section } from "../rows.tsx";
import { commitStyle, previewStyle } from "../state.ts";
import { useStyle, useValues } from "../use-style.ts";

export const BACKGROUND_SECTION_PROPERTIES = [
  "background-color",
  ...BACKGROUND_PROPERTIES,
] as const;

/** How a new image fills its box until told otherwise: whole, centred, once. */
const IMAGE_DEFAULTS = { size: "cover", position: "center", repeat: "no-repeat" };

const NEW_LAYERS: Record<"linear" | "radial", BackgroundLayer> = {
  linear: {
    image: "linear-gradient(180deg, #ff7500 0%, #ffd9b8 100%)",
    size: "",
    position: "",
    repeat: "",
  },
  radial: {
    image: "radial-gradient(circle at center, #ff7500 0%, #ffd9b8 100%)",
    size: "",
    position: "",
    repeat: "",
  },
};

const SIDE_ANGLES: Record<string, number> = {
  "to top": 0,
  "to top right": 45,
  "to right": 90,
  "to bottom right": 135,
  "to bottom": 180,
  "to bottom left": 225,
  "to left": 270,
  "to top left": 315,
};

const SHAPES = [
  "circle at center",
  "ellipse at center",
  "circle at top",
  "circle at bottom",
  "circle at left",
  "circle at right",
  "circle at top left",
  "circle at top right",
  "circle at bottom left",
  "circle at bottom right",
  "closest-side",
  "farthest-corner",
] as const;

const round = (n: number) => Math.round(n * 10) / 10;

/** Every stop given the place it is drawn at, so moving one cannot shift the others. */
function pinned(stops: readonly GradientStop[], percents: readonly number[]): GradientStop[] {
  return stops.map((stop, index) => ({ ...stop, position: `${round(percents[index] ?? 0)}%` }));
}

/**
 * The stops of a gradient on its own line: drag a handle to move a stop, click the
 * line to add one. Below it, each stop's color and position as fields.
 */
function Stops(props: {
  gradient: Gradient;
  onPreview(gradient: Gradient): void;
  onCommit(gradient: Gradient): void;
}) {
  const { gradient } = props;
  const { stops } = gradient;
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; index: number; latest: GradientStop[] } | null>(null);
  const percents = stopPercents(stops);
  const withStops = (next: GradientStop[]): Gradient => ({ ...gradient, stops: next });
  const sorted = (list: GradientStop[]) =>
    [...list].sort((a, b) => Number.parseFloat(a.position) - Number.parseFloat(b.position));

  const percentAt = (clientX: number) => {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return round(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
  };

  const replace = (index: number, patch: Partial<GradientStop>) =>
    stops.map((stop, at) => (at === index ? { ...stop, ...patch } : stop));

  return (
    <div className="insp-stack">
      {percents && (
        <div
          ref={bar}
          className="insp-stops"
          data-testid="gradient-stops"
          style={{
            backgroundImage: `linear-gradient(to right, ${pinned(stops, percents)
              .map((stop) => `${stop.color} ${stop.position}`)
              .join(", ")})`,
          }}
          title={t("inspector.gradient.addHint")}
          onPointerDown={(event) => {
            // A press on the line itself (not on a handle) adds a stop there.
            if (event.button !== 0 || event.target !== event.currentTarget) return;
            const at = percentAt(event.clientX);
            const base = pinned(stops, percents);
            const nearest = base.reduce((best, stop) =>
              Math.abs(Number.parseFloat(stop.position) - at) <
              Math.abs(Number.parseFloat(best.position) - at)
                ? stop
                : best,
            );
            props.onCommit(
              withStops(sorted([...base, { color: nearest.color, position: `${at}%` }])),
            );
          }}
        >
          {stops.map((stop, index) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: a stop is its place in the list
              key={index}
              type="button"
              className="insp-stop"
              data-testid={`gradient-stop-${index}`}
              aria-label={t("inspector.gradient.stop", {
                index: index + 1,
                position: round(percents[index] ?? 0),
              })}
              style={{ left: `${percents[index] ?? 0}%`, background: stop.color }}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                  pointerId: event.pointerId,
                  index,
                  latest: pinned(stops, percents),
                };
              }}
              onPointerMove={(event) => {
                const session = drag.current;
                if (!session || session.pointerId !== event.pointerId) return;
                const at = `${percentAt(event.clientX)}%`;
                if (session.latest[session.index]?.position === at) return;
                session.latest = session.latest.map((item, i) =>
                  i === session.index ? { ...item, position: at } : item,
                );
                props.onPreview(withStops(session.latest));
              }}
              onPointerUp={(event) => {
                const session = drag.current;
                if (!session || session.pointerId !== event.pointerId) return;
                drag.current = null;
                props.onCommit(withStops(sorted(session.latest)));
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
              onKeyDown={(event: React.KeyboardEvent) => {
                const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (step === 0) return;
                event.preventDefault();
                const base = pinned(stops, percents);
                const at = Math.min(
                  100,
                  Math.max(0, (percents[index] ?? 0) + step * (event.shiftKey ? 10 : 1)),
                );
                base[index] = { ...base[index]!, position: `${round(at)}%` };
                props.onCommit(withStops(sorted(base)));
              }}
            />
          ))}
        </div>
      )}
      <div className="insp-stop-list">
        {stops.map((stop, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a stop is its place in the list
          <div className="insp-stop-row" key={index} data-testid={`gradient-row-${index}`}>
            <ColorField
              ariaLabel={t("inspector.gradient.stopColor", { index: index + 1 })}
              data-testid={`gradient-color-${index}`}
              value={stop.color}
              onPreview={(color) => props.onPreview(withStops(replace(index, { color })))}
              onCommit={(color) => {
                if (color !== "") props.onCommit(withStops(replace(index, { color })));
              }}
            />
            <NumberField
              ariaLabel={t("inspector.gradient.stopPosition", { index: index + 1 })}
              data-testid={`gradient-position-${index}`}
              value={stop.position}
              placeholder={percents ? `${round(percents[index] ?? 0)}%` : ""}
              defaultUnit="%"
              step={1}
              onScrub={(position) => props.onPreview(withStops(replace(index, { position })))}
              onCommit={(position) => props.onCommit(withStops(replace(index, { position })))}
            />
            <IconButton
              size="sm"
              label={t("inspector.gradient.removeStop", { index: index + 1 })}
              disabled={stops.length <= 2}
              onClick={() => props.onCommit(withStops(stops.filter((_, at) => at !== index)))}
            >
              <X size={11} />
            </IconButton>
          </div>
        ))}
      </div>
    </div>
  );
}

function GradientEditor(props: {
  gradient: Gradient;
  onPreview(gradient: Gradient): void;
  onCommit(gradient: Gradient): void;
}) {
  const { gradient } = props;
  const angle = /^[+-]?[\d.]+deg$/i.test(gradient.direction)
    ? gradient.direction
    : `${SIDE_ANGLES[gradient.direction.toLowerCase()] ?? 180}deg`;
  return (
    <div className="insp-stack">
      <div className="insp-pair">
        <Part label={t("inspector.gradient.type")}>
          <Segmented
            ariaLabel={t("inspector.gradient.type")}
            size="sm"
            value={gradient.kind}
            onChange={(kind) =>
              props.onCommit({
                ...gradient,
                kind: kind as Gradient["kind"],
                direction: kind === "linear" ? "180deg" : "circle at center",
              })
            }
            options={[
              { value: "linear", label: t("inspector.gradient.linear") },
              { value: "radial", label: t("inspector.gradient.radial") },
            ]}
          />
        </Part>
        {gradient.kind === "linear" ? (
          <Part label={t("inspector.gradient.angle")}>
            <NumberField
              ariaLabel={t("inspector.gradient.angle")}
              data-testid="gradient-angle"
              value={angle}
              defaultUnit="deg"
              step={1}
              onScrub={(direction) => props.onPreview({ ...gradient, direction })}
              onCommit={(direction) => props.onCommit({ ...gradient, direction })}
            />
          </Part>
        ) : (
          <Part label={t("inspector.gradient.shape")}>
            <Select
              ariaLabel={t("inspector.gradient.shape")}
              data-testid="gradient-shape"
              size="sm"
              value={gradient.direction}
              options={SHAPES.map((value) => ({ value, label: value }))}
              onChange={(direction) => props.onCommit({ ...gradient, direction })}
            />
          </Part>
        )}
      </div>
      <Stops gradient={gradient} onPreview={props.onPreview} onCommit={props.onCommit} />
    </div>
  );
}

const SIZES = ["auto", "cover", "contain", "100% 100%", "50%"] as const;
const POSITIONS = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "top left",
  "top right",
  "bottom left",
  "bottom right",
] as const;
const REPEATS = ["repeat", "no-repeat", "repeat-x", "repeat-y", "space", "round"] as const;

function LayerEditor(props: {
  layer: BackgroundLayer;
  index: number;
  onPreview(layer: BackgroundLayer): void;
  onCommit(layer: BackgroundLayer): void;
}) {
  const { layer, index } = props;
  const url = urlOf(layer.image);
  const gradient = url === null ? parseGradient(layer.image) : null;
  const list = (
    key: "size" | "position" | "repeat",
    options: readonly string[],
    initial: string,
  ) => (
    <Part label={`background-${key}`}>
      <Select
        ariaLabel={`background-${key}`}
        data-testid={`layer-${key}-${index}`}
        size="sm"
        value={layer[key]}
        placeholder={initial}
        options={options.map((value) => ({ value, label: value }))}
        onChange={(value) => props.onCommit({ ...layer, [key]: value })}
      />
    </Part>
  );
  return (
    <div className="insp-layer-body">
      {url !== null ? (
        <Part label={t("inspector.background.url")}>
          <Input
            mono
            aria-label={t("inspector.background.url")}
            data-testid={`layer-url-${index}`}
            value={url}
            placeholder="https://… or /assets/photo.jpg"
            onCommit={(value) => {
              if (value.trim() !== "") props.onCommit({ ...layer, image: cssUrl(value) });
            }}
          />
        </Part>
      ) : gradient ? (
        <GradientEditor
          gradient={gradient}
          onPreview={(next) => props.onPreview({ ...layer, image: formatGradient(next) })}
          onCommit={(next) => props.onCommit({ ...layer, image: formatGradient(next) })}
        />
      ) : (
        <Part label="background-image">
          <Input
            mono
            aria-label="background-image"
            data-testid={`layer-raw-${index}`}
            value={layer.image}
            onCommit={(value) => {
              if (value.trim() !== "") props.onCommit({ ...layer, image: value.trim() });
            }}
          />
        </Part>
      )}
      <div className="insp-pair">
        {list("size", SIZES, "auto")}
        {list("repeat", REPEATS, "repeat")}
      </div>
      {list("position", POSITIONS, "0% 0%")}
    </div>
  );
}

/** What a layer is, in a few words, for its row in the list. */
function layerSummary(layer: BackgroundLayer): string {
  const kind = layerKind(layer.image);
  if (kind === "image") return urlOf(layer.image) || t("inspector.background.noUrl");
  if (kind === "linear") return t("inspector.background.linear");
  if (kind === "radial") return t("inspector.background.radial");
  return layer.image;
}

/**
 * The background images of the element as a list of layers, the first on top. A layer
 * is an image by URL or a gradient; each has its own size, position and repeat. The
 * list is written as the four `background-*` properties in one step.
 */
function Layers() {
  const image = useStyle("background-image");
  const values = useValues(BACKGROUND_PROPERTIES);
  const [open, setOpen] = useState<number | null>(null);
  // An image layer exists once it has an address: `url("")` would fetch the page itself.
  const [draft, setDraft] = useState(false);
  const layers = parseLayers(
    values["background-image"],
    values["background-size"],
    values["background-position"],
    values["background-repeat"],
  );
  const commit = (next: readonly BackgroundLayer[]) => commitStyle(formatLayers(next));
  const replace = (index: number, layer: BackgroundLayer) =>
    layers.map((other, at) => (at === index ? layer : other));
  const move = (index: number, delta: -1 | 1) => {
    const next = [...layers];
    const [layer] = next.splice(index, 1);
    if (!layer) return;
    next.splice(index + delta, 0, layer);
    commit(next);
    setOpen((current) => (current === index ? index + delta : current));
  };
  const add = (kind: keyof typeof NEW_LAYERS) => {
    commit([NEW_LAYERS[kind], ...layers]);
    setOpen(0);
  };
  return (
    <RowShell
      property="background-image"
      stacked
      style={{
        ...image,
        // The list is four properties; clearing it clears all of them.
        reset: () =>
          commitStyle(Object.fromEntries(BACKGROUND_PROPERTIES.map((property) => [property, ""]))),
      }}
      actions={
        <>
          <IconButton
            size="sm"
            label={t("inspector.background.addImage")}
            onClick={() => setDraft(true)}
            data-testid="layer-add-image"
          >
            <Image size={12} />
          </IconButton>
          <IconButton
            size="sm"
            label={t("inspector.background.addLinear")}
            onClick={() => add("linear")}
            data-testid="layer-add-linear"
          >
            <span className="insp-grad-icon" data-kind="linear" />
          </IconButton>
          <IconButton
            size="sm"
            label={t("inspector.background.addRadial")}
            onClick={() => add("radial")}
            data-testid="layer-add-radial"
          >
            <span className="insp-grad-icon" data-kind="radial" />
          </IconButton>
        </>
      }
    >
      {draft && (
        <div className="insp-layer" data-testid="layer-draft">
          <div className="insp-layer-head">
            <span className="insp-layer-toggle">
              <Image size={11} />
              <span className="insp-layer-name">{t("inspector.background.newImage")}</span>
            </span>
            <IconButton
              size="sm"
              label={t("inspector.background.discard")}
              onClick={() => setDraft(false)}
            >
              <X size={11} />
            </IconButton>
          </div>
          <div className="insp-layer-body">
            <Part label={t("inspector.background.url")}>
              <Input
                mono
                autoFocus
                aria-label={t("inspector.background.url")}
                data-testid="layer-url-draft"
                value=""
                placeholder="https://… or /assets/photo.jpg"
                onCommit={(value) => {
                  if (value.trim() === "") return;
                  commit([{ image: cssUrl(value), ...IMAGE_DEFAULTS }, ...layers]);
                  setDraft(false);
                  setOpen(0);
                }}
              />
            </Part>
          </div>
        </div>
      )}
      {layers.length === 0 ? (
        !draft && (
          <p className="insp-note insp-empty" data-testid="layers-empty">
            <Plus size={11} /> {t("inspector.background.empty")}
          </p>
        )
      ) : (
        <div className="insp-layers" data-testid="layers">
          {layers.map((layer, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a layer is its place in the stack
            <div className="insp-layer" key={index} data-testid={`layer-${index}`}>
              <div className="insp-layer-head">
                <button
                  type="button"
                  className="insp-layer-toggle"
                  aria-expanded={open === index}
                  onClick={() => setOpen(open === index ? null : index)}
                >
                  {open === index ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  <span className="insp-layer-thumb" style={{ backgroundImage: layer.image }} />
                  <span className="insp-layer-name">{layerSummary(layer)}</span>
                </button>
                <IconButton
                  size="sm"
                  label={t("inspector.list.up")}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={11} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t("inspector.list.down")}
                  disabled={index === layers.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={11} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t("inspector.background.remove", { index: index + 1 })}
                  data-testid={`layer-remove-${index}`}
                  onClick={() => {
                    commit(layers.filter((_, at) => at !== index));
                    setOpen(null);
                  }}
                >
                  <X size={11} />
                </IconButton>
              </div>
              {open === index && (
                <LayerEditor
                  layer={layer}
                  index={index}
                  onPreview={(next) => previewStyle(formatLayers(replace(index, next)))}
                  onCommit={(next) => commit(replace(index, next))}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </RowShell>
  );
}

export function BackgroundSection() {
  return (
    <Section
      name="background"
      title={t("inspector.background")}
      properties={BACKGROUND_SECTION_PROPERTIES}
      advanced={() => (
        <>
          <Raw property="background" stacked placeholder="none" />
          <Choice
            property="background-clip"
            options={["border-box", "padding-box", "content-box", "text"]}
          />
          <Choice
            property="background-origin"
            options={["padding-box", "border-box", "content-box"]}
          />
          <Choice property="background-attachment" options={["scroll", "fixed", "local"]} />
          <Choice
            property="background-blend-mode"
            options={["normal", "multiply", "screen", "overlay", "darken", "lighten", "soft-light"]}
          />
        </>
      )}
    >
      <Color property="background-color" />
      <Layers />
    </Section>
  );
}
