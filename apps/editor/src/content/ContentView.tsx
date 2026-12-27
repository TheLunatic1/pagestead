import { freeCollectionId } from "@pagestead/commands";
import { collectionOf, entryPage, entryTitle, getRecord, queryEntries } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { Button, Dialog, IconButton, Input, Menu, type MenuItem } from "@pagestead/ui";
import {
  FileText,
  Images,
  Inbox,
  Languages,
  LayoutList,
  ListPlus,
  Mail,
  MoreHorizontal,
  PanelTop,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  UserRound,
  Zap,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useCan } from "../access/access.ts";
import { hasEngine } from "../engine.ts";
import { openMessages, useFreshForms, useInbox } from "../forms/state.ts";
import { t } from "../i18n.ts";
import { openImport } from "../imports/state.ts";
import { openLanguages } from "../languages/state.ts";
import { openImages } from "../media/library.ts";
import { openMembers } from "../members/state.ts";
import { openOutreach } from "../outreach/state.ts";
import {
  dispatch,
  dispatchAll,
  getDoc,
  insertItem,
  leaveComponent,
  notify,
  setPage,
  ui,
  useDoc,
} from "../session.ts";
import { openShop } from "../shop/state.ts";
import { Confirm, Prompt } from "../theme/shared.tsx";
import { blogSteps, entryPageSteps, listItem } from "./design.ts";
import { EntryEditor } from "./EntryEditor.tsx";
import { FieldsDialog } from "./FieldsDialog.tsx";
import { type CollectionPreset, PRESETS } from "./presets.ts";
import { closeContent, contentUi, openContent, useContentUi } from "./state.ts";
import "./content.css";

/** Make the page every entry of a collection gets, and go to it. */
export function makeEntryPage(collectionId: string): void {
  const collection = collectionOf(getDoc(), collectionId);
  if (!collection) return;
  const made = dispatchAll(entryPageSteps(getDoc(), collection))?.[0] as
    | { pageId?: string }
    | undefined;
  if (made?.pageId) {
    setPage(made.pageId);
    closeContent();
  }
}

function addList(collectionId: string): void {
  if (ui.get().returnPageId !== null) leaveComponent();
  const collection = collectionOf(getDoc(), collectionId);
  if (!collection) return;
  insertItem(listItem(getDoc(), collection));
  closeContent();
  notify(t("content.list.added", { name: collection.name }), "success");
}

function PresetPicker(props: { onPick(preset: CollectionPreset): void }) {
  return (
    <div className="content-presets">
      {PRESETS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          className="content-preset"
          onClick={() => props.onPick(preset)}
          data-testid={`collection-preset-${preset.id}`}
        >
          <strong>{t(`content.preset.${preset.id}`)}</strong>
          <span>{t(`content.preset.${preset.id}.text`)}</span>
        </button>
      ))}
    </div>
  );
}

/** Name it, and it is made: the collection and, when entries are read one by one, their page. */
function CreateDialog({ preset, onClose }: { preset: CollectionPreset; onClose(): void }) {
  const [name, setName] = useState(preset.name);
  const [page, setPageToo] = useState(preset.page);
  const create = () => {
    const clean = name.trim();
    if (clean === "") return;
    if (preset.id === "blog") {
      const { singular, sort = "", fields } = preset;
      const id = freeCollectionId(getDoc(), clean);
      if (!dispatchAll(blogSteps(getDoc(), { id, name: clean, singular, sort, fields }, page)))
        return;
      openContent(id);
      onClose();
      return;
    }
    const made = dispatch("collection.create", {
      name: clean,
      // What one is called no longer fits once the collection is called something else.
      ...(preset.singular !== "" && clean === preset.name ? { singular: preset.singular } : {}),
      ...(preset.sort ? { sort: preset.sort } : {}),
      fields: preset.fields,
    }) as { id?: string } | undefined;
    if (!made?.id) return;
    const collection = collectionOf(getDoc(), made.id);
    if (page && collection) dispatchAll(entryPageSteps(getDoc(), collection));
    openContent(made.id);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("content.new.title")}
      data-testid="collection-create"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("theme.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={name.trim() === ""}
            onClick={create}
            data-testid="collection-create-confirm"
          >
            {t("content.new.create")}
          </Button>
        </>
      }
    >
      <form
        className="field-form"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div>
          <span className="ui-micro">{t("content.new.name")}</span>
          <Input
            autoFocus
            aria-label={t("content.new.name")}
            value={name}
            onChange={setName}
            data-testid="collection-name"
          />
        </div>
        <label className="content-check">
          <input
            type="checkbox"
            checked={page}
            onChange={(event) => setPageToo(event.target.checked)}
            data-testid="collection-with-page"
          />
          {t("content.new.page")}
        </label>
      </form>
    </Dialog>
  );
}

