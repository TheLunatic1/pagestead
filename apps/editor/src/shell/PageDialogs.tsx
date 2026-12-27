import type { BatchStep } from "@pagestead/commands";
import { ACCESS_META, pageAccess, redirectPath } from "@pagestead/doc";
import type { JsonValue, Page } from "@pagestead/schema";
import { Button, Dialog, Input, Select } from "@pagestead/ui";
import { useState } from "react";
import { t } from "../i18n.ts";
import { useAudiences } from "../members/state.ts";
import { pathError } from "../panels/PagesPanel.tsx";
import { dispatch, dispatchAll, useDoc } from "../session.ts";
import { closeDialog } from "./shell.ts";

/** The `Page.meta` keys the settings dialog edits. The site format and the renderer know them. */
const META = {
  description: "description",
  lang: "lang",
  image: "og:image",
  canonical: "canonical",
  robots: "robots",
  head: "cms:head",
  css: "cms:css",
} as const;

const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NOINDEX = /^(noindex|none)$/i;

const text = (value: JsonValue | undefined) => (typeof value === "string" ? value : "");
const robotsTokens = (value: string) =>
  value
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter(Boolean);

interface Form {
  title: string;
  path: string;
  /** The collection whose entries each get this page; "" for an ordinary page. */
  collection: string;
  description: string;
  lang: string;
  image: string;
  canonical: string;
  noindex: boolean;
  /** Who may see it: "" for everybody, "members" or "group:Name". */
  access: string;
  head: string;
  css: string;
}

function formOf(page: Page): Form {
  return {
    title: page.title,
    path: page.path,
    collection: page.collectionId ?? "",
    description: text(page.meta[META.description]),
    lang: text(page.meta[META.lang]),
    image: text(page.meta[META.image]),
    canonical: text(page.meta[META.canonical]),
    noindex: robotsTokens(text(page.meta[META.robots])).some((token) => NOINDEX.test(token)),
    access: pageAccess(page)
      ? text(page.meta[ACCESS_META]).startsWith("group:")
        ? text(page.meta[ACCESS_META])
        : "members"
      : "",
    head: text(page.meta[META.head]),
    css: text(page.meta[META.css]),
  };
}

/** The one `page.update` that turns the page into what the form says, or null for no change. */
function changesOf(page: Page, form: Form): Record<string, unknown> | null {
  const before = formOf(page);
  const input: Record<string, unknown> = {};
  const meta: Record<string, JsonValue> = {};
  if (form.title !== before.title) input.title = form.title;
  if (form.path !== before.path) input.path = form.path;
  const strings: [keyof Form, string, boolean][] = [
    ["description", META.description, true],
    ["lang", META.lang, true],
    ["image", META.image, true],
    ["canonical", META.canonical, true],
    ["access", ACCESS_META, true],
    // Code is kept exactly as typed.
    ["head", META.head, false],
    ["css", META.css, false],
  ];
  for (const [field, key, trim] of strings) {
    const value = trim ? String(form[field]).trim() : String(form[field]);
    if (value === before[field]) continue;
    meta[key] = value.trim() === "" ? null : value;
  }
  if (form.noindex !== before.noindex) {
    // Other instructions for robots ("nofollow") stay as they are.
    const rest = robotsTokens(text(page.meta[META.robots])).filter((token) => !NOINDEX.test(token));
    const tokens = form.noindex ? ["noindex", ...rest] : rest;
    meta[META.robots] = tokens.length > 0 ? tokens.join(", ") : null;
  }
  if (Object.keys(meta).length > 0) input.meta = meta;
  return Object.keys(input).length > 0 ? input : null;
}

