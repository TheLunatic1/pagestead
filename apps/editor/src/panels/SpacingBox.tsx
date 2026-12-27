import { IconButton, NumberField } from "@pagestead/ui";
import { Link2, Link2Off } from "lucide-react";
import { t } from "../i18n.ts";
import { expandBox } from "../inspector/css-values.ts";
import { commitStyle, inspector, previewStyle, useInspector } from "../inspector/state.ts";
import { type Side as Shorthand, useStyle } from "../inspector/use-style.ts";

const SIDES = ["top", "right", "bottom", "left"] as const;
type Kind = "margin" | "padding";

/** Each side read through its shorthand, so `padding: 16px` shows as four sixteens. */
const SHORTHANDS: Record<Kind, readonly Shorthand[]> = {
  margin: SIDES.map((_, index) => ({
    shorthand: "margin",
    part: (value: string) => expandBox(value)?.[index],
  })),
  padding: SIDES.map((_, index) => ({
    shorthand: "padding",
    part: (value: string) => expandBox(value)?.[index],
  })),
};

const all = (kind: Kind, value: string): Record<string, string> =>
  Object.fromEntries(SIDES.map((side) => [`${kind}-${side}`, value]));

function Side({ kind, index }: { kind: Kind; index: number }) {
  const side = SIDES[index]!;
  const property = `${kind}-${side}`;
  const style = useStyle(property, SHORTHANDS[kind][index]);
  const linked = useInspector((s) => s.linked[kind]);
  return (
    <div
      className="spacing-side"
      data-side={side}
      data-origin={style.origin}
      title={`${property} · ${style.title}`}
    >
      <NumberField
        ariaLabel={property}
        data-testid={`style-${property}`}
        value={style.value ?? ""}
        placeholder={style.mixed ? "–" : style.placeholder.replace(/px$/, "") || "0"}
        defaultUnit="px"
        compact
        // The whole cell is the scrub handle: drag the value itself.
        label={<span className="spacing-grip" />}
        // Linked: one drag moves all four sides, and still commits once.
        onScrub={linked ? (value) => previewStyle(all(kind, value)) : style.preview}
        onCommit={linked ? (value) => commitStyle(all(kind, value)) : style.commit}
      />
    </div>
  );
}

function LinkToggle({ kind }: { kind: Kind }) {
  const linked = useInspector((s) => s.linked[kind]);
  return (
    <IconButton
      size="sm"
      className="spacing-link"
      label={t(linked ? "inspector.spacing.unlink" : "inspector.spacing.link", { kind })}
      active={linked}
      onClick={() => inspector.set({ linked: { ...inspector.get().linked, [kind]: !linked } })}
      data-testid={`link-${kind}`}
    >
      {linked ? <Link2 size={11} /> : <Link2Off size={11} />}
    </IconButton>
  );
}

/**
 * The box model drawn as nested boxes: margin around padding around the element.
 * Each side is its own longhand, typed or scrubbed; linking a box makes its four
 * sides move together.
 */
export function SpacingBox() {
  return (
    <div className="spacing" data-testid="spacing-box">
      <div className="spacing-box spacing-margin">
        <span className="ui-micro spacing-tag">margin</span>
        <LinkToggle kind="margin" />
        {SIDES.map((side, index) => (
          <Side key={side} kind="margin" index={index} />
        ))}
        <div className="spacing-box spacing-padding">
          <span className="ui-micro spacing-tag">padding</span>
          <LinkToggle kind="padding" />
          {SIDES.map((side, index) => (
            <Side key={side} kind="padding" index={index} />
          ))}
          <div className="spacing-core" />
        </div>
      </div>
    </div>
  );
}
