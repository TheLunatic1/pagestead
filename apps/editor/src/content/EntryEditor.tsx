import { collectionOf, entryPage, entryProblems, getRecord, titleField } from "@pagestead/doc";
import { Slug } from "@pagestead/schema";
import { IconButton, Input, Menu, Segmented } from "@pagestead/ui";
import { Copy, Eye, MoreHorizontal, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, getDoc, setPage, setPreviewEntry, useDoc } from "../session.ts";
import { FieldControl } from "./FieldControl.tsx";
import { labelOf } from "./FieldsDialog.tsx";
import { closeContent, contentUi } from "./state.ts";
import { slugForTitle } from "./text.ts";

/** Close the Content screen on the page made for this entry's collection, showing the entry. */
export function showOnPage(entryId: string): void {
  const doc = getDoc();
  const entry = getRecord(doc.entries, entryId);
  const page = entry && entryPage(doc, entry.collectionId);
  if (!page) return;
  setPreviewEntry(entryId);
  setPage(page.id);
  closeContent();
}

/** Everything one entry holds, as a form. Each field is recorded when it is left. */
export function EntryEditor({ entryId }: { entryId: string }) {
  const entry = useDoc(useCallback((doc) => getRecord(doc.entries, entryId), [entryId]));
  const collection = useDoc((doc) => collectionOf(doc, entry?.collectionId));
  const hasPage = useDoc(
    (doc) => entry !== undefined && entryPage(doc, entry.collectionId) !== undefined,
  );
  const problems = useDoc((doc) => (entry ? JSON.stringify(entryProblems(doc, entry)) : "[]"));
  // A slug that cannot be used stays in the box, marked, until it can or is put back.
  const [slug, setSlug] = useState<string | null>(null);
  if (!entry || !collection) return null;
  const messages = new Map(
    (JSON.parse(problems) as { field: string; message: string }[]).map((each) => [
      each.field,
      each.message,
    ]),
  );
  const published = entry.status === "published";
  const slugOk = slug === null || Slug.safeParse(slug).success;
  return (
    <div className="entry" data-testid="entry-editor" data-entry={entry.id}>
      <header className="entry-head">
        <div className="entry-status">
          <Segmented
            ariaLabel={t("content.status")}
            value={entry.status}
            onChange={(status) => dispatch("entry.update", { id: entry.id, status })}
            options={[
              { value: "draft", label: t("content.status.draft") },
              { value: "published", label: t("content.status.published") },
            ]}
          />
          <span data-testid="entry-status-hint">
            {t(published ? "content.status.published.hint" : "content.status.draft.hint")}
          </span>
        </div>
        {hasPage && (
          <IconButton
            label={t("content.entry.show")}
            onClick={() => showOnPage(entry.id)}
            data-testid="entry-show"
          >
            <Eye size={15} />
          </IconButton>
        )}
        <Menu
          align="end"
          items={[
            {
              id: "duplicate",
              label: t("content.entry.duplicate"),
              icon: <Copy size={13} />,
              onSelect: () => {
                const made = dispatch("entry.duplicate", { id: entry.id }) as
                  | { id?: string }
                  | undefined;
                if (made?.id) contentUi.set({ entryId: made.id });
              },
            },
            {
              id: "delete",
              label: t("content.entry.delete"),
              icon: <Trash2 size={13} />,
              danger: true,
              onSelect: () => {
                if (dispatch("entry.remove", { id: entry.id }) !== undefined)
                  contentUi.set({ entryId: null });
              },
            },
          ]}
          trigger={
            <IconButton label={t("content.entry.more")} data-testid="entry-menu">
              <MoreHorizontal size={15} />
            </IconButton>
          }
        />
      </header>
      <div className="entry-form ui-scroll">
        {collection.fields.map((field) => {
          const problem = messages.get(field.name);
          // Until it is published, an empty required field is work to do, not a mistake.
          const missing = entry.values[field.name] === undefined;
          return (
            <div
              className="entry-field"
              key={field.name}
              data-problem={(problem && !(missing && !published)) || undefined}
            >
              <div className="entry-label">
                <span>{labelOf(field)}</span>
                {field.required && <small>{t("content.required")}</small>}
              </div>
              <FieldControl
                field={field}
                value={entry.values[field.name]}
                onChange={(value) => {
                  const slug =
                    field === titleField(collection)
                      ? slugForTitle(getDoc(), entry, value)
                      : undefined;
                  dispatch("entry.update", {
                    id: entry.id,
                    values: { [field.name]: value },
                    ...(slug === undefined ? {} : { slug, redirect: true }),
                  });
                }}
              />
              {problem && !missing && <p className="content-problem">{problem}</p>}
              {field.help && <p className="entry-help">{field.help}</p>}
            </div>
          );
        })}
        <div className="entry-field">
          <div className="entry-label">
            <span>{t("content.slug")}</span>
          </div>
          <Input
            mono
            aria-label={t("content.slug")}
            value={slug ?? entry.slug}
            invalid={!slugOk}
            onChange={setSlug}
            onCommit={(next) => {
              if (
                next === entry.slug ||
                dispatch("entry.update", { id: entry.id, slug: next, redirect: true }) !== undefined
              )
                setSlug(null);
            }}
            data-testid="entry-slug"
          />
          <p className="entry-help">{t("content.slug.hint")}</p>
        </div>
      </div>
    </div>
  );
}
