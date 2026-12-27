import { collectionOf, contentFile, openCollections } from "@pagestead/doc";
import { type Collection, type Field, FieldName, FieldType } from "@pagestead/schema";
import { Button, Dialog, IconButton, Input, Segmented, Select } from "@pagestead/ui";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, useDoc } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { fieldNameFrom } from "./text.ts";

export const labelOf = (field: Field): string => field.label ?? field.name;

const lines = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

/** One field, new or being changed. The name follows the label until it is typed by hand. */
function FieldForm(props: { collection: Collection; field?: Field; onDone(): void }) {
  const { collection, field, onDone } = props;
  const others = useDoc((doc) =>
    JSON.stringify(Object.values(doc.collections).map((c) => [c.id, c.name])),
  );
  const targets = JSON.parse(others) as [string, string][];
  const taken = collection.fields.filter((each) => each !== field).map((each) => each.name);
  const [label, setLabel] = useState(field ? labelOf(field) : "");
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "text");
  const [required, setRequired] = useState(field?.required === true);
  const [options, setOptions] = useState((field?.options ?? []).join("\n"));
  const [target, setTarget] = useState(field?.collection ?? targets[0]?.[0] ?? "");
  const [help, setHelp] = useState(field?.help ?? "");
  const choices = type === "select" || type === "multiselect";
  const refers = type === "reference" || type === "references";
  const finalName = name.trim() !== "" ? name.trim() : fieldNameFrom(label, taken);
  const nameOk = FieldName.safeParse(finalName).success && !taken.includes(finalName);
  const ready = label.trim() !== "" && nameOk && (!choices || lines(options).length > 0);
  const save = () => {
    if (!ready) return;
    const values = {
      name: finalName,
      type,
      label: label.trim(),
      required,
      options: choices ? lines(options) : null,
      collection: refers ? target : null,
      help: help.trim() === "" ? null : help.trim(),
    };
    const done = field
      ? dispatch("collection.updateField", { id: collection.id, name: field.name, set: values })
      : dispatch("collection.addField", {
          id: collection.id,
          field: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)),
        });
    if (done !== undefined) onDone();
  };
  return (
    <form
      className="field-form"
      data-testid="field-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="field-form-two">
        <div>
          <span className="ui-micro">{t("content.field.label")}</span>
          <Input
            autoFocus
            aria-label={t("content.field.label")}
            value={label}
            onChange={setLabel}
            data-testid="field-label"
          />
        </div>
        <div>
          <span className="ui-micro">{t("content.field.type")}</span>
          <Select
            ariaLabel={t("content.field.type")}
            value={type}
            onChange={(next) => setType(next as FieldType)}
            options={FieldType.options
              .filter((each) => targets.length > 0 || !each.startsWith("reference"))
              .map((each) => ({ value: each, label: t(`content.type.${each}`) }))}
            data-testid="field-type"
          />
        </div>
      </div>
      {choices && (
        <div>
          <span className="ui-micro">{t("content.field.options")}</span>
          <textarea
            className="content-area"
            rows={4}
            aria-label={t("content.field.options")}
            value={options}
            onChange={(event) => setOptions(event.target.value)}
            data-testid="field-options"
          />
        </div>
      )}
      {refers && (
        <div>
          <span className="ui-micro">{t("content.field.collection")}</span>
          <Select
            ariaLabel={t("content.field.collection")}
            value={target}
            onChange={setTarget}
            options={targets.map(([value, text]) => ({ value, label: text }))}
            data-testid="field-target"
          />
        </div>
      )}
      <div className="field-form-two">
        <div>
          <span className="ui-micro">{t("content.field.name")}</span>
          <Input
            mono
            aria-label={t("content.field.name")}
            value={name}
            placeholder={label.trim() === "" ? "" : finalName}
            invalid={name !== "" && !nameOk}
            onChange={setName}
            data-testid="field-name"
          />
        </div>
        <div>
          <span className="ui-micro">{t("content.field.required")}</span>
          <Segmented
            ariaLabel={t("content.field.required")}
            value={required ? "yes" : "no"}
            onChange={(next) => setRequired(next === "yes")}
            options={[
              { value: "no", label: t("content.no") },
              { value: "yes", label: t("content.yes") },
            ]}
          />
        </div>
      </div>
      <div>
        <span className="ui-micro">{t("content.field.help")}</span>
        <Input aria-label={t("content.field.help")} value={help} onChange={setHelp} />
      </div>
      <div className="content-row content-row-end">
        <Button size="sm" variant="ghost" type="button" onClick={onDone}>
          {t("theme.cancel")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          type="submit"
          disabled={!ready}
          data-testid="field-save"
        >
          {t(field ? "content.save" : "content.fields.add")}
        </Button>
      </div>
    </form>
  );
}

