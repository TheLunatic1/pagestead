import { BASE_STYLE_TAGS, tagSource, tokenOrder } from "@pagestead/commands";
import { siteFonts } from "@pagestead/css";
import { BASE_BREAKPOINT, type Document, type Token } from "@pagestead/schema";
import { Button, IconButton, Input, NumberField, Segmented, Select } from "@pagestead/ui";
import { RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, useDoc, useUi } from "../session.ts";
import { ColorInput } from "./ColorInput.tsx";
import { fontOptions } from "./font-options.ts";

type Tag = (typeof BASE_STYLE_TAGS)[number];

const TEXT_TAGS: readonly string[] = [
  "body",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "a",
  "button",
  "li",
  "blockquote",
  "code",
];
const UNSET = "\0unset";

/** The declarations of one element at one breakpoint and state: property -> value. */
function declarationsOf(doc: Document, tag: string, breakpointId: string, state: string) {
  const source = tagSource(doc, tag);
  const out: Record<string, string> = {};
  if (!source) return out;
  for (const decl of Object.values(doc.styles))
    if (decl.sourceId === source.id && decl.breakpointId === breakpointId && decl.state === state)
      out[decl.property] = decl.value;
  return out;
}

function styledCount(doc: Document, tag: string): number {
  const source = tagSource(doc, tag);
  if (!source) return 0;
  let count = 0;
  for (const decl of Object.values(doc.styles)) if (decl.sourceId === source.id) count++;
  return count;
}

/** A value picked from the tokens of some kinds, or typed. */
function TokenChoice({
  label,
  value,
  tokens,
  onCommit,
  testId,
}: {
  label: string;
  value: string;
  tokens: readonly Token[];
  onCommit(value: string | null): void;
  testId: string;
}) {
  const current = /^var\(--([A-Za-z0-9_-]+)\)$/.exec(value)?.[1];
  return (
    <Select
      size="sm"
      ariaLabel={`${label}: ${t("theme.elements.token")}`}
      value={current ?? UNSET}
      data-testid={`${testId}-token`}
      options={[
        { value: UNSET, label: t("theme.elements.token.none") },
        ...tokens.map((token) => ({ value: token.name, label: token.name })),
      ]}
      onChange={(next) => onCommit(next === UNSET ? null : `var(--${next})`)}
    />
  );
}

const KNOWN = [
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "color",
  "background-color",
  "margin-top",
  "margin-bottom",
  "text-decoration-line",
];

const WEIGHTS = ["300", "400", "500", "600", "700", "800", "900"];