function newEntry(collectionId: string): void {
  const made = dispatch("entry.create", { collectionId }) as { id?: string } | undefined;
  if (made?.id) contentUi.set({ entryId: made.id });
}

function Entries({ collectionId }: { collectionId: string }) {
  const collection = useDoc((doc) => collectionOf(doc, collectionId));
  const table = useDoc((doc) => doc.entries);
  const collections = useDoc((doc) => doc.collections);
  const page = useDoc((doc) => entryPage(doc, collectionId)?.id);
  const entryId = useContentUi((s) => s.entryId);
  const [query, setQuery] = useState("");
  const design = useCan("design.write");
  const write = useCan("content.write");
  const [dialog, setDialog] = useState<"fields" | "rename" | "delete" | null>(null);
  const all = useMemo(() => {
    const doc = { entries: table, collections } as Document;
    return queryEntries(doc, collectionId, { drafts: true }).map((entry) => ({
      id: entry.id,
      slug: entry.slug,
      draft: entry.status === "draft",
      title: entryTitle(doc, entry),
    }));
  }, [table, collections, collectionId]);
  if (!collection) return null;
  const wanted = query.trim().toLowerCase();
  const shown = all.filter((entry) =>
    `${entry.title} ${entry.slug}`.toLowerCase().includes(wanted),
  );
  const one = collection.singular ?? t("content.entry");
  return (
    <section className="content-entries" aria-label={collection.name}>
      <header className="content-head">
        <strong data-testid="collection-title">{collection.name}</strong>
        {design && (
          <IconButton
            size="sm"
            label={t("content.fields")}
            onClick={() => setDialog("fields")}
            data-testid="collection-fields"
          >
            <SlidersHorizontal size={13} />
          </IconButton>
        )}
        {(design || page) && (
          <Menu
            align="end"
            items={[
              {
                id: "page",
                label: t(page ? "content.page.open" : "content.page.make"),
                icon: <PanelTop size={13} />,
                onSelect: () => {
                  if (!page) return makeEntryPage(collectionId);
                  setPage(page);
                  closeContent();
                },
              },
              ...(design
                ? ([
                    {
                      id: "list",
                      label: t("content.list.add"),
                      icon: <ListPlus size={13} />,
                      onSelect: () => addList(collectionId),
                    },
                    { type: "separator" },
                    {
                      id: "rename",
                      label: t("content.rename"),
                      icon: <Pencil size={13} />,
                      onSelect: () => setDialog("rename"),
                    },
                    {
                      id: "delete",
                      label: t("content.delete"),
                      icon: <Trash2 size={13} />,
                      danger: true,
                      onSelect: () => setDialog("delete"),
                    },
                  ] satisfies MenuItem[])
                : []),
            ]}
            trigger={
              <IconButton
                size="sm"
                label={t("content.more", { name: collection.name })}
                data-testid="collection-menu"
              >
                <MoreHorizontal size={14} />
              </IconButton>
            }
          />
        )}
      </header>
      <div className="content-tools">
        <Input
          value={query}
          onChange={setQuery}
          aria-label={t("content.search", { name: collection.name })}
          placeholder={t("content.search", { name: collection.name })}
          prefix={<Search size={13} />}
          data-testid="entry-search"
        />
        {write && (
          <Button variant="primary" onClick={() => newEntry(collectionId)} data-testid="entry-new">
            <Plus size={13} /> {t("content.entry.new", { name: one })}
          </Button>
        )}
      </div>
      <ul className="content-list ui-scroll" data-testid="entry-list">
        {shown.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              className="content-item"
              aria-current={entry.id === entryId || undefined}
              onClick={() => contentUi.set({ entryId: entry.id })}
              data-testid={`entry-${entry.slug}`}
            >
              <span className="content-item-name">{entry.title}</span>
              {entry.draft && <em>{t("content.status.draft")}</em>}
              <small>{entry.slug}</small>
            </button>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="content-none">
            {wanted === "" ? t("content.none") : t("content.noMatch", { query })}
          </li>
        )}
      </ul>
      {dialog === "fields" && (
        <FieldsDialog collectionId={collectionId} onClose={() => setDialog(null)} />
      )}
      <Prompt
        open={dialog === "rename"}
        title={t("content.rename")}
        label={t("content.rename.label")}
        initial={collection.name}
        confirm={t("content.save")}
        onClose={() => setDialog(null)}
        onSubmit={(name) => dispatch("collection.update", { id: collectionId, name })}
        data-testid="collection-rename"
      />
      <Confirm
        open={dialog === "delete"}
        title={t("content.delete.title", { name: collection.name })}
        description={t("content.delete.text", { count: all.length })}
        confirm={t("content.delete")}
        onClose={() => setDialog(null)}
        onConfirm={() => {
          if (dispatch("collection.remove", { id: collectionId }) !== undefined)
            contentUi.set({ collectionId: null, entryId: null });
        }}
        data-testid="collection-delete"
      />
    </section>
  );
}

