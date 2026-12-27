import type { Document, JsonValue } from "@pagestead/schema";
import { IconButton, Input, Select } from "@pagestead/ui";
import { Plus, X } from "lucide-react";
import { useCallback, useState } from "react";
import { t } from "../../i18n.ts";
import { useDoc } from "../../session.ts";
import { Group, Section } from "../rows.tsx";
import { selectedElements, setAttributes, setTag } from "../state.ts";
import { useScope } from "../use-style.ts";

/** The elements offered by name; any other tag the node already has is kept in the list. */
const TAGS = [
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "a",
  "button",
  "ul",
  "ol",
  "li",
  "figure",
  "figcaption",
  "blockquote",
  "label",
  "form",
] as const;

type Field = { name: string; options?: readonly string[]; placeholder?: string };

const text = (...names: string[]): Field[] => names.map((name) => ({ name }));

/** The attributes that matter for an element of this kind, in the order they are asked for. */
function fieldsFor(tag: string): Field[] {
  switch (tag) {
    case "a":
      return [
        { name: "href", placeholder: "/about or https://…" },
        { name: "target", options: ["_self", "_blank"] },
        { name: "rel", placeholder: "noopener" },
      ];
    case "img":
      return [
        { name: "src", placeholder: "/assets/photo.jpg" },
        { name: "alt" },
        { name: "loading", options: ["lazy", "eager"] },
        ...text("width", "height"),
      ];
    case "input":
      return [
        {
          name: "type",
          options: [
            "text",
            "email",
            "password",
            "number",
            "tel",
            "url",
            "search",
            "date",
            "checkbox",
            "radio",
            "file",
            "hidden",
            "submit",
          ],
        },
        ...text("name", "placeholder", "value"),
      ];
    case "textarea":
      return text("name", "placeholder", "rows");
    case "select":
      return text("name");
    case "button":
      return [{ name: "type", options: ["button", "submit", "reset"] }];
    case "form":
      return [{ name: "action" }, { name: "method", options: ["get", "post"] }];
    case "label":
      return text("for");
    case "video":
    case "audio":
      return [{ name: "src" }, ...text("poster")];
    case "iframe":
      return [{ name: "src" }, ...text("title")];
    case "source":
      return text("src", "type");
    default:
      return [];
  }
}

const COMMON: readonly Field[] = [{ name: "id" }, { name: "title" }, { name: "aria-label" }];

/** A name the renderer will print: no event handlers, nothing the editor owns, no path dots. */
export function attributeNameProblem(name: string): "empty" | "invalid" | "reserved" | null {
  if (name === "") return "empty";
  if (!/^[a-z_:][a-z0-9_:-]*$/i.test(name)) return "invalid";
  const lower = name.toLowerCase();
  if (lower.startsWith("on") || lower === "class" || lower === "style" || lower === "data-n")
    return "reserved";
  return null;
}

const shown = (value: JsonValue | undefined): string =>
  value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);

function AttributeRow({ field, value }: { field: Field; value: JsonValue | undefined }) {
  const set = value !== undefined;
  return (
    <div className="style-row" data-origin={set ? "local" : "unset"}>
      <span className="origin-dot" data-origin={set ? "local" : "unset"} />
      <span className="style-name" title={field.name}>
        {field.name}
      </span>
      <div className="style-control">
        {field.options ? (
          <Select
            ariaLabel={field.name}
            data-testid={`attr-${field.name}`}
            size="sm"
            value={shown(value)}
            placeholder="—"
            options={field.options.map((option) => ({ value: option, label: option }))}
            onChange={(next) => setAttributes({ [field.name]: next })}
          />
        ) : (
          <Input
            mono
            aria-label={field.name}
            data-testid={`attr-${field.name}`}
            value={shown(value)}
            placeholder={field.placeholder}
            onCommit={(next) => setAttributes({ [field.name]: next.trim() })}
          />
        )}
      </div>
      <IconButton
        className="style-reset"
        size="sm"
        label={t("inspector.attr.remove", { name: field.name })}
        disabled={!set}
        onClick={() => setAttributes({ [field.name]: "" })}
        data-testid={`attr-remove-${field.name}`}
      >
        <X size={11} />
      </IconButton>
    </div>
  );
}

