import { nodeLabel, type PropDef } from "@pagestead/canvas-protocol";
import type { Document, JsonValue } from "@pagestead/schema";
import { Button, IconButton, Input, Segmented, Select } from "@pagestead/ui";
import { RotateCcw } from "lucide-react";
import { useCallback } from "react";
import {
  InstanceSection,
  MasterSection,
  useComponentRole,
} from "../components/InspectorSections.tsx";
import { BindingSection } from "../content/BindingSection.tsx";
import { FormSection } from "../forms/FormSection.tsx";
import { t } from "../i18n.ts";
import { CssSection } from "../inspector/CssPanel.tsx";
import { ShowSection } from "../members/ShowSection.tsx";
import "../inspector/inspector.css";
import { Raw, Section } from "../inspector/rows.tsx";
import { BackgroundSection } from "../inspector/sections/Backgrounds.tsx";
import { BorderSection } from "../inspector/sections/Borders.tsx";
import { ColorsSection } from "../inspector/sections/Colors.tsx";
import { EffectsSection } from "../inspector/sections/Effects.tsx";
import { LayoutSection } from "../inspector/sections/Layout.tsx";
import { PositionSection } from "../inspector/sections/Position.tsx";
import { SettingsSection } from "../inspector/sections/Settings.tsx";
import { SizeSection } from "../inspector/sections/Size.tsx";
import { TypographySection } from "../inspector/sections/Typography.tsx";
import { activeClass, commitStyle, selectedElements, useInspector } from "../inspector/state.ts";
import { TargetBar } from "../inspector/TargetBar.tsx";
import { type StyleState, setComponentProp, setStyleState, useDoc, useUi } from "../session.ts";
import { MotionControls } from "./MotionMenu.tsx";
import { SpacingBox } from "./SpacingBox.tsx";

const MOTION_PROPERTIES = ["animation-name"];
const SPACING_PROPERTIES = ["margin", "padding"].flatMap((kind) => [
  kind,
  ...["top", "right", "bottom", "left"].map((side) => `${kind}-${side}`),
]);

/** The control for one prop of a code component, by the type its schema declares. */
function PropControl(props: {
  name: string;
  def: PropDef;
  value: JsonValue | undefined;
  onChange(value: JsonValue | undefined): void;
}) {
  const { name, def, value, onChange } = props;
  const testId = `prop-${name}`;
  const label = def.label ?? name;
  switch (def.type) {
    case "text":
      return (
        <Input
          aria-label={label}
          data-testid={testId}
          value={typeof value === "string" ? value : ""}
          onCommit={onChange}
        />
      );
    case "number":
      return (
        <Input
          mono
          type="number"
          aria-label={label}
          data-testid={testId}
          min={def.min}
          max={def.max}
          step={def.step}
          value={typeof value === "number" ? String(value) : ""}
          onCommit={(text) => {
            // Empty means "not set": the component falls back to its own default.
            if (text.trim() === "") return onChange(undefined);
            const number = Number(text);
            if (!Number.isFinite(number)) return;
            onChange(Math.min(def.max ?? number, Math.max(def.min ?? number, number)));
          }}
        />
      );
    case "select":
      return (
        <Select
          ariaLabel={label}
          data-testid={testId}
          size="sm"
          value={typeof value === "string" ? value : ""}
          placeholder="—"
          options={def.options.map((option) => ({ value: option, label: option }))}
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <span data-testid={testId} data-value={value === true ? "on" : "off"}>
          <Segmented
            ariaLabel={label}
            size="sm"
            value={value === true ? "on" : "off"}
            onChange={(next) => onChange(next === "on")}
            options={[
              { value: "off", label: t("inspector.component.off") },
              { value: "on", label: t("inspector.component.on") },
            ]}
          />
        </span>
      );
  }
}

/**
 * The props of a code component, one generated control per entry of the schema its
 * file exports. A value set here is stored on the node; one that is not set shows the
 * schema's default, which is what the component receives nothing for and falls back to.
 */
function ComponentProps({ id }: { id: string }) {
  const node = useDoc((doc) => {
    const n = doc.nodes[id];
    return n ? { tag: n.tag ?? "", props: n.props } : null;
  });
  const info = useUi((s) => s.components.find((component) => component.tag === node?.tag));
  if (!node) return null;
  if (!info)
    return <p className="insp-note">{t("inspector.component.unknown", { tag: node.tag })}</p>;
  const names = Object.keys(info.props);
  const where = info.error
    ? info.error.line === undefined
      ? info.error.file
      : `${info.error.file}:${info.error.line}`
    : "";
  return (
    <>
      {info.error && (
        <p className="insp-note insp-problem" data-testid="component-error">
          {t("inspector.component.error", { where })}
        </p>
      )}
      {names.length === 0 && !info.error && (
        <p className="insp-note">{t("inspector.component.noProps", { file: info.file })}</p>
      )}
      {names.map((name) => {
        const def = info.props[name]!;
        const set = Object.hasOwn(node.props, name);
        return (
          <div className="style-row" key={name} data-origin={set ? "local" : "unset"}>
            <span className="origin-dot" data-origin={set ? "local" : "unset"} />
            <span className="style-name" title={name}>
              {def.label ?? name}
            </span>
            <div className="style-control">
              <PropControl
                name={name}
                def={def}
                value={set ? node.props[name] : def.default}
                onChange={(value) => setComponentProp(id, name, value)}
              />
            </div>
            <IconButton
              className="style-reset"
              size="sm"
              label={t("inspector.reset", { property: name })}
              disabled={!set}
              onClick={() => setComponentProp(id, name, undefined)}
              data-testid={`prop-reset-${name}`}
            >
              <RotateCcw size={11} />
            </IconButton>
          </div>
        );
      })}
    </>
  );
}

