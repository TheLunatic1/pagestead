import { collectionOf, entryTitle, getRecord, queryEntries, shownEntry } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { Button, Select } from "@pagestead/ui";
import { Pencil } from "lucide-react";
import { useCallback } from "react";
import { t } from "../i18n.ts";
import { setPreviewEntry, useDoc, useUi } from "../session.ts";
import { openContent } from "./state.ts";

interface Info {
  one: string;
  collectionId: string;
  shown: string;
  entries: { value: string; label: string }[];
}

/** Over the canvas on a page made for entries: how far an edit reaches, and whose content is shown. */
export function EntryBanner() {
  const { pageId, previewEntry } = useUi((s) => ({
    pageId: s.pageId,
    previewEntry: s.previewEntry,
  }));
  const info = JSON.parse(
    useDoc(
      useCallback(
        (doc: Document) => {
          const collection = collectionOf(doc, getRecord(doc.pages, pageId)?.collectionId);
          if (!collection) return "null";
          const found: Info = {
            one: collection.singular ?? t("content.entry"),
            collectionId: collection.id,
            shown: shownEntry(doc, pageId, previewEntry ?? undefined)?.id ?? "",
            entries: queryEntries(doc, collection.id, { drafts: true }).map((entry) => ({
              value: entry.id,
              label: entryTitle(doc, entry),
            })),
          };
          return JSON.stringify(found);
        },
        [pageId, previewEntry],
      ),
    ),
  ) as Info | null;
  if (!info) return null;
  return (
    <div className="cmp-banner entry-banner" data-testid="entry-banner">
      <div className="cmp-banner-text">
        <strong>{t("content.banner", { name: info.one })}</strong>
        <span>{t("content.banner.text", { count: info.entries.length })}</span>
      </div>
      <div className="cmp-banner-variants">
        <span className="ui-micro">{t("content.banner.showing")}</span>
        <Select
          ariaLabel={t("content.banner.showing")}
          size="sm"
          value={info.shown}
          placeholder={t("content.banner.none")}
          options={info.entries}
          onChange={setPreviewEntry}
          data-testid="entry-banner-pick"
        />
        {info.shown !== "" && (
          <Button
            size="sm"
            onClick={() => openContent(info.collectionId, info.shown)}
            data-testid="entry-banner-edit"
          >
            <Pencil size={12} /> {t("content.banner.edit")}
          </Button>
        )}
      </div>
    </div>
  );
}