function PageSettingsForm({ page }: { page: Page }) {
  const [form, setForm] = useState(() => formOf(page));
  const [redirect, setRedirect] = useState(true);
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((old) => ({ ...old, [key]: value }));
  const path = form.path.trim();
  const pathProblem = path === page.path ? "" : pathError(path, page.id);
  const langProblem = form.lang.trim() !== "" && !LANG.test(form.lang.trim());
  const collections = JSON.parse(
    useDoc((doc) =>
      JSON.stringify(
        Object.values(doc.collections).map(({ id, name }) => ({ value: id, label: name })),
      ),
    ),
  ) as { value: string; label: string }[];
  // Only an address with one part left open can stand for every entry.
  const canRepeat = collections.length > 0 && (path.match(/\[[^\]/]+\]/g) ?? []).length === 1;
  const changes = changesOf(page, { ...form, path });
  // Links from elsewhere lead to the old address. The home page is never without one.
  const canRedirect = path !== page.path && page.path !== "/" && redirectPath(page.path);
  const valid = pathProblem === "" && !langProblem;
  const collectionId = canRepeat ? form.collection || null : null;
  const repeats = collectionId !== (page.collectionId ?? null);
  const save = () => {
    if (!valid) return;
    // Everything the dialog changed is one command, so one undo puts it all back.
    const steps: BatchStep[] = [];
    const update = changes
      ? [
          {
            name: "page.update",
            input: { id: page.id, ...changes, redirect: Boolean(canRedirect) && redirect },
          },
        ]
      : [];
    const repeat = repeats
      ? [{ name: "page.setCollection", input: { id: page.id, collectionId } }]
      : [];
    // A page stops repeating before its address is made an ordinary one, and starts after.
    steps.push(...(collectionId === null ? [...repeat, ...update] : [...update, ...repeat]));
    if (steps.length > 0 && dispatchAll(steps) === undefined) return;
    closeDialog();
  };
  const audiences = useAudiences(form.access);
  const shownTitle = form.title.trim() || t("pages.untitled");
  return (
    <Dialog
      open
      onClose={closeDialog}
      title={t("pageSettings.title", { title: page.title || page.path })}
      className="page-settings"
      data-testid="page-settings"
    >
      <form
        className="dialog-form page-settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="page-settings-body ui-scroll">
          <section>
            <h3 className="ui-micro">{t("pageSettings.general")}</h3>
            <label className="ui-micro" htmlFor="page-title">
              {t("pages.field.title")}
            </label>
            <Input
              id="page-title"
              autoFocus
              value={form.title}
              onChange={(value) => set("title", value)}
              data-testid="page-settings-title"
            />
            <label className="ui-micro" htmlFor="page-path">
              {t("pages.field.path")}
            </label>
            <Input
              id="page-path"
              mono
              value={form.path}
              invalid={pathProblem !== ""}
              onChange={(value) => set("path", value)}
              data-testid="page-settings-path"
            />
            {pathProblem && (
              <p className="form-error" role="alert" data-testid="page-settings-path-error">
                {pathProblem}
              </p>
            )}
            {canRedirect && pathProblem === "" && (
              <label className="shell-check">
                <input
                  type="checkbox"
                  className="shell-checkbox"
                  checked={redirect}
                  onChange={(event) => setRedirect(event.target.checked)}
                  data-testid="page-settings-redirect"
                />
                <span>{t("pageSettings.redirect", { path: page.path })}</span>
              </label>
            )}
            {canRepeat && (
              <>
                <span className="ui-micro">{t("pageSettings.collection")}</span>
                <Select
                  ariaLabel={t("pageSettings.collection")}
                  value={form.collection}
                  onChange={(value) => set("collection", value)}
                  options={[
                    { value: "", label: t("pageSettings.collection.none") },
                    ...collections,
                  ]}
                  data-testid="page-settings-collection"
                />
              </>
            )}
            <span className="ui-micro">{t("members.access")}</span>
            <Select
              ariaLabel={t("members.access")}
              value={form.access}
              onChange={(value) => set("access", value)}
              options={[{ value: "", label: t("members.access.all") }, ...audiences]}
              data-testid="page-settings-access"
            />
            {form.access !== "" && <p className="form-hint">{t("members.access.hint")}</p>}
            <label className="ui-micro" htmlFor="page-lang">
              {t("pageSettings.lang")}
            </label>
            <Input
              id="page-lang"
              mono
              value={form.lang}
              invalid={langProblem}
              placeholder="en"
              maxLength={35}
              onChange={(value) => set("lang", value)}
              data-testid="page-settings-lang"
            />
            <p className="form-hint">
              {langProblem ? t("pageSettings.lang.invalid") : t("pageSettings.lang.hint")}
            </p>
          </section>

          <section>
            <h3 className="ui-micro">{t("pageSettings.search")}</h3>
            <label className="ui-micro" htmlFor="page-description">
              {t("pageSettings.description")}
            </label>
            <textarea
              id="page-description"
              className="ui-input page-settings-text"
              rows={3}
              value={form.description}
              onChange={(event) => set("description", event.target.value)}
              data-testid="page-settings-description"
            />
            <p className="form-hint">
              {t("pageSettings.description.hint", { count: form.description.trim().length })}
            </p>
            <div className="search-preview" aria-hidden="true">
              <span className="search-preview-url">{form.canonical.trim() || path}</span>
              <span className="search-preview-title">{shownTitle}</span>
              <span className="search-preview-text">
                {form.description.trim() || t("pageSettings.description.empty")}
              </span>
            </div>
            <label className="ui-micro" htmlFor="page-canonical">
              {t("pageSettings.canonical")}
            </label>
            <Input
              id="page-canonical"
              mono
              value={form.canonical}
              placeholder="https://example.com/about"
              onChange={(value) => set("canonical", value)}
              data-testid="page-settings-canonical"
            />
            <p className="form-hint">{t("pageSettings.canonical.hint")}</p>
            <label className="shell-check">
              <input
                type="checkbox"
                className="shell-checkbox"
                checked={form.noindex}
                onChange={(event) => set("noindex", event.target.checked)}
                data-testid="page-settings-noindex"
              />
              <span>{t("pageSettings.noindex")}</span>
            </label>
            <p className="form-hint">{t("pageSettings.noindex.hint")}</p>
          </section>

          <section>
            <h3 className="ui-micro">{t("pageSettings.social")}</h3>
            <label className="ui-micro" htmlFor="page-image">
              {t("pageSettings.image")}
            </label>
            <div className="page-settings-image">
              <Input
                id="page-image"
                mono
                value={form.image}
                placeholder="https://example.com/card.png"
                onChange={(value) => set("image", value)}
                data-testid="page-settings-image"
              />
              {/^https?:\/\//.test(form.image.trim()) && (
                <img
                  src={form.image.trim()}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={(event) => {
                    event.currentTarget.style.visibility = "hidden";
                  }}
                  onLoad={(event) => {
                    event.currentTarget.style.visibility = "visible";
                  }}
                />
              )}
            </div>
            <p className="form-hint">{t("pageSettings.image.hint")}</p>
          </section>

          <section>
            <h3 className="ui-micro">{t("pageSettings.code")}</h3>
            <label className="ui-micro" htmlFor="page-head">
              {t("pageSettings.head")}
            </label>
            <textarea
              id="page-head"
              className="ui-input ui-input--mono page-settings-code"
              rows={4}
              spellCheck={false}
              value={form.head}
              placeholder={'<link rel="preconnect" href="https://…">'}
              onChange={(event) => set("head", event.target.value)}
              data-testid="page-settings-head"
            />
            <p className="form-hint">{t("pageSettings.head.hint")}</p>
            <label className="ui-micro" htmlFor="page-css">
              {t("pageSettings.css")}
            </label>
            <textarea
              id="page-css"
              className="ui-input ui-input--mono page-settings-code"
              rows={5}
              spellCheck={false}
              value={form.css}
              placeholder={".hero > p { text-wrap: balance }"}
              onChange={(event) => set("css", event.target.value)}
              data-testid="page-settings-css"
            />
            <p className="form-hint">{t("pageSettings.css.hint")}</p>
          </section>
        </div>
        <div className="ui-dialog__footer">
          <Button type="button" variant="ghost" size="sm" onClick={closeDialog}>
            {t("shell.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!valid || !(changes || repeats)}
            data-testid="page-settings-save"
          >
            {t("pageSettings.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function PageSettingsDialog({ pageId }: { pageId: string }) {
  const page = useDoc((doc) => doc.pages[pageId]);
  // Deleted by someone else while the dialog was open: there is nothing left to edit.
  if (!page) return null;
  return <PageSettingsForm key={page.id} page={page} />;
}

export function PageDeleteDialog({ pageId }: { pageId: string }) {
  const page = useDoc((doc) => doc.pages[pageId]);
  const elements = useDoc(
    (doc) =>
      Object.values(doc.nodes).filter((node) => node.pageId === pageId && node.kind === "element")
        .length - 1,
  );
  if (!page) return null;
  return (
    <Dialog
      open
      onClose={closeDialog}
      title={t("pages.delete.title", { title: page.title || page.path })}
      description={t("pages.delete.description", { path: page.path, count: Math.max(0, elements) })}
      data-testid="page-delete-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={closeDialog}>
            {t("shell.cancel")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            data-testid="page-delete-confirm"
            onClick={() => {
              closeDialog();
              dispatch("page.remove", { id: page.id });
            }}
          >
            {t("pages.delete.confirm")}
          </Button>
        </>
      }
    />
  );
}
