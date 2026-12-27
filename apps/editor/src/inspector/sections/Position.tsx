import { Button } from "@pagestead/ui";
import { t } from "../../i18n.ts";
import { expandBox } from "../css-values.ts";
import { Choice, Group, Length, Num, Raw, Section, Toggle } from "../rows.tsx";
import { commitStyle } from "../state.ts";
import { type Side, useStyle } from "../use-style.ts";

const SIDES = ["top", "right", "bottom", "left"] as const;

export const POSITION_PROPERTIES = ["position", ...SIDES, "inset", "z-index"] as const;

/** Each offset read through `inset`, so `inset: 0` shows as four zeros. */
const INSET: readonly Side[] = SIDES.map((_, index) => ({
  shorthand: "inset",
  part: (value: string) => expandBox(value)?.[index],
}));

const POSITIONS = ["static", "relative", "absolute", "fixed", "sticky"].map((value) => ({
  value,
  label: value,
}));

/** Common ways to pin a positioned element, each one click. */
const PINS: readonly { key: "fill" | "top" | "bottom" | "clear"; sides: readonly string[] }[] = [
  { key: "fill", sides: ["0", "0", "0", "0"] },
  { key: "top", sides: ["0", "0", "", "0"] },
  { key: "bottom", sides: ["", "0", "0", "0"] },
  { key: "clear", sides: ["", "", "", ""] },
];

export function PositionSection() {
  const position = useStyle("position");
  const positioned = position.value !== undefined && position.value !== "static";
  const offsets = (
    <div className="grid-2">
      {SIDES.map((side, index) => (
        <Length key={side} property={side} side={INSET[index]} keywords={["auto"]} />
      ))}
    </div>
  );
  return (
    <Section
      name="position"
      title={t("inspector.position")}
      properties={POSITION_PROPERTIES}
      advanced={() => (
        <>
          {/* Offsets do nothing on a static element, so they wait here until it is positioned. */}
          {!positioned && offsets}
          <Group title={t("inspector.position.pin")}>
            <div className="insp-buttons">
              {PINS.map((pin) => (
                <Button
                  key={pin.key}
                  size="sm"
                  data-testid={`pin-${pin.key}`}
                  onClick={() =>
                    commitStyle({
                      inset: "",
                      ...Object.fromEntries(SIDES.map((side, at) => [side, pin.sides[at] ?? ""])),
                    })
                  }
                >
                  {t(`inspector.position.pin.${pin.key}`)}
                </Button>
              ))}
            </div>
          </Group>
          <Raw property="inset" placeholder="auto" />
          <Choice property="float" options={["none", "left", "right"]} />
          <Choice property="clear" options={["none", "left", "right", "both"]} />
          <Choice property="isolation" options={["auto", "isolate"]} />
        </>
      )}
    >
      <Toggle property="position" options={POSITIONS} stacked />
      {positioned && offsets}
      <Num property="z-index" step={1} />
    </Section>
  );
}