export function BaseStylesView() {
  const [tag, setTag] = useState<Tag>("body");
  const [state, setState] = useState("");
  const breakpointId = useUi((s) => s.breakpointId);
  const breakpointLabel = useDoc((doc) => doc.breakpoints[breakpointId]?.label ?? breakpointId);
  const decls = useDoc((doc) => declarationsOf(doc, tag, breakpointId, state));
  const base = useDoc((doc) => declarationsOf(doc, tag, BASE_BREAKPOINT, ""));
  const counts = useDoc((doc) => BASE_STYLE_TAGS.map((entry) => styledCount(doc, entry)));
  const tokens = useDoc(tokenOrder);
  const fonts = useDoc(siteFonts);
  const [property, setProperty] = useState("");
  const [value, setValue] = useState("");

  const set = (name: string, next: string | null) => {
    if ((next ?? "") === (decls[name] ?? "")) return;
    dispatch("baseStyle.set", {
      tag,
      breakpointId,
      state,
      declarations: { [name]: next === "" ? null : next },
    });
  };
  const of = (kind: Token["kind"]) => tokens.filter((token) => token.kind === kind);
  const isText = TEXT_TAGS.includes(tag);
  const hasStates = tag === "a" || tag === "button";
  const others = Object.entries(decls).filter(([name]) => !KNOWN.includes(name));
  const tagAt = BASE_STYLE_TAGS.indexOf(tag);
  // The specimen shows the base look with this breakpoint and state on top, as the page does.
  const shown = { ...base, ...decls };
  const fontValue = decls["font-family"] ?? "";

  return (
    <div className="theme-elements">
      <p className="theme-hint">{t("theme.elements.hint")}</p>
      <div className="theme-element-pick">
        <Select
          ariaLabel={t("theme.elements.pick")}
          value={tag}
          onChange={(next) => {
            setTag(next as Tag);
            setState("");
          }}
          data-testid="base-tag"
          options={BASE_STYLE_TAGS.map((entry, index) => ({
            value: entry,
            label:
              counts[index]! > 0
                ? `<${entry}> · ${t("theme.elements.styled", { count: counts[index]! })}`
                : `<${entry}>`,
          }))}
        />
        <IconButton
          label={t("theme.elements.reset", { tag })}
          disabled={(counts[tagAt] ?? 0) === 0}
          onClick={() => dispatch("baseStyle.reset", { tag })}
          data-testid="base-reset"
        >
          <RotateCcw size={13} />
        </IconButton>
      </div>
      {hasStates && (
        <Segmented
          size="sm"
          ariaLabel={t("theme.elements.state")}
          value={state}
          onChange={setState}
          options={[
            { value: "", label: t("theme.elements.state.none") },
            { value: ":hover", label: t("theme.elements.state.hover") },
          ]}
        />
      )}
      <p className="ui-micro theme-at">
        {t("theme.elements.breakpoint", { breakpoint: breakpointLabel })}
      </p>

      <div className="theme-specimen-box" data-testid="base-specimen">
        <span
          style={{
            fontFamily: shown["font-family"],
            fontSize: shown["font-size"],
            fontWeight: shown["font-weight"],
            lineHeight: shown["line-height"],
            letterSpacing: shown["letter-spacing"],
            color: shown.color,
            backgroundColor: shown["background-color"],
            textDecorationLine: shown["text-decoration-line"],
          }}
        >
          {tag === "img" ? "<img>" : t("theme.specimen")}
        </span>
      </div>

      <div className="theme-fields">
        {isText && (
          <>
            <span className="ui-micro">{t("theme.elements.font")}</span>
            <div className="theme-field">
              <TokenChoice
                label={t("theme.elements.font")}
                value={fontValue}
                tokens={of("font")}
                onCommit={(next) => set("font-family", next)}
                testId="base-font"
              />
              {!fontValue.startsWith("var(") && (
                <Select
                  size="sm"
                  ariaLabel={t("theme.elements.font")}
                  value={fontValue === "" ? UNSET : fontValue}
                  options={[
                    { value: UNSET, label: t("theme.elements.unset") },
                    ...fontOptions(fonts, fontValue),
                  ]}
                  onChange={(next) => set("font-family", next === UNSET ? null : next)}
                />
              )}
            </div>
            <span className="ui-micro">{t("theme.elements.size")}</span>
            <div className="theme-field">
              <TokenChoice
                label={t("theme.elements.size")}
                value={decls["font-size"] ?? ""}
                tokens={of("font-size")}
                onCommit={(next) => set("font-size", next)}
                testId="base-size"
              />
              <NumberField
                ariaLabel={t("theme.elements.size")}
                value={decls["font-size"] ?? ""}
                placeholder={t("theme.elements.unset")}
                units={["px", "rem", "em"]}
                defaultUnit="px"
                min={0}
                onCommit={(next) => set("font-size", next)}
                data-testid="base-size"
              />
            </div>
            <span className="ui-micro">{t("theme.elements.weight")}</span>
            <Select
              size="sm"
              ariaLabel={t("theme.elements.weight")}
              value={decls["font-weight"] ?? UNSET}
              data-testid="base-weight"
              options={[
                { value: UNSET, label: t("theme.elements.unset") },
                ...[...new Set([...WEIGHTS, decls["font-weight"] ?? "400"])]
                  .sort()
                  .map((weight) => ({ value: weight, label: weight })),
              ]}
              onChange={(next) => set("font-weight", next === UNSET ? null : next)}
            />
            <span className="ui-micro">{t("theme.elements.lineHeight")}</span>
            <NumberField
              ariaLabel={t("theme.elements.lineHeight")}
              value={decls["line-height"] ?? ""}
              placeholder={t("theme.elements.unset")}
              step={0.05}
              min={0}
              onCommit={(next) => set("line-height", next)}
              data-testid="base-line-height"
            />
            <span className="ui-micro">{t("theme.elements.spacing")}</span>
            <NumberField
              ariaLabel={t("theme.elements.spacing")}
              value={decls["letter-spacing"] ?? ""}
              placeholder={t("theme.elements.unset")}
              units={["em", "px"]}
              defaultUnit="em"
              step={0.01}
              onCommit={(next) => set("letter-spacing", next)}
            />
            <span className="ui-micro">{t("theme.elements.color")}</span>
            <ColorInput
              ariaLabel={t("theme.elements.color")}
              value={decls.color ?? ""}
              placeholder={t("theme.elements.unset")}
              onCommit={(next) => set("color", next)}
              data-testid="base-color"
            />
          </>
        )}
        {(tag === "body" || tag === "button" || tag === "code" || tag === "blockquote") && (
          <>
            <span className="ui-micro">{t("theme.elements.background")}</span>
            <ColorInput
              ariaLabel={t("theme.elements.background")}
              value={decls["background-color"] ?? ""}
              placeholder={t("theme.elements.unset")}
              onCommit={(next) => set("background-color", next)}
              data-testid="base-background"
            />
          </>
        )}
        {tag === "a" && (
          <>
            <span className="ui-micro">{t("theme.elements.decoration")}</span>
            <Segmented
              size="sm"
              ariaLabel={t("theme.elements.decoration")}
              value={decls["text-decoration-line"] ?? UNSET}
              onChange={(next) => set("text-decoration-line", next === UNSET ? null : next)}
              options={[
                { value: UNSET, label: t("theme.elements.unset") },
                { value: "underline", label: t("theme.elements.decoration.underline") },
                { value: "none", label: t("theme.elements.decoration.none") },
              ]}
            />
          </>
        )}
        {tag !== "body" && tag !== "a" && tag !== "code" && (
          <>
            <span className="ui-micro">{t("theme.elements.marginTop")}</span>
            <NumberField
              ariaLabel={t("theme.elements.marginTop")}
              value={decls["margin-top"] ?? ""}
              placeholder={t("theme.elements.unset")}
              units={["px", "rem", "em"]}
              defaultUnit="px"
              onCommit={(next) => set("margin-top", next)}
            />
            <span className="ui-micro">{t("theme.elements.marginBottom")}</span>
            <NumberField
              ariaLabel={t("theme.elements.marginBottom")}
              value={decls["margin-bottom"] ?? ""}
              placeholder={t("theme.elements.unset")}
              units={["px", "rem", "em"]}
              defaultUnit="px"
              onCommit={(next) => set("margin-bottom", next)}
              data-testid="base-margin-bottom"
            />
          </>
        )}
      </div>

      <h3 className="ui-panel-title theme-more">{t("theme.elements.more")}</h3>
      <ul className="theme-decls">
        {others.map(([name, current]) => (
          <li key={name}>
            <code title={name}>{name}</code>
            <Input
              mono
              aria-label={name}
              value={current}
              onCommit={(next) => set(name, next.trim())}
            />
            <IconButton
              size="sm"
              label={t("theme.elements.remove", { property: name })}
              onClick={() => set(name, null)}
            >
              <X size={12} />
            </IconButton>
          </li>
        ))}
      </ul>
      <form
        className="theme-decl-add"
        onSubmit={(event) => {
          event.preventDefault();
          const name = property.trim();
          if (name === "" || value.trim() === "") return;
          set(name, value.trim());
          setProperty("");
          setValue("");
        }}
      >
        <Input
          mono
          aria-label={t("theme.elements.property")}
          placeholder={t("theme.elements.property")}
          value={property}
          onChange={setProperty}
          data-testid="base-property"
        />
        <Input
          mono
          aria-label={t("theme.elements.value")}
          placeholder={t("theme.elements.value")}
          value={value}
          onChange={setValue}
          data-testid="base-value"
        />
        <Button type="submit" size="sm" data-testid="base-add">
          {t("theme.elements.add")}
        </Button>
      </form>
    </div>
  );
}
