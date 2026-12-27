import { createRegistry } from "@pagestead/commands";
import { compileCss } from "@pagestead/css";
import { buildTemplate, TEMPLATES, type Template } from "@pagestead/library";
import { PageRenderer } from "@pagestead/renderer";
import { type Document, emptyDocument } from "@pagestead/schema";
import { Button, Dialog, Input } from "@pagestead/ui";
import { FilePlus2, FolderInput } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { addState, themeVariables, useAddState } from "./add-state.ts";
import { api, errorText, hasEngine } from "./engine.ts";
import { t } from "./i18n.ts";
import { FilePicker } from "./imports/FilePicker.tsx";
import { sendFile } from "./imports/state.ts";
import { notify } from "./session.ts";
import { pictureBase, replaceDemoDocument } from "./transport.ts";

/**
 * "New site": start from a blank page or from one of the built-in templates. With an
 * Engine the site is a new folder beside the open one, and the Studio moves to it; in
 * the in-page demo, which holds one site, it takes the place of that site.
 */

const BLANK = "blank";
const FROM = "from";
const PREVIEW_WIDTH = 1200;

/** `source` is where the site comes from, when that is already chosen (the marketplace). */
let chosenSource = "";
export function openNewSite(source?: unknown): void {
  chosenSource = typeof source === "string" ? source : "";
  addState.set({ dialog: "new-site" });
}

/** The one page a blank site starts with, made the way every page is. */
function blankDocument(name: string): Document {
  const registry = createRegistry();
  const actor = { kind: "system", id: "new-site" } as const;
  let doc = registry.execute(
    "site.update",
    { name },
    { doc: emptyDocument(), actor, permissions: "*" },
  ).doc;
  doc = registry.execute(
    "page.create",
    { path: "/", title: name },
    { doc, actor, permissions: "*" },
  ).doc;
  return doc;
}

interface Preview {
  doc: Document;
  pageId: string;
  css: string;
  theme: Record<string, string>;
}

const previews = new Map<string, Preview>();

function previewOf(template: Template): Preview {
  let preview = previews.get(template.id);
  if (!preview) {
    // Ids of its own: every preview is drawn in the Studio's one document.
    const built = buildTemplate(template, {
      idPrefix: `${template.id}-`,
      pictureBase: pictureBase(),
    });
    preview = {
      doc: built.doc,
      pageId: built.pages[0]!.pageId,
      css: compileCss(built.doc, { mode: "canvas", pageId: built.pages[0]!.pageId }),
      theme: themeVariables(built.doc),
    };
    previews.set(template.id, preview);
  }
  return preview;
}

/** The top of a template's home page, drawn live in the template's own theme. */
function TemplatePreview({ template }: { template: Template }) {
  const frame = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.2);
  const preview = useMemo(() => previewOf(template), [template]);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setScale(element.clientWidth / PREVIEW_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="thumb template-thumb" ref={frame} style={preview.theme} aria-hidden="true">
      <div
        className="thumb-page"
        inert
        style={{ width: PREVIEW_WIDTH, transform: `scale(${scale})` }}
      >
        <style>{preview.css}</style>
        <PageRenderer doc={preview.doc} pageId={preview.pageId} mode="canvas" mount="inline" />
      </div>
    </div>
  );
}

