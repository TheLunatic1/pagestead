import { Button, Dialog, IconButton, Input, Menu, Segmented } from "@pagestead/ui";
import {
  Ellipsis,
  GitBranch,
  Link2,
  Monitor,
  Pencil,
  Plus,
  Smartphone,
  Tablet,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCan } from "../access/access.ts";
import { api, engineSite } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import {
  attempt,
  closeDrafts,
  type Draft,
  type DraftChanges,
  refreshDrafts,
  showDraft,
  useDrafts,
  workOn,
} from "./state.ts";

const WIDTHS = [
  { id: "1280", label: "preview.device.desktop", icon: <Monitor size={13} /> },
  { id: "768", label: "preview.device.tablet", icon: <Tablet size={13} /> },
  { id: "390", label: "preview.device.phone", icon: <Smartphone size={13} /> },
] as const;
type View = "both" | "before" | "after";

const day = (time: string) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The site as it is and the draft, at the same width and the same place on the page. */
function Compare({
  draft,
  page,
  width,
  view,
}: {
  draft: Draft;
  page: DraftChanges["pages"][number];
  width: number;
  view: View;
}) {
  const area = useRef<HTMLDivElement | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setRoom({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const onMessage = ({ data, source }: MessageEvent) => {
      const at = (data as { cmsScroll?: unknown } | null)?.cmsScroll;
      if (typeof at !== "number") return;
      const frames = [...(area.current?.querySelectorAll("iframe") ?? [])];
      if (!frames.some((frame) => frame.contentWindow === source)) return;
      for (const { contentWindow } of frames)
        if (contentWindow !== source) contentWindow?.postMessage({ cmsScroll: at }, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const sides = (["before", "after"] as const).filter((side) => view === "both" || view === side);
  const gap = 12;
  const share = (room.width - gap * (sides.length + 1)) / sides.length;
  const scale = Math.min(1, share / width);
  const height = room.height - 28 - gap;
  return (
    <div className="drafts-compare" ref={area}>
      {room.width > 0 &&
        sides.map((side) => {
          const missing = page.state === (side === "before" ? "added" : "removed");
          return (
            <figure key={side} style={{ width: width * scale }}>
              <figcaption className="ui-micro">{t(`drafts.${side}`)}</figcaption>
              <div style={{ height }} className="drafts-frame">
                {missing ? (
                  <p>{t(side === "before" ? "drafts.noBefore" : "drafts.noAfter")}</p>
                ) : (
                  <iframe
                    key={`${draft.id}${page.path}`}
                    title={t(`drafts.${side}`)}
                    src={`${draft.preview}${side === "before" ? "/~site" : ""}${encodeURI(page.path)}?frame`}
                    sandbox="allow-scripts"
                    data-testid={`draft-${side}`}
                    style={{ width, height: height / scale, transform: `scale(${scale})` }}
                  />
                )}
              </div>
            </figure>
          );
        })}
    </div>
  );
}

function NewDraft({ onMade }: { onMade(draft: Draft): void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="drafts-new"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const made = await attempt(() => api<{ draft: Draft }>("POST", "drafts", { name }));
        setBusy(false);
        if (!made) return;
        setName("");
        await refreshDrafts();
        onMade(made.draft);
      }}
    >
      <Input
        value={name}
        maxLength={80}
        onChange={setName}
        placeholder={t("drafts.new.name")}
        aria-label={t("drafts.new.name")}
        data-testid="draft-name"
      />
      <Button
        type="submit"
        size="sm"
        disabled={busy || name.trim() === ""}
        data-testid="draft-create"
      >
        <Plus size={13} /> {t(busy ? "drafts.new.creating" : "drafts.new.create")}
      </Button>
    </form>
  );
}

function Review({ draft, onMerged }: { draft: Draft; onMerged(): void }) {
  const [changes, setChanges] = useState<DraftChanges | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [width, setWidth] = useState("1280");
  const [view, setView] = useState<View>("both");
  const [asking, setAsking] = useState<"conflict" | "delete" | null>(null);
  const [conflicts, setConflicts] = useState<readonly string[]>([]);
  const [request, setRequest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const publish = useCan("publish");
  const write = useCan("content.write");
  const inside = engineSite() === draft.id;

  useEffect(() => {
    let live = true;
    void attempt(() => api<{ changes: DraftChanges }>("GET", `drafts/${draft.id}`)).then((got) => {
      if (live && got) setChanges(got.changes);
    });
    return () => {
      live = false;
    };
  }, [draft.id]);

  const merge = async (keep?: "draft" | "site") => {
    setAsking(null);
    setBusy(true);
    const done = await attempt(() =>
      api<{ merged: boolean; conflicts?: string[] }>("POST", `drafts/${draft.id}/merge`, { keep }),
    );
    setBusy(false);
    if (done?.merged) onMerged();
    else if (done) {
      setConflicts(done.conflicts ?? []);
      setAsking("conflict");
    }
  };
  const remove = async () => {
    setAsking(null);
    if (!(await attempt(() => api("DELETE", `drafts/${draft.id}`)))) return;
    if (inside) workOn(null);
    showDraft(null);
    await refreshDrafts();
  };
  const share = async () => {
    const done = await attempt(() =>
      api<{ branch: string; url: string | null }>("POST", `drafts/${draft.id}/share`),
    );
    if (!done) return;
    notify(t("drafts.shared.done", { branch: done.branch }), "success");
    setRequest(done.url);
  };
  const copy = () =>
    navigator.clipboard.writeText(`${window.location.origin}${draft.preview}/`).then(
      () => notify(t("drafts.copied"), "success"),
      (error: unknown) => notify(String(error), "error"),
    );

  const page = changes?.pages.find((each) => each.path === path) ?? changes?.pages[0];
  const nothing =
    changes && changes.pages.length + changes.shared.length + changes.files.length === 0;
  return (
    <section className="drafts-review">
      <header className="drafts-head">
        <div className="drafts-about">
          <h2>{draft.name}</h2>
          <span className="ui-micro">
            {t("drafts.by", { name: draft.by, date: day(draft.createdAt) })}
          </span>
        </div>
        {request && (
          <a className="drafts-request" href={request} target="_blank" rel="noreferrer">
            {t("drafts.shared.open")}
          </a>
        )}
        <Menu
          align="end"
          trigger={
            <IconButton label={t("drafts.open")} data-testid="draft-menu">
              <Ellipsis size={15} />
            </IconButton>
          }
          items={[
            {
              id: "copy",
              label: t("drafts.copy"),
              icon: <Link2 size={13} />,
              onSelect: () => void copy(),
            },
            {
              id: "share",
              label: t("drafts.share"),
              icon: <GitBranch size={13} />,
              disabled: !publish,
              onSelect: () => void share(),
            },
            { type: "separator" },
            {
              id: "delete",
              label: t("drafts.delete"),
              icon: <Trash2 size={13} />,
              disabled: !publish,
              onSelect: () => setAsking("delete"),
            },
          ]}
        />
        {write && !inside && (
          <Button size="sm" onClick={() => workOn(draft.id)} data-testid="draft-edit">
            <Pencil size={13} /> {t("drafts.edit")}
          </Button>
        )}
        {publish && (
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !changes || nothing === true}
            onClick={() => void merge()}
            data-testid="draft-merge"
          >
            {t(busy ? "drafts.merging" : "drafts.merge")}
          </Button>
        )}
      </header>
      {draft.review?.note && <p className="drafts-note">{draft.review.note}</p>}
      {!changes && <p className="drafts-wait">{t("drafts.reading")}</p>}
      {nothing && <p className="drafts-wait">{t("drafts.same")}</p>}
      {changes && !nothing && (
        <div className="drafts-body">
          <aside className="drafts-changes ui-scroll">
            {changes.pages.length > 0 && <h3 className="ui-micro">{t("drafts.pages")}</h3>}
            {changes.pages.map((each) => (
              <button
                key={each.path}
                type="button"
                className="drafts-page"
                aria-pressed={each === page}
                onClick={() => setPath(each.path)}
                data-testid="draft-page"
              >
                <span>{each.title}</span>
                <code>{each.path}</code>
                <span className="drafts-state" data-state={each.state}>
                  {t(`drafts.state.${each.state}`)}
                </span>
              </button>
            ))}
            {changes.uncompared > 0 && (
              <p className="ui-micro">{t("drafts.pages.more", { count: changes.uncompared })}</p>
            )}
            {(["shared", "files"] as const).map(
              (kind) =>
                changes[kind].length > 0 && (
                  <div key={kind}>
                    <h3 className="ui-micro">{t(`drafts.${kind}`)}</h3>
                    <ul>
                      {changes[kind].map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ),
            )}
          </aside>
          {page && (
            <div className="drafts-look">
              <div className="drafts-bar">
                <Segmented
                  size="sm"
                  ariaLabel={t("drafts.view")}
                  value={view}
                  onChange={(next) => setView(next as View)}
                  options={(["both", "before", "after"] as const).map((value) => ({
                    value,
                    label: t(`drafts.view.${value}`),
                  }))}
                />
                <Segmented
                  size="sm"
                  ariaLabel={t("preview.device")}
                  value={width}
                  onChange={setWidth}
                  options={WIDTHS.map(({ id, label, icon }) => ({
                    value: id,
                    label: `${t(label)} · ${id}px`,
                    icon,
                  }))}
                />
              </div>
              <Compare draft={draft} page={page} width={Number(width)} view={view} />
            </div>
          )}
        </div>
      )}
      {asking === "conflict" && (
        <Dialog
          open
          onClose={() => setAsking(null)}
          title={t("drafts.conflict.title")}
          description={t("drafts.conflict.text")}
          data-testid="draft-conflict"
          footer={
            <>
              <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>
                {t("drafts.cancel")}
              </Button>
              <Button size="sm" onClick={() => void merge("site")} data-testid="draft-keep-site">
                {t("drafts.conflict.site")}
              </Button>
              <Button size="sm" onClick={() => void merge("draft")} data-testid="draft-keep-draft">
                {t("drafts.conflict.draft")}
              </Button>
            </>
          }
        >
          <ul className="drafts-conflicts">
            {conflicts.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Dialog>
      )}
      {asking === "delete" && (
        <Dialog
          open
          onClose={() => setAsking(null)}
          title={t("drafts.delete.title")}
          description={t("drafts.delete.text", { name: draft.name })}
          footer={
            <>
              <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>
                {t("drafts.cancel")}
              </Button>
              <Button size="sm" onClick={() => void remove()} data-testid="draft-delete">
                {t("drafts.delete")}
              </Button>
            </>
          }
        />
      )}
    </section>
  );
}

/** Drafts over the Studio: what there is, how it differs from the site, and what becomes of it. */
export function DraftsScreen() {
  const { open, drafts, shown } = useDrafts((s) => ({
    open: s.open,
    drafts: s.drafts,
    shown: s.shown,
  }));
  const write = useCan("content.write");
  const publish = useCan("publish");
  const [merged, setMerged] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // A dialog over this one closes first, and says so by handling the key.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(".ui-dialog, .ui-menu")) return;
      closeDrafts();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  const draft = drafts.find((each) => each.id === shown) ?? drafts[0];
  const close = () => {
    setMerged(null);
    closeDrafts();
  };
  const onMerged = async (done: Draft) => {
    // A Studio that was working in it has nothing left to work on.
    if (engineSite() === done.id) return workOn(null);
    setMerged(done.name);
    showDraft(null);
    await refreshDrafts();
  };
  return (
    <div
      className="drafts"
      role="dialog"
      aria-modal="true"
      aria-label={t("drafts.title")}
      data-testid="drafts"
    >
      <nav className="drafts-side">
        <div className="drafts-side-head">
          <h2>{t("drafts.title")}</h2>
          <IconButton label={t("drafts.close")} onClick={close} data-testid="drafts-close">
            <X size={15} />
          </IconButton>
        </div>
        {write && <NewDraft onMade={(made) => showDraft(made.id)} />}
        <div className="drafts-list ui-scroll">
          {drafts.map((each) => (
            <button
              key={each.id}
              type="button"
              aria-pressed={each === draft}
              onClick={() => showDraft(each.id)}
              data-testid="draft"
            >
              <b>{each.name}</b>
              <span>{t("drafts.by", { name: each.by, date: day(each.createdAt) })}</span>
              {each.review && <span className="drafts-ready">{t("drafts.ready")}</span>}
            </button>
          ))}
        </div>
      </nav>
      <div className="drafts-main">
        {merged && (
          <p className="drafts-merged" role="status" data-testid="draft-merged">
            {t("drafts.merged", { name: merged })}
            {publish && (
              <Button
                size="sm"
                onClick={async () => {
                  if (!(await attempt(() => api("POST", "drafts/undo")))) return;
                  setMerged(null);
                  notify(t("drafts.undone"), "success");
                }}
                data-testid="draft-undo"
              >
                {t("drafts.undo")}
              </Button>
            )}
          </p>
        )}
        {draft ? (
          <Review key={draft.id} draft={draft} onMerged={() => void onMerged(draft)} />
        ) : (
          !merged && (
            <div className="drafts-empty">
              <h2>{t("drafts.empty.title")}</h2>
              <p>{t("drafts.empty.text")}</p>
            </div>
          )
        )}
      </div>
    </div>
  );
}