/** Every attribute that has no field of its own, and a row to add one. */
function CustomAttributes({
  props,
  known,
}: {
  props: Record<string, JsonValue>;
  known: Set<string>;
}) {
  const [draft, setDraft] = useState({ name: "", value: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const custom = Object.keys(props)
    .filter((name) => !known.has(name))
    .sort();
  const add = (next: { name: string; value: string }) => {
    const name = next.name.trim();
    if (name === "" && next.value === "") return;
    const reason = attributeNameProblem(name);
    if (reason) return setProblem(t(`inspector.attr.problem.${reason}`, { name }));
    if (next.value === "") return setProblem(t("inspector.attr.problem.value", { name }));
    setProblem(null);
    setAttributes({ [name]: next.value });
    setDraft({ name: "", value: "" });
  };
  return (
    <Group title={t("inspector.attr.custom")}>
      <div className="css-list" data-testid="attr-custom">
        {custom.map((name) => (
          <div className="css-row" key={name} data-testid="attr-custom-row" data-name={name}>
            <span className="style-name insp-attr-name" title={name}>
              {name}
            </span>
            <Input
              mono
              aria-label={name}
              data-testid={`attr-${name}`}
              value={shown(props[name])}
              // Numbers, booleans and objects come from code; only text is edited here.
              disabled={typeof props[name] !== "string"}
              onCommit={(value) => setAttributes({ [name]: value })}
            />
            <IconButton
              size="sm"
              label={t("inspector.attr.remove", { name })}
              onClick={() => setAttributes({ [name]: "" })}
              data-testid={`attr-remove-${name}`}
            >
              <X size={11} />
            </IconButton>
          </div>
        ))}
        <div className="css-row css-row-new">
          <Input
            mono
            aria-label={t("inspector.attr.name")}
            data-testid="attr-new-name"
            placeholder={t("inspector.attr.name")}
            invalid={problem !== null}
            value={draft.name}
            onChange={(name) => setDraft((old) => ({ ...old, name }))}
          />
          <Input
            mono
            aria-label={t("inspector.attr.value")}
            data-testid="attr-new-value"
            placeholder={t("inspector.attr.value")}
            value={draft.value}
            onChange={(value) => setDraft((old) => ({ ...old, value }))}
            onKeyDown={(event) => {
              if (event.key === "Enter") add(draft);
            }}
          />
          <IconButton
            size="sm"
            label={t("inspector.attr.add")}
            onClick={() => add(draft)}
            data-testid="attr-add"
          >
            <Plus size={11} />
          </IconButton>
        </div>
        {problem && (
          <p className="insp-note insp-problem" role="alert" data-testid="attr-problem">
            {problem}
          </p>
        )}
      </div>
    </Group>
  );
}

/**
 * What the element is, apart from how it looks: its tag, and its attributes. The
 * fields shown depend on the element (a link has an address, an image a source).
 * With several elements selected, a change is made to all of them.
 */
export function SettingsSection() {
  const scope = useScope();
  const select = useCallback(
    (doc: Document) => {
      const id = selectedElements(doc, scope.selection)[0];
      const node = id === undefined ? undefined : doc.nodes[id];
      if (!node) return null;
      return {
        kind: node.kind,
        tag: node.tag ?? "",
        root: node.parentId === null,
        props: node.props,
      };
    },
    [scope.selection],
  );
  const node = useDoc(select);
  if (!node) return null;
  const tag = node.tag.toLowerCase();
  const fields = [...fieldsFor(tag), ...COMMON];
  const known = new Set(fields.map((field) => field.name));
  const tags = (TAGS as readonly string[]).includes(tag) ? TAGS : [tag, ...TAGS];
  return (
    <Section name="settings" title={t("inspector.settings")}>
      {node.kind === "element" && !node.root && (
        <div className="style-row" data-origin="local">
          <span className="origin-dot" data-origin="unset" />
          <span className="style-name">{t("inspector.settings.tag")}</span>
          <div className="style-control">
            <Select
              ariaLabel={t("inspector.settings.tag")}
              data-testid="setting-tag"
              size="sm"
              value={tag}
              options={tags.map((value) => ({ value, label: `<${value}>` }))}
              onChange={setTag}
            />
          </div>
          <span className="style-reset" />
        </div>
      )}
      {fields.map((field) => (
        <AttributeRow key={field.name} field={field} value={node.props[field.name]} />
      ))}
      <CustomAttributes props={node.props} known={known} />
    </Section>
  );
}