function NewSiteForm() {
  const [name, setName] = useState("");
  const [choice, setChoice] = useState(chosenSource ? FROM : BLANK);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState(chosenSource);
  const close = () => addState.set({ dialog: null });
  const valid = /[A-Za-z0-9]/.test(name) && (choice !== FROM || file !== null || url.trim() !== "");

  const create = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      if (hasEngine()) {
        const made = await api<{ site: { id: string } }>("POST", "sites", {
          name: name.trim(),
          ...(choice === FROM
            ? { from: file ? { key: await sendFile(file) } : { url: url.trim() } }
            : { template: choice }),
        });
        // The Studio edits one site per window: open the new one in this window.
        window.location.assign(
          `${window.location.pathname}?site=${encodeURIComponent(made.site.id)}`,
        );
        return;
      }
      const template = TEMPLATES.find((entry) => entry.id === choice);
      replaceDemoDocument(
        template
          ? buildTemplate(template, { name: name.trim(), pictureBase: pictureBase() }).doc
          : blankDocument(name.trim()),
      );
      window.location.reload();
    } catch (error) {
      setBusy(false);
      notify(t("newSite.error", { message: errorText(error) }), "error");
    }
  };

  const cards: {
    id: string;
    name: string;
    description: string;
    pages?: number;
    template?: Template;
  }[] = [
    { id: BLANK, name: t("newSite.blank"), description: t("newSite.blank.description"), pages: 1 },
    ...(hasEngine()
      ? [{ id: FROM, name: t("newSite.from"), description: t("newSite.from.description") }]
      : []),
    ...TEMPLATES.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      pages: template.pages.length,
      template,
    })),
  ];

  return (
    <Dialog
      open
      onClose={close}
      title={t("newSite.title")}
      description={t("newSite.description")}
      className="new-site-dialog"
      data-testid="new-site-dialog"
    >
      <div className="dialog-form">
        {/* Only the name is in the form: the previews below hold forms of their own, and a
            form inside a form is not valid HTML. The button names this one by its id. */}
        <form
          id="new-site-form"
          className="dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label className="ui-micro" htmlFor="new-site-name">
            {t("newSite.name")}
          </label>
          <Input
            id="new-site-name"
            autoFocus
            value={name}
            onChange={setName}
            maxLength={60}
            placeholder={t("newSite.name.placeholder")}
            data-testid="new-site-name"
          />
        </form>
        <div className="template-grid" role="radiogroup" aria-label={t("newSite.title")}>
          {cards.map((card) => (
            // biome-ignore lint/a11y/useSemanticElements: a card with a live preview inside cannot be a native radio input.
            <button
              key={card.id}
              type="button"
              role="radio"
              aria-checked={choice === card.id}
              className="template-card"
              data-active={choice === card.id || undefined}
              data-testid={`template-${card.id}`}
              onClick={() => setChoice(card.id)}
            >
              {card.template ? (
                <TemplatePreview template={card.template} />
              ) : (
                <span className="thumb template-thumb template-blank" aria-hidden="true">
                  {card.id === FROM ? <FolderInput size={22} /> : <FilePlus2 size={22} />}
                </span>
              )}
              <strong>{card.name}</strong>
              <span>{card.description}</span>
              {card.pages !== undefined && (
                <small>
                  {card.pages === 1 ? t("newSite.page") : t("newSite.pages", { count: card.pages })}
                </small>
              )}
            </button>
          ))}
        </div>
        {choice === FROM && (
          <>
            <div className="new-site-from">
              <FilePicker
                label={file?.name ?? t("newSite.from.file")}
                accept=".zip,application/zip"
                onPick={(picked) => {
                  setFile(picked);
                  setUrl("");
                }}
                testId="new-site-file"
              />
              <Input
                value={url}
                onChange={(value) => {
                  setUrl(value);
                  setFile(null);
                }}
                placeholder={t("newSite.from.url")}
                aria-label={t("newSite.from.url")}
                data-testid="new-site-url"
              />
            </div>
            <p className="dialog-note">{t("newSite.from.trust")}</p>
          </>
        )}
        <p className="dialog-note" data-testid="new-site-note">
          {t(hasEngine() ? "newSite.folder" : "newSite.demo")}
        </p>
        <div className="ui-dialog__footer">
          <Button type="button" variant="ghost" size="sm" onClick={close}>
            {t("newSite.cancel")}
          </Button>
          <Button
            type="submit"
            form="new-site-form"
            variant="primary"
            size="sm"
            disabled={!valid || busy}
            data-testid="new-site-create"
          >
            {t(busy ? "newSite.creating" : "newSite.create")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function NewSite() {
  const open = useAddState((s) => s.dialog === "new-site");
  return open ? <NewSiteForm /> : null;
}