function NavMessages() {
  useFreshForms();
  const unread = useInbox((s) => s.forms?.reduce((sum, form) => sum + form.unread, 0) ?? 0);
  if (!useCan("content.write")) return null;
  return (
    <button
      type="button"
      className="content-item content-images"
      onClick={() => openMessages()}
      data-testid="content-messages"
    >
      <Inbox size={13} />
      <span className="content-item-name">{t("forms.open")}</span>
      {unread > 0 && <small>{unread}</small>}
    </button>
  );
}

/**
 * The content of the site, over the whole workspace: collections, their entries, and the
 * one being written. The canvas under it keeps running, so going back is immediate.
 */
export function ContentView() {
  const { open, collectionId, entryId } = useContentUi((s) => s);
  const admin = useCan("admin");
  const list = JSON.parse(
    useDoc((doc) => {
      const counts = new Map<string, number>();
      for (const entry of Object.values(doc.entries))
        counts.set(entry.collectionId, (counts.get(entry.collectionId) ?? 0) + 1);
      return JSON.stringify(
        Object.values(doc.collections)
          .map(({ id, name }) => ({ id, name, count: counts.get(id) ?? 0 }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    }),
  ) as { id: string; name: string; count: number }[];
  const [preset, setPreset] = useState<CollectionPreset | null>(null);
  const [picking, setPicking] = useState(false);
  const design = useCan("design.write");
  // What was open may be gone (deleted elsewhere, undone): fall back rather than show nothing.
  const current = list.find((each) => each.id === collectionId)?.id ?? list[0]?.id;
  const entry = useDoc(
    useCallback(
      (doc: Document) => {
        const found = entryId === null ? undefined : getRecord(doc.entries, entryId);
        return found && found.collectionId === current ? found.id : undefined;
      },
      [entryId, current],
    ),
  );
  if (!open) return null;
  const choosing = list.length === 0 || picking;
  return (
    <div className="content-view" data-testid="content-view">
      <nav className="content-nav" aria-label={t("content.collections")}>
        <header className="content-head">
          <span className="ui-micro">{t("content.collections")}</span>
          {design && (
            <IconButton
              size="sm"
              label={t("content.new")}
              active={picking}
              onClick={() => setPicking(!picking)}
              data-testid="collection-new"
            >
              <Plus size={14} />
            </IconButton>
          )}
        </header>
        <ul className="content-list ui-scroll">
          {list.map(({ id, name, count }) => (
            <li key={id}>
              <button
                type="button"
                className="content-item"
                aria-current={(!choosing && id === current) || undefined}
                onClick={() => {
                  setPicking(false);
                  openContent(id);
                }}
                data-testid={`collection-${id}`}
              >
                <LayoutList size={13} />
                <span className="content-item-name">{name}</span>
                <small>{count}</small>
              </button>
            </li>
          ))}
        </ul>
        <NavMessages />
        <button
          type="button"
          className="content-item content-images"
          onClick={openLanguages}
          data-testid="content-languages"
        >
          <Languages size={13} />
          <span className="content-item-name">{t("lang.open")}</span>
        </button>
        {admin &&
          (
            [
              ["shop", ShoppingBag, "shop.open", openShop],
              ["members", UserRound, "members.open", openMembers],
              ["newsletter", Mail, "news.open", () => openOutreach("newsletter")],
              ["automations", Zap, "auto.open", () => openOutreach("automations")],
            ] as const
          ).map(([name, Icon, label, open]) => (
            <button
              key={name}
              type="button"
              className="content-item content-images"
              onClick={open}
              data-testid={`content-${name}`}
            >
              <Icon size={13} />
              <span className="content-item-name">{t(label)}</span>
            </button>
          ))}
        <button
          type="button"
          className="content-item content-images"
          onClick={() => openImages()}
          data-testid="content-images"
        >
          <Images size={13} />
          <span className="content-item-name">{t("media.open")}</span>
        </button>
      </nav>
      {choosing || current === undefined ? (
        <div className="content-start ui-scroll" data-testid="content-start">
          <h2>{t(list.length === 0 ? "content.empty.title" : "content.new.title")}</h2>
          <p>
            {t(
              !design
                ? "access.content.empty"
                : list.length === 0
                  ? "content.empty.text"
                  : "content.new.text",
            )}
          </p>
          {design && <PresetPicker onPick={setPreset} />}
          {admin && hasEngine() && (
            <Button onClick={() => openImport("wordpress")} data-testid="content-wordpress">
              {t("wp.open")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <Entries key={current} collectionId={current} />
          {entry ? (
            <EntryEditor key={entry} entryId={entry} />
          ) : (
            <div className="content-blank">
              <FileText size={20} />
              <p>{t("content.pickEntry")}</p>
            </div>
          )}
        </>
      )}
      {preset && (
        <CreateDialog
          preset={preset}
          onClose={() => {
            setPreset(null);
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}
