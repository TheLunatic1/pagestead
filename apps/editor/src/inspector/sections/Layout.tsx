import type { Document } from "@pagestead/schema";
import { IconButton, Input, NumberField, type SegmentedOption } from "@pagestead/ui";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignHorizontalSpaceAround,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalSpaceAround,
  AlignVerticalSpaceBetween,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Baseline,
  Minus,
  Plus,
  StretchHorizontal,
  StretchVertical,
  X,
} from "lucide-react";
import { useCallback } from "react";
import { t } from "../../i18n.ts";
import { useDoc } from "../../session.ts";
import { resolveStyle } from "../../style-origin.ts";
import { formatTracks, parseSpan, parseTracks, splitTop } from "../css-values.ts";
import { Choice, Group, Length, Num, Raw, Section, StyleRow, Toggle } from "../rows.tsx";
import { selectedElements } from "../state.ts";
import { type Side, type StyleBinding, useScope, useStyle } from "../use-style.ts";

export const LAYOUT_PROPERTIES = [
  "display",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "gap",
  "grid-template-columns",
  "grid-template-rows",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "order",
  "align-self",
  "grid-column",
  "grid-row",
] as const;

const text = (...values: string[]): SegmentedOption[] =>
  values.map((value) => ({ value, label: value }));

const DISPLAY = text("block", "flex", "grid", "inline", "none");

const DIRECTION: SegmentedOption[] = [
  { value: "row", label: "row", icon: <ArrowRight size={13} /> },
  { value: "column", label: "column", icon: <ArrowDown size={13} /> },
  { value: "row-reverse", label: "row-reverse", icon: <ArrowLeft size={13} /> },
  { value: "column-reverse", label: "column-reverse", icon: <ArrowUp size={13} /> },
];

/** Main-axis icons: drawn along the row, or down the column. */
function justifyOptions(column: boolean): SegmentedOption[] {
  const size = 13;
  return [
    {
      value: "flex-start",
      label: "flex-start",
      icon: column ? (
        <AlignVerticalJustifyStart size={size} />
      ) : (
        <AlignHorizontalJustifyStart size={size} />
      ),
    },
    {
      value: "center",
      label: "center",
      icon: column ? (
        <AlignVerticalJustifyCenter size={size} />
      ) : (
        <AlignHorizontalJustifyCenter size={size} />
      ),
    },
    {
      value: "flex-end",
      label: "flex-end",
      icon: column ? (
        <AlignVerticalJustifyEnd size={size} />
      ) : (
        <AlignHorizontalJustifyEnd size={size} />
      ),
    },
    {
      value: "space-between",
      label: "space-between",
      icon: column ? (
        <AlignVerticalSpaceBetween size={size} />
      ) : (
        <AlignHorizontalSpaceBetween size={size} />
      ),
    },
    {
      value: "space-around",
      label: "space-around",
      icon: column ? (
        <AlignVerticalSpaceAround size={size} />
      ) : (
        <AlignHorizontalSpaceAround size={size} />
      ),
    },
    {
      value: "space-evenly",
      label: "space-evenly",
      icon: column ? (
        <AlignVerticalDistributeCenter size={size} />
      ) : (
        <AlignHorizontalDistributeCenter size={size} />
      ),
    },
  ];
}

/** Cross-axis icons: across the row (vertical), or across the column (horizontal). */
function alignOptions(column: boolean, start = "flex-start", end = "flex-end"): SegmentedOption[] {
  const size = 13;
  return [
    {
      value: "stretch",
      label: "stretch",
      icon: column ? <StretchHorizontal size={size} /> : <StretchVertical size={size} />,
    },
    {
      value: start,
      label: start,
      icon: column ? <AlignStartVertical size={size} /> : <AlignStartHorizontal size={size} />,
    },
    {
      value: "center",
      label: "center",
      icon: column ? <AlignCenterVertical size={size} /> : <AlignCenterHorizontal size={size} />,
    },
    {
      value: end,
      label: end,
      icon: column ? <AlignEndVertical size={size} /> : <AlignEndHorizontal size={size} />,
    },
    { value: "baseline", label: "baseline", icon: <Baseline size={size} /> },
  ];
}

/** What the value shows as when nothing is declared here: the browser's computed one. */
const shown = (style: StyleBinding) => style.value ?? (style.mixed ? "" : style.placeholder);

function FlexControls() {
  const column = shown(useStyle("flex-direction")).startsWith("column");
  return (
    <>
      <Toggle property="flex-direction" options={DIRECTION} />
      <Toggle property="justify-content" options={justifyOptions(column)} />
      <Toggle property="align-items" options={alignOptions(column)} />
      <Toggle property="flex-wrap" options={text("nowrap", "wrap", "wrap-reverse")} stacked />
      <Length property="gap" min={0} />
    </>
  );
}

