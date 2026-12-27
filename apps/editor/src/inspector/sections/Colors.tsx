import { t } from "../../i18n.ts";
import { useUi } from "../../session.ts";
import { ColorField } from "../ColorPicker.tsx";
import { Section, StyleRow } from "../rows.tsx";
import { useStyle } from "../use-style.ts";

function Row(props: { property: string; label: string; testId: string }) {
  return (
    <StyleRow property={props.property} label={props.label} testId={`${props.testId}-row`}>
      {(style) => (
        <ColorField
          ariaLabel={props.label}
          data-testid={props.testId}
          value={style.value ?? ""}
          placeholder={style.placeholder}
          onPreview={style.preview}
          onCommit={style.commit}
        />
      )}
    </StyleRow>
  );
}

/**
 * The colors of an element side by side, by what they color. The sections below have
 * them too, each beside the properties it belongs with; this is where one looks first.
 */
export function ColorsSection() {
  const width = useUi((s) => s.computed?.styles["border-width"] ?? "");
  const own = useStyle("border-color");
  const bordered = own.value !== undefined || /[1-9]/.test(width);
  return (
    <Section name="colors" title={t("inspector.colors")}>
      <Row property="background-color" label={t("inspector.colors.fill")} testId="color-fill" />
      <Row property="color" label={t("inspector.colors.text")} testId="color-text" />
      {bordered && (
        <Row property="border-color" label={t("inspector.colors.border")} testId="color-border" />
      )}
    </Section>
  );
}
