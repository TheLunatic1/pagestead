import { entryTitle, queryEntries } from "@pagestead/doc";
import type { Field, JsonValue } from "@pagestead/schema";
import { Button, ColorField, Input, Segmented, Select } from "@pagestead/ui";
import { ImagePlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { openImages } from "../media/library.ts";
import { IMAGE_ACCEPT, uploadImage } from "../media.ts";
import { notify, useDoc } from "../session.ts";
import { MarkdownEditor, useDraft } from "./MarkdownEditor.tsx";

interface ControlProps {
  field: Field;
  value: JsonValue | undefined;
  /** null empties the field. */
  onChange(value: JsonValue): void;
}

const NONE = "";
const words = (value: JsonValue | undefined) => (typeof value === "string" ? value : "");
const labelOf = (field: Field) => field.label ?? field.name;

function LongText({ field, value, onChange }: ControlProps) {
  const { text, change, flush } = useDraft(words(value), onChange);
  return (
    <textarea
      className="content-area ui-scroll"
      aria-label={labelOf(field)}
      data-testid={`field-${field.name}`}
      value={text}
      rows={3}
      onChange={(event) => change(event.target.value)}
      onBlur={flush}
    />
  );
}

function JsonText({ field, value, onChange }: ControlProps) {
  const [bad, setBad] = useState(false);
  const { text, change, flush } = useDraft(
    value === undefined ? "" : JSON.stringify(value, null, 2),
    (next) => {
      try {
        onChange(next.trim() === "" ? null : (JSON.parse(next) as JsonValue));
        setBad(false);
      } catch {
        setBad(true);
      }
    },
  );
  return (
    <>
      <textarea
        className="content-area content-code ui-scroll"
        aria-label={labelOf(field)}
        aria-invalid={bad || undefined}
        data-testid={`field-${field.name}`}
        value={text}
        rows={5}
        onChange={(event) => change(event.target.value)}
        onBlur={flush}
      />
      {bad && <p className="content-problem">{t("content.json.invalid")}</p>}
    </>
  );
}

function ImageControl({ field, value, onChange }: ControlProps) {
  const image =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? { src: words(value.src), alt: words(value.alt) }
      : { src: words(value), alt: "" };
  const picker = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (src: string, alt: string) =>
    onChange(src.trim() === "" ? null : { src: src.trim(), alt: alt.trim() });
  const upload = async (file: File) => {
    setBusy(true);
    try {
      set((await uploadImage(file.name, file)).url, image.alt);
    } catch (error) {
      notify(errorText(error), "error");
    }
    setBusy(false);
  };
  return (
    <fieldset
      className="content-image"
      aria-label={labelOf(field)}
      data-testid={`field-${field.name}`}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const file = event.dataTransfer.files[0];
        if (file) void upload(file);
      }}
    >
      {image.src === "" ? (
        <button
          type="button"
          className="content-image-empty"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus size={16} />
          {t(busy ? "content.image.busy" : "content.image.choose")}
        </button>
      ) : (
        <div className="content-image-shown">
          <img src={image.src} alt={image.alt} />
          <div className="content-image-side">
            <Input
              aria-label={t("content.image.alt")}
              placeholder={t("content.image.alt")}
              value={image.alt}
              onCommit={(alt) => set(image.src, alt)}
              data-testid={`field-${field.name}-alt`}
            />
            <div className="content-row">
              <Button size="sm" disabled={busy} onClick={() => picker.current?.click()}>
                {t(busy ? "content.image.busy" : "content.image.replace")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onChange(null)}
                data-testid={`field-${field.name}-remove`}
              >
                <X size={12} /> {t("content.image.remove")}
              </Button>
            </div>
          </div>
        </div>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={() =>
          openImages((picked) => set(picked.url, image.alt.trim() || (picked.alt ?? "")))
        }
        data-testid={`field-${field.name}-library`}
      >
        {t("media.library")}
      </Button>
      <Input
        mono
        aria-label={t("content.image.url")}
        placeholder={t("content.image.url")}
        value={image.src}
        onCommit={(src) => set(src, image.alt)}
        data-testid={`field-${field.name}-src`}
      />
      <input
        ref={picker}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        data-testid={`field-${field.name}-file`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
    </fieldset>
  );
}

function Chips(props: {
  field: Field;
  chosen: readonly string[];
  options: readonly { value: string; label: string }[];
  onChange(value: JsonValue): void;
}) {
  const { field, chosen, options, onChange } = props;
  return (
    <div className="chips" data-testid={`field-${field.name}`}>
      {options.map(({ value, label }) => {
        const on = chosen.includes(value);
        return (
          <button
            key={value}
            type="button"
            className="chip"
            aria-pressed={on}
            data-active={on || undefined}
            onClick={() => {
              const next = on ? chosen.filter((each) => each !== value) : [...chosen, value];
              onChange(next.length > 0 ? next : null);
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function References({ field, value, onChange }: ControlProps) {
  const options = JSON.parse(
    useDoc((doc) =>
      JSON.stringify(
        queryEntries(doc, field.collection ?? "", { drafts: true }).map((entry) => ({
          value: entry.id,
          label: entryTitle(doc, entry),
        })),
      ),
    ),
  ) as { value: string; label: string }[];
  if (field.type === "references")
    return (
      <Chips
        field={field}
        chosen={Array.isArray(value) ? value.map(String) : []}
        options={options}
        onChange={onChange}
      />
    );
  return (
    <Select
      ariaLabel={labelOf(field)}
      data-testid={`field-${field.name}`}
      value={words(value)}
      onChange={(next) => onChange(next === NONE ? null : next)}
      options={[{ value: NONE, label: t("content.unset") }, ...options]}
    />
  );
}

/** "2026-01-31T18:30" as the browser's field has it, in the time of whoever is typing. */
function localTime(iso: string): string {
  const date = new Date(iso);
  if (iso === "" || Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The control for one field of an entry, by the field's type. */
export function FieldControl(props: ControlProps) {
  const { field, value, onChange } = props;
  const label = labelOf(field);
  const testId = `field-${field.name}`;
  const text = (more: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <Input
      aria-label={label}
      data-testid={testId}
      value={words(value)}
      onCommit={(next) => onChange(next.trim() === "" ? null : next)}
      spellCheck={field.type === "text"}
      {...more}
    />
  );
  switch (field.type) {
    case "longtext":
      return <LongText {...props} />;
    case "richtext":
      return (
        <MarkdownEditor
          label={label}
          value={words(value)}
          onCommit={(next) => onChange(next === "" ? null : next)}
          data-testid={testId}
        />
      );
    case "number":
      return text({
        type: "number",
        step: "any",
        value: typeof value === "number" ? String(value) : "",
        onCommit: (next) => {
          const number = Number(next);
          if (next.trim() === "") onChange(null);
          else if (Number.isFinite(number)) onChange(number);
        },
      });
    case "boolean":
      return (
        <span data-testid={testId}>
          <Segmented
            ariaLabel={label}
            value={value === true ? "yes" : "no"}
            onChange={(next) => onChange(next === "yes")}
            options={[
              { value: "no", label: t("content.no") },
              { value: "yes", label: t("content.yes") },
            ]}
          />
        </span>
      );
    case "date":
      return text({ type: "date" });
    case "datetime":
      return text({
        type: "datetime-local",
        value: localTime(words(value)),
        onCommit: (next) => {
          const date = new Date(next);
          onChange(Number.isNaN(date.getTime()) ? null : date.toISOString());
        },
      });
    case "select":
      return (
        <Select
          ariaLabel={label}
          data-testid={testId}
          value={words(value)}
          onChange={(next) => onChange(next === NONE ? null : next)}
          options={[
            { value: NONE, label: t("content.unset") },
            ...(field.options ?? []).map((option) => ({ value: option, label: option })),
          ]}
        />
      );
    case "multiselect":
      return (
        <Chips
          field={field}
          chosen={Array.isArray(value) ? value.map(String) : []}
          options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
          onChange={onChange}
        />
      );
    case "image":
      return <ImageControl {...props} />;
    case "color":
      return (
        <span data-testid={testId}>
          <ColorField
            ariaLabel={label}
            value={words(value)}
            onCommit={(next) => onChange(next || null)}
          />
        </span>
      );
    case "reference":
    case "references":
      return <References {...props} />;
    case "json":
      return <JsonText {...props} />;
    case "email":
      return text({ type: "email" });
    case "url":
    case "file":
      return text({ mono: true, placeholder: "https://…" });
    default:
      return text();
  }
}