const STATES: { value: StyleState; label: string }[] = [
  { value: "", label: t("inspector.state.none") },
  { value: ":hover", label: ":hover" },
  { value: ":focus", label: ":focus" },
  { value: ":focus-visible", label: ":focus-visible" },
  { value: ":active", label: ":active" },
];

function Empty({ text }: { text: string }) {
  return (
    <div className="panel inspector" data-testid="inspector">
      <p className="panel-empty">{text}</p>
    </div>
  );
}

/**
 * The Design-mode Inspector: every visual property of the selected elements, or of one
 * of their classes, at the active breakpoint and state. Each control names the CSS
 * property it sets and shows where its value comes from.
 */
export function Inspector() {
  const { selection, styleState, breakpointId } = useUi((s) => ({
    selection: s.selection,
    styleState: s.styleState,
    breakpointId: s.breakpointId,
  }));
  const picked = useInspector((s) => s.classId);
  const info = useDoc(
    useCallback(
      (doc: Document) => {
        const first = selection[0] === undefined ? undefined : doc.nodes[selection[0]];
        if (!first) return null;
        const ids = selectedElements(doc, selection);
        const node = ids[0] === undefined ? undefined : doc.nodes[ids[0]];
        return {
          firstKind: first.kind,
          id: node?.id ?? "",
          label: node ? nodeLabel(doc, node.id) : "",
          tag: node?.tag ?? "",
          kind: node?.kind ?? first.kind,
          count: ids.length,
          key: ids.join(" "),
          breakpoint: doc.breakpoints[breakpointId]?.label ?? breakpointId,
          target: activeClass(doc, selection, picked) ?? "",
        };
      },
      [selection, breakpointId, picked],
    ),
  );
  const role = useComponentRole(info?.id ?? "");
  if (!info) return <Empty text={t("inspector.empty")} />;
  if (info.count === 0)
    return (
      <Empty text={t(info.firstKind === "text" ? "inspector.textNode" : "inspector.commentNode")} />
    );
  return (
    <div className="panel inspector" data-testid="inspector" data-node={info.id}>
      <div className="panel-head insp-head">
        <div className="insp-title">
          <strong>
            {info.count > 1 ? t("inspector.multi.title", { count: info.count }) : info.label}
          </strong>
          {info.count === 1 && <code>&lt;{info.tag}&gt;</code>}
          <span className="insp-bp" data-testid="inspector-breakpoint">
            {info.breakpoint}
          </span>
        </div>
        {info.count > 1 && (
          <p className="insp-note" data-testid="inspector-multi">
            {t("inspector.multi.all", { count: info.count })}
          </p>
        )}
        <TargetBar />
        <div className="insp-state">
          <span className="ui-micro">{t("inspector.state")}</span>
          <Segmented
            ariaLabel={t("inspector.state")}
            size="sm"
            value={styleState}
            onChange={(value) => setStyleState(value as StyleState)}
            options={STATES}
          />
        </div>
        <ul className="insp-legend" aria-label={t("inspector.legend")}>
          <li>
            <span className="origin-dot" data-origin="local" />
            {t("inspector.legend.local")}
          </li>
          <li>
            <span className="origin-dot" data-origin="inherited" />
            {t("inspector.legend.inherited")}
          </li>
          <li>
            <span className="origin-dot" data-origin="class" />
            {t("inspector.legend.class")}
          </li>
        </ul>
      </div>
      {/* Keyed by what is styled: drafts and open pickers never carry over to another element. */}
      <div
        className="panel-body ui-scroll"
        key={`${info.key}|${info.target}|${breakpointId}|${styleState}`}
      >
        {info.kind === "code-component" && info.count === 1 && (
          <Section name="component" title={t("inspector.component")}>
            <ComponentProps id={info.id} />
          </Section>
        )}
        {info.count === 1 && role === "instance" && <InstanceSection id={info.id} />}
        {info.count === 1 && role === "master" && <MasterSection id={info.id} />}
        {info.count === 1 && role === "slot" && (
          <p className="insp-note" data-testid="slot-note">
            {t("inspector.slot.note")}
          </p>
        )}
        {info.count === 1 && <FormSection id={info.id} />}
        {info.count === 1 && <BindingSection id={info.id} />}
        {info.count === 1 && <ShowSection id={info.id} />}
        <ColorsSection />
        <LayoutSection />
        <Section
          name="spacing"
          title={t("inspector.spacing")}
          properties={SPACING_PROPERTIES}
          advanced={() => (
            <>
              <div className="insp-buttons">
                <Button
                  size="sm"
                  data-testid="spacing-center"
                  onClick={() => commitStyle({ "margin-left": "auto", "margin-right": "auto" })}
                >
                  {t("inspector.spacing.center")}
                </Button>
              </div>
              <Raw property="margin" placeholder="0" />
              <Raw property="padding" placeholder="0" />
            </>
          )}
        >
          <SpacingBox />
        </Section>
        <SizeSection />
        <PositionSection />
        <TypographySection />
        <BackgroundSection />
        <BorderSection />
        <EffectsSection />
        <Section name="motion" title={t("motion.title")} properties={MOTION_PROPERTIES}>
          <MotionControls />
        </Section>
        <SettingsSection />
        <CssSection />
      </div>
    </div>
  );
}
