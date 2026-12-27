import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  Italic,
  Minus,
  Strikethrough,
  Type,
  Underline,
} from "lucide-react";
import { t } from "../../i18n.ts";
import { FontPicker } from "../../panels/FontPicker.tsx";
import { splitTop } from "../css-values.ts";
import { Choice, Color, Length, Num, Raw, Section, StyleRow, Toggle } from "../rows.tsx";
import type { Side } from "../use-style.ts";

export const TYPOGRAPHY_PROPERTIES = [
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "text-decoration-line",
  "color",
] as const;

const WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"] as const;

const LINES = ["none", "underline", "overline", "line-through"] as const;

/** The line of a `text-decoration` shorthand (`underline dotted red` is an underline). */
const DECORATION: Side = {
  shorthand: "text-decoration",
  part: (value) =>
    splitTop(value, " ").find((token) => (LINES as readonly string[]).includes(token)),
};

/** Every font the site has or can get: the same list as in the floating toolbar. */
function FontFamily() {
  return (
    <StyleRow property="font-family" stacked>
      {() => <FontPicker field />}
    </StyleRow>
  );
}

export function TypographySection() {
  return (
    <Section
      name="typography"
      title={t("inspector.typography")}
      properties={TYPOGRAPHY_PROPERTIES}
      advanced={() => (
        <>
          <Raw property="font-family" testId="font-family-raw" stacked />
          <Toggle
            property="font-style"
            options={[
              { value: "normal", label: "normal", icon: <Type size={13} /> },
              { value: "italic", label: "italic", icon: <Italic size={13} /> },
            ]}
          />
          <Choice
            property="white-space"
            options={["normal", "nowrap", "pre", "pre-wrap", "pre-line"]}
          />
          <Choice property="text-wrap" options={["wrap", "nowrap", "balance", "pretty"]} />
          <Choice property="text-overflow" options={["clip", "ellipsis"]} />
          <Length property="word-spacing" />
          <Length property="text-indent" />
          <Raw property="text-shadow" placeholder="0 1px 2px rgb(0 0 0 / 0.3)" />
        </>
      )}
    >
      <FontFamily />
      <div className="grid-2">
        <Length property="font-size" min={0} />
        <Choice property="font-weight" options={WEIGHTS} />
        <Num property="line-height" step={0.05} min={0} />
        <Num property="letter-spacing" units={["em", "px"]} unit="em" step={0.005} />
      </div>
      <Toggle
        property="text-align"
        options={[
          { value: "left", label: "left", icon: <AlignLeft size={13} /> },
          { value: "center", label: "center", icon: <AlignCenter size={13} /> },
          { value: "right", label: "right", icon: <AlignRight size={13} /> },
          { value: "justify", label: "justify", icon: <AlignJustify size={13} /> },
        ]}
      />
      <Toggle
        property="text-transform"
        options={[
          { value: "none", label: "none", icon: <Minus size={13} /> },
          { value: "uppercase", label: "uppercase", icon: <CaseUpper size={14} /> },
          { value: "lowercase", label: "lowercase", icon: <CaseLower size={14} /> },
          { value: "capitalize", label: "capitalize", icon: <CaseSensitive size={14} /> },
        ]}
      />
      <Toggle
        property="text-decoration-line"
        side={DECORATION}
        options={[
          { value: "none", label: "none", icon: <Minus size={13} /> },
          { value: "underline", label: "underline", icon: <Underline size={13} /> },
          { value: "line-through", label: "line-through", icon: <Strikethrough size={13} /> },
          {
            value: "overline",
            label: "overline",
            icon: <Underline size={13} style={{ transform: "scaleY(-1)" }} />,
          },
        ]}
      />
      <Color property="color" />
    </Section>
  );
}
