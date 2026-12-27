import { t } from "../../i18n.ts";
import { Choice, Length, Raw, Section, Toggle } from "../rows.tsx";

export const SIZE_PROPERTIES = [
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "aspect-ratio",
  "overflow",
] as const;

const SIZING = ["auto", "fit-content", "min-content", "max-content"] as const;
const OVERFLOW = ["visible", "hidden", "clip", "scroll", "auto"] as const;

export function SizeSection() {
  return (
    <Section
      name="size"
      title={t("inspector.size")}
      properties={SIZE_PROPERTIES}
      advanced={() => (
        <>
          <Choice property="overflow-x" options={OVERFLOW} />
          <Choice property="overflow-y" options={OVERFLOW} />
          <Choice property="box-sizing" options={["border-box", "content-box"]} />
          <Choice
            property="object-fit"
            options={["fill", "contain", "cover", "none", "scale-down"]}
          />
          <Raw property="object-position" placeholder="50% 50%" />
        </>
      )}
    >
      <div className="grid-2">
        <Length property="width" min={0} keywords={SIZING} />
        <Length property="height" min={0} keywords={SIZING} />
        <Length property="min-width" min={0} keywords={["auto"]} />
        <Length property="min-height" min={0} keywords={["auto"]} />
        <Length property="max-width" min={0} keywords={["none"]} />
        <Length property="max-height" min={0} keywords={["none"]} />
      </div>
      <Choice
        property="aspect-ratio"
        options={["auto", "1 / 1", "16 / 9", "4 / 3", "3 / 2", "3 / 4", "9 / 16"]}
      />
      <Toggle
        property="overflow"
        options={["visible", "hidden", "scroll", "auto"].map((value) => ({ value, label: value }))}
        stacked
      />
    </Section>
  );
}