const NO_SORT = "";

/** The shape of a collection: its fields, their order, and how lists are sorted. */
export function FieldsDialog({ collectionId, onClose }: { collectionId: string; onClose(): void }) {
  const collection = useDoc((doc) => collectionOf(doc, collectionId));
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Field | null>(null);
  const isOpen = useDoc((doc) => openCollections(doc).includes(collection?.id ?? ""));
  if (!collection) return null;
  const sortable = collection.fields.filter((field) =>
    ["text", "number", "date", "datetime", "select", "boolean"].includes(field.type),
  );
  const move = (name: string, index: number) =>
    dispatch("collection.moveField", { id: collection.id, name, index });
  return (
    <Dialog
      open
      onClose={onClose}
      className="fields-dialog"
      title={t("content.fields.title", { name: collection.name })}
      description={t("content.fields.text")}
      data-testid="fields-dialog"
      footer={
        <Button variant="primary" onClick={onClose} data-testid="fields-done">
          {t("content.done")}
        </Button>
      }
    >
      <ul className="fields-list ui-scroll">
        {collection.fields.map((field, index) => (
          <li key={field.name} data-testid={`field-row-${field.name}`}>
            {editing === field.name ? (
              <FieldForm collection={collection} field={field} onDone={() => setEditing(null)} />
            ) : (
              <div className="fields-row">
                <span className="fields-name">
                  <strong>{labelOf(field)}</strong>
                  <small>
                    {t(`content.type.${field.type}`)}
                    {field.required ? ` · ${t("content.required")}` : ""}
                  </small>
                </span>
                <IconButton
                  size="sm"
                  label={t("content.field.up")}
                  disabled={index === 0}
                  onClick={() => move(field.name, index - 1)}
                  data-testid={`field-up-${field.name}`}
                >
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t("content.field.down")}
                  disabled={index === collection.fields.length - 1}
                  onClick={() => move(field.name, index + 1)}
                >
                  <ArrowDown size={13} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t("content.field.edit", { name: labelOf(field) })}
                  onClick={() => setEditing(field.name)}
                  data-testid={`field-edit-${field.name}`}
                >
                  <Pencil size={13} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={t("content.field.remove")}
                  onClick={() => setRemoving(field)}
                  data-testid={`field-remove-${field.name}`}
                >
                  <Trash2 size={13} />
                </IconButton>
              </div>
            )}
          </li>
        ))}
        <li>
          {editing === "" ? (
            <FieldForm collection={collection} onDone={() => setEditing(null)} />
          ) : (
            <Button size="sm" onClick={() => setEditing("")} data-testid="field-add">
              <Plus size={13} /> {t("content.fields.add")}
            </Button>
          )}
        </li>
      </ul>
      <div className="fields-sort">
        <span className="ui-micro">{t("content.fields.sort")}</span>
        <Select
          ariaLabel={t("content.fields.sort")}
          size="sm"
          value={collection.sort ?? NO_SORT}
          onChange={(next) =>
            dispatch("collection.update", {
              id: collection.id,
              sort: next === NO_SORT ? null : next,
            })
          }
          options={[
            { value: NO_SORT, label: t("content.fields.sort.none") },
            ...sortable.flatMap((field) => [
              { value: field.name, label: t("content.fields.sort.up", { name: labelOf(field) }) },
              {
                value: `-${field.name}`,
                label: t("content.fields.sort.down", { name: labelOf(field) }),
              },
            ]),
          ]}
          data-testid="fields-sort"
        />
      </div>
      <label className="settings-check">
        <input
          type="checkbox"
          className="settings-checkbox"
          checked={isOpen}
          onChange={(event) =>
            dispatch("collection.update", { id: collection.id, open: event.target.checked })
          }
          data-testid="fields-open"
        />
        <span>{t("content.open")}</span>
      </label>
      <p className="settings-hint">
        {isOpen
          ? t("content.open.at", { path: contentFile(collection.id) })
          : t("content.open.hint")}
      </p>
      <Confirm
        open={removing !== null}
        title={t("content.field.remove.title", { name: removing ? labelOf(removing) : "" })}
        description={t("content.field.remove.text")}
        confirm={t("content.field.remove")}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          removing && dispatch("collection.removeField", { id: collection.id, name: removing.name })
        }
        data-testid="field-remove"
      />
    </Dialog>
  );
}
