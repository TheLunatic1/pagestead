import { IconButton, NumberField, Segmented, Select } from "@pagestead/ui";
import {
  Link2,
  Link2Off,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Square,
} from "lucide-react";
import { t } from "../../i18n.ts";
import { ColorField } from "../ColorPicker.tsx";
import { expandBox } from "../css-values.ts";
import {
  Choice,
  Color,
  Group,
  LENGTH_UNITS,
  Length,
  NumControl,
  Raw,
  RowShell,
  Section,
  StyleRow,
} from "../rows.tsx";
import { type BorderSide, commitSide, inspector, useInspector } from "../state.ts";
import { type Side, type StyleBinding, useBox } from "../use-style.ts";

const SIDES = ["top", "right", "bottom", "left"] as const;
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
const STYLES = ["none", "solid", "dashed", "dotted", "double", "groove", "ridge"] as const;

type Four = readonly [string, string, string, string];
type Part = "width" | "style" | "color";

const longhands = (part: Part): Four =>
  SIDES.map((side) => `border-${side}-${part}`) as unknown as Four;
const RADII = CORNERS.map((corner) => `border-${corner}-radius`) as unknown as Four;

export const BORDER_PROPERTIES = [
  "border",
  "border-width",
  "border-style",
  "border-color",
  "border-radius",
  ...longhands("width"),
  ...longhands("style"),
  ...longhands("color"),
  ...RADII,
] as const;

const four = (shorthand: string): readonly Side[] =>
  [0, 1, 2, 3].map((index) => ({ shorthand, part: (value) => expandBox(value)?.[index] }));

const SIDE_PARTS: Record<Part, readonly Side[]> = {
  width: four("border-width"),
  style: four("border-style"),
  color: four("border-color"),
};
const CORNER_PARTS = four("border-radius");

const SIDE_OPTIONS = [
  { value: "all", label: t("inspector.border.all"), icon: <Square size={13} /> },
  { value: "top", label: t("inspector.border.top"), icon: <PanelTop size={13} /> },
  { value: "right", label: t("inspector.border.right"), icon: <PanelRight size={13} /> },
  { value: "bottom", label: t("inspector.border.bottom"), icon: <PanelBottom size={13} /> },
  { value: "left", label: t("inspector.border.left"), icon: <PanelLeft size={13} /> },
];

function control(part: Part, property: string, style: StyleBinding) {
  if (part === "width")
    return <NumControl property={property} style={style} units={LENGTH_UNITS} unit="px" min={0} />;
  if (part === "style")
    return (
      <Select
        ariaLabel={property}
        data-testid={`style-${property}`}
        size="sm"
        value={style.value ?? ""}
        placeholder={style.placeholder || "—"}
        options={STYLES.map((value) => ({ value, label: value }))}
        onChange={style.commit}
      />
    );
  return (
    <ColorField
      ariaLabel={property}
      data-testid={`style-${property}`}
      value={style.value ?? ""}
      placeholder={style.placeholder}
      onPreview={style.preview}
      onCommit={style.commit}
    />
  );
}

/** One part of the border on all four sides at once. */
function AllSides({ part }: { part: Part }) {
  const property = `border-${part}`;
  const style = useBox(property, longhands(part));
  return (
    <RowShell
      property={property}
      style={style}
      scrub={part === "width" ? { unit: "px", min: 0 } : undefined}
    >
      {control(part, property, style)}
    </RowShell>
  );
}

/** One part of the border on one side; the other three keep what they have. */
function OneSide({ part, index }: { part: Part; index: number }) {
  const shorthand = `border-${part}`;
  const names = longhands(part);
  const property = names[index]!;
  return (
    <StyleRow property={property} side={SIDE_PARTS[part][index]}>
      {(style) =>
        control(part, property, {
          ...style,
          commit: (value) => {
            commitSide(shorthand, names, index, value.trim());
          },
        })
      }
    </StyleRow>
  );
}

function Radius() {
  const linked = useInspector((s) => s.linked.radius);
  const all = useBox("border-radius", RADII);
  const toggle = (
    <IconButton
      size="sm"
      label={t(linked ? "inspector.radius.unlink" : "inspector.radius.link")}
      active={linked}
      onClick={() => inspector.set({ linked: { ...inspector.get().linked, radius: !linked } })}
      data-testid="link-radius"
    >
      {linked ? <Link2 size={11} /> : <Link2Off size={11} />}
    </IconButton>
  );
  if (linked)
    return (
      <RowShell
        property="border-radius"
        style={all}
        scrub={{ unit: "px", min: 0 }}
        actions={toggle}
      >
        <NumberField
          ariaLabel="border-radius"
          data-testid="style-border-radius"
          value={all.value ?? ""}
          placeholder={all.placeholder}
          units={LENGTH_UNITS}
          defaultUnit="px"
          min={0}
          onScrub={all.preview}
          onCommit={all.commit}
        />
      </RowShell>
    );
  return (
    <Group title="border-radius" action={toggle}>
      <div className="grid-2">
        {CORNERS.map((corner, index) => (
          <Length
            key={corner}
            property={`border-${corner}-radius`}
            side={CORNER_PARTS[index]}
            min={0}
          />
        ))}
      </div>
    </Group>
  );
}

export function BorderSection() {
  const side = useInspector((s) => s.borderSide);
  const index = SIDES.indexOf(side as (typeof SIDES)[number]);
  const parts: readonly Part[] = ["width", "style", "color"];
  return (
    <Section
      name="border"
      title={t("inspector.border")}
      properties={BORDER_PROPERTIES}
      advanced={() => (
        <>
          <Raw property="border" stacked placeholder="1px solid currentColor" />
          <Group title="outline">
            <Length property="outline-width" min={0} />
            <Choice property="outline-style" options={STYLES} />
            <Color property="outline-color" />
            <Length property="outline-offset" />
          </Group>
        </>
      )}
    >
      <div className="insp-sides" data-testid="border-sides">
        <span className="ui-micro">{t("inspector.border.side")}</span>
        <Segmented
          ariaLabel={t("inspector.border.side")}
          size="sm"
          value={side}
          onChange={(value) => inspector.set({ borderSide: value as BorderSide })}
          options={SIDE_OPTIONS}
        />
      </div>
      {parts.map((part) =>
        index < 0 ? (
          <AllSides key={part} part={part} />
        ) : (
          <OneSide key={`${part}-${index}`} part={part} index={index} />
        ),
      )}
      <Radius />
    </Section>
  );
}