const TRACK_UNITS = ["fr", "px", "%", "rem", "em"] as const;
const TRACK_KEYWORDS = ["auto", "min-content", "max-content"] as const;

function trackKeyword(value: string): string {
  const match = /^[+-]?(?:\d+\.?\d*|\.\d+)([a-z-]+)$/i.exec(value);
  return match?.[1] !== undefined && (TRACK_KEYWORDS as readonly string[]).includes(match[1])
    ? match[1]
    : value;
}

/**
 * A grid template as a list of tracks: each has a size and a unit, one button adds a
 * track and one removes it. A template the list cannot show is edited as text.
 */
function TrackEditor({ property }: { property: "grid-template-columns" | "grid-template-rows" }) {
  return (
    <StyleRow property={property} stacked>
      {(style) => <Tracks property={property} style={style} />}
    </StyleRow>
  );
}

function Tracks({ property, style }: { property: string; style: StyleBinding }) {
  const tracks = parseTracks(style.value ?? "");
  if (tracks === null)
    return (
      <div className="insp-stack">
        <Input
          mono
          aria-label={property}
          data-testid={`style-${property}`}
          value={style.value ?? ""}
          onCommit={(value) => style.commit(value.trim())}
        />
        <p className="insp-note">{t("inspector.grid.raw")}</p>
      </div>
    );
  const write = (next: readonly string[]) => formatTracks(next);
  const replace = (index: number, value: string) =>
    tracks.map((track, at) => (at === index ? value : track));
  const kind = property.endsWith("columns") ? "column" : "row";
  return (
    <div className="insp-tracks" data-testid={`tracks-${kind}`}>
      <div className="insp-tracks-bar">
        <IconButton
          size="sm"
          label={t("inspector.grid.remove", { kind })}
          disabled={tracks.length === 0}
          onClick={() => style.commit(write(tracks.slice(0, -1)))}
          data-testid={`track-less-${kind}`}
        >
          <Minus size={12} />
        </IconButton>
        <span className="insp-tracks-count" data-testid={`track-count-${kind}`}>
          {tracks.length}
        </span>
        <IconButton
          size="sm"
          label={t("inspector.grid.add", { kind })}
          onClick={() => style.commit(write([...tracks, tracks[tracks.length - 1] ?? "1fr"]))}
          data-testid={`track-more-${kind}`}
        >
          <Plus size={12} />
        </IconButton>
        <span className="insp-note insp-tracks-hint">
          {style.value === undefined && style.placeholder !== ""
            ? t("inspector.grid.computed")
            : ""}
        </span>
      </div>
      {tracks.length > 0 && (
        <div className="insp-tracks-list">
          {tracks.map((track, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a track is its position in the template
            <div className="insp-track" key={index}>
              <NumberField
                ariaLabel={t("inspector.grid.track", { kind, index: index + 1 })}
                data-testid={`track-${kind}-${index}`}
                value={track}
                units={[...TRACK_UNITS, ...TRACK_KEYWORDS]}
                defaultUnit="fr"
                min={0}
                step={track.endsWith("fr") ? 0.1 : 1}
                label={<span className="insp-track-index">{index + 1}</span>}
                onScrub={(value) => style.preview(write(replace(index, value)))}
                onCommit={(value) => style.commit(write(replace(index, trackKeyword(value))))}
              />
              <IconButton
                size="sm"
                label={t("inspector.grid.removeTrack", { kind, index: index + 1 })}
                onClick={() => style.commit(write(tracks.filter((_, at) => at !== index)))}
              >
                <X size={11} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GridControls() {
  return (
    <>
      <TrackEditor property="grid-template-columns" />
      <TrackEditor property="grid-template-rows" />
      <Length property="gap" min={0} />
    </>
  );
}

/** `flex: 1 1 200px` read as its three longhands. */
function flexPart(index: number) {
  return (value: string): string | undefined => {
    const parts = splitTop(value.trim(), " ");
    const [first = ""] = parts;
    if (parts.length === 1) {
      if (first === "none") return ["0", "0", "auto"][index];
      if (first === "auto") return ["1", "1", "auto"][index];
      if (first === "initial") return ["0", "1", "auto"][index];
      // One number is the grow factor; one length is the basis.
      return /^[\d.]+$/.test(first) ? [first, "1", "0%"][index] : ["1", "1", first][index];
    }
    if (parts.length === 2) {
      const second = parts[1]!;
      return /^[\d.]+$/.test(second) ? [first, second, "0%"][index] : [first, "1", second][index];
    }
    return parts.length === 3 ? parts[index] : undefined;
  };
}

const FLEX: readonly Side[] = [0, 1, 2].map((index) => ({
  shorthand: "flex",
  part: flexPart(index),
}));

const SELF = alignOptions(false, "start", "end");

function FlexItems() {
  return (
    <div className="grid-2">
      <Num property="flex-grow" side={FLEX[0]} min={0} step={1} />
      <Num property="flex-shrink" side={FLEX[1]} min={0} step={1} />
      <Length property="flex-basis" side={FLEX[2]} min={0} keywords={["auto"]} />
    </div>
  );
}

/** What an item of either kind of parent can say about itself. */
function SharedItems() {
  return (
    <>
      <Toggle property="align-self" options={SELF} />
      <Num property="order" step={1} />
    </>
  );
}

/** How many tracks an item covers, as a number; any other placement is edited as text. */
function Span({ property }: { property: "grid-column" | "grid-row" }) {
  return (
    <StyleRow property={property}>
      {(style) => {
        const span = parseSpan(style.value ?? "");
        if (span === null)
          return (
            <Input
              mono
              aria-label={property}
              data-testid={`style-${property}`}
              value={style.value ?? ""}
              onCommit={(value) => style.commit(value.trim())}
            />
          );
        const write = (value: string) => {
          const count = Math.max(1, Math.round(Number.parseFloat(value) || 1));
          return `span ${count}`;
        };
        return (
          <NumberField
            ariaLabel={t("inspector.grid.span", { property })}
            data-testid={`style-${property}`}
            value={String(span)}
            min={1}
            step={1}
            label={<span className="insp-track-index">span</span>}
            onScrub={(value) => style.preview(write(value))}
            onCommit={(value) => style.commit(write(value))}
          />
        );
      }}
    </StyleRow>
  );
}

function GridItems() {
  return (
    <>
      <Span property="grid-column" />
      <Span property="grid-row" />
      <Choice property="justify-self" options={["stretch", "start", "center", "end"]} />
    </>
  );
}

/** How the parent of the first selected element lays out its children, as far as the document says. */
function useParentLayout(): "flex" | "grid" | "" {
  const scope = useScope();
  const select = useCallback(
    (doc: Document): "flex" | "grid" | "" => {
      const id = selectedElements(doc, scope.selection)[0];
      const parentId = id === undefined ? null : doc.nodes[id]!.parentId;
      const parent = parentId === null ? undefined : doc.nodes[parentId];
      if (!parent) return "";
      const display = resolveStyle(doc, parent, scope.breakpointId, "", "display").value ?? "";
      return display.includes("flex") ? "flex" : display.includes("grid") ? "grid" : "";
    },
    [scope],
  );
  return useDoc(select);
}

export function LayoutSection() {
  const display = shown(useStyle("display"));
  const flex = display.includes("flex");
  const grid = display.includes("grid");
  const parent = useParentLayout();
  return (
    <Section
      name="layout"
      title={t("inspector.layout")}
      properties={LAYOUT_PROPERTIES}
      advanced={() => (
        <>
          <Choice
            property="display"
            testId="display-all"
            options={[
              "block",
              "inline-block",
              "inline",
              "flex",
              "inline-flex",
              "grid",
              "inline-grid",
              "flow-root",
              "contents",
              "none",
            ]}
          />
          {(flex || grid) && (
            <>
              <Length property="row-gap" min={0} />
              <Length property="column-gap" min={0} />
              <Choice
                property="align-content"
                options={[
                  "normal",
                  "stretch",
                  "flex-start",
                  "center",
                  "flex-end",
                  "space-between",
                  "space-around",
                ]}
              />
            </>
          )}
          {grid && (
            <>
              <Choice property="justify-items" options={["stretch", "start", "center", "end"]} />
              <Choice property="align-items" options={["stretch", "start", "center", "end"]} />
              <Choice
                property="grid-auto-flow"
                options={["row", "column", "dense", "row dense", "column dense"]}
              />
              <Raw property="grid-auto-rows" placeholder="auto" />
              <Raw property="grid-auto-columns" placeholder="auto" />
            </>
          )}
          {parent === "" ? (
            <Group title={t("inspector.layout.child")}>
              <FlexItems />
              <GridItems />
              <SharedItems />
            </Group>
          ) : parent === "flex" ? (
            <Group title={t("inspector.layout.gridChild")}>
              <GridItems />
            </Group>
          ) : (
            <Group title={t("inspector.layout.flexChild")}>
              <FlexItems />
            </Group>
          )}
        </>
      )}
    >
      <Toggle property="display" options={DISPLAY} stacked />
      {flex && <FlexControls />}
      {grid && <GridControls />}
      {parent === "flex" && (
        <Group title={t("inspector.layout.flexChild")}>
          <FlexItems />
          <SharedItems />
        </Group>
      )}
      {parent === "grid" && (
        <Group title={t("inspector.layout.gridChild")}>
          <GridItems />
          <SharedItems />
        </Group>
      )}
    </Section>
  );
}
