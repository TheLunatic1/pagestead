import { type MediaUse, mediaUses, siteMedia } from "@pagestead/doc";
import { Button, Dialog, Input } from "@pagestead/ui";
import { Copy, Search, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCan } from "../access/access.ts";
import { api, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { IMAGE_ACCEPT, type UploadedImage, uploadImage } from "../media.ts";
import { dispatch, notify, useDoc } from "../session.ts";
import { useSelector } from "../store.ts";
import { Confirm } from "../theme/shared.tsx";
import { closeImages, imageLibrary } from "./library.ts";
import "./media.css";

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function nameOf(use: MediaUse): string {
  if (use.kind === "page") return use.label;
  if (use.kind === "site") return t("media.use.site");
  return t(`media.use.${use.kind}`, { name: use.label });
}

/** One image: what it shows, its focal point, where it is used. */
function Details(props: { image: UploadedImage; uses: MediaUse[]; onRemoved(): void }) {
  const { image, uses } = props;
  const info = JSON.parse(
    useDoc((doc) => JSON.stringify(siteMedia(doc).get(image.name) ?? {})),
  ) as { alt?: string; focus?: [number, number] };
  const write = useCan("content.write");
  const remove = useCan("design.write");
  const [natural, setNatural] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [x, y] = info.focus ?? [50, 50];
  return (
    <aside className="media-details ui-scroll" data-testid="media-details">
      <button
        type="button"
        className="media-focus"
        disabled={!write}
        title={t("media.focus")}
        aria-label={t("media.focus")}
        onClick={(event) => {
          // Pressed with the keyboard there is no point to take.
          if (event.detail === 0) return;
          const box = event.currentTarget.getBoundingClientRect();
          const at = (value: number, from: number, length: number) =>
            Math.min(100, Math.max(0, Math.round(((value - from) / length) * 100)));
          dispatch("media.describe", {
            name: image.name,
            focus: [at(event.clientX, box.left, box.width), at(event.clientY, box.top, box.height)],
          });
        }}
        data-testid="media-focus"
      >
        <img
          src={image.url}
          alt={info.alt ?? ""}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
            setNatural(`${naturalWidth} × ${naturalHeight}`)
          }
        />
        <span className="media-focus-point" style={{ left: `${x}%`, top: `${y}%` }} />
      </button>
      <strong className="media-name">{image.name}</strong>
      <small>{[natural, size(image.bytes)].filter(Boolean).join(" · ")}</small>
      {write && (
        <>
          <p className="media-hint">{t("media.focus")}</p>
          {info.focus && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => dispatch("media.describe", { name: image.name, focus: null })}
              data-testid="media-focus-reset"
            >
              {t("media.focus.reset")}
            </Button>
          )}
          <span className="ui-micro">{t("media.alt")}</span>
          <Input
            aria-label={t("media.alt")}
            value={info.alt ?? ""}
            maxLength={1000}
            onCommit={(alt) => {
              if (alt.trim() !== (info.alt ?? ""))
                dispatch("media.describe", { name: image.name, alt: alt.trim() || null });
            }}
            data-testid="media-alt"
          />
          <p className="media-hint">{t("media.alt.hint")}</p>
        </>
      )}
      <span className="ui-micro">{t("media.used")}</span>
      {uses.length === 0 ? (
        <p className="media-hint">{t("media.unused")}</p>
      ) : (
        <ul className="media-uses" data-testid="media-uses">
          {uses.map((use) => (
            <li key={`${use.kind} ${use.id}`}>{nameOf(use)}</li>
          ))}
        </ul>
      )}
      <div className="media-actions">
        <Button
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(image.url).then(
              () => notify(t("media.copied"), "success"),
              (error: unknown) => notify(errorText(error), "error"),
            )
          }
        >
          <Copy size={12} /> {t("media.copy")}
        </Button>
        {remove && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirming(true)}
            data-testid="media-delete"
          >
            <Trash2 size={12} /> {t("media.delete")}
          </Button>
        )}
      </div>
      <Confirm
        open={confirming}
        title={t("media.delete.title", { name: image.name })}
        description={
          uses.length === 0
            ? t("media.delete.unused")
            : t("media.delete.used", { count: uses.length })
        }
        confirm={t("media.delete")}
        onClose={() => setConfirming(false)}
        onConfirm={() =>
          void api("DELETE", `media/files/${encodeURIComponent(image.name)}`).then(
            () => {
              if (info.alt !== undefined || info.focus)
                dispatch("media.describe", { name: image.name, alt: null, focus: null });
              props.onRemoved();
            },
            (error: unknown) => notify(errorText(error), "error"),
          )
        }
        data-testid="media-delete-dialog"
      />
    </aside>
  );
}

function Library() {
  const pick = useSelector(imageLibrary.subscribe, imageLibrary.get, (s) => s.pick);
  const write = useCan("content.write");
  const [images, setImages] = useState<UploadedImage[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const known = useDoc((doc) => JSON.stringify([...siteMedia(doc)]));
  const info = useMemo(() => new Map(JSON.parse(known) as [string, { alt?: string }][]), [known]);
  const used = useDoc((doc) => JSON.stringify([...mediaUses(doc)]));
  const uses = useMemo(() => new Map(JSON.parse(used) as [string, MediaUse[]][]), [used]);

  const load = useCallback(async () => {
    if (!hasEngine()) return;
    try {
      setImages((await api<{ files: UploadedImage[] }>("GET", "media")).files);
    } catch (error) {
      setImages([]);
      notify(errorText(error), "error");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const upload = async (files: readonly File[]) => {
    setBusy(true);
    let last: string | undefined;
    for (const file of files) {
      try {
        last = (await uploadImage(file.name, file)).name;
      } catch (error) {
        notify(t("canvas.upload.failed", { message: errorText(error) }), "error");
      }
    }
    await load();
    if (last !== undefined) {
      setQuery("");
      setChosen(last);
    }
    setBusy(false);
  };
  const use = (image: UploadedImage) => {
    if (!pick) return;
    closeImages();
    pick({ url: image.url, alt: info.get(image.name)?.alt });
  };

  const wanted = query.trim().toLowerCase();
  const shown = (images ?? []).filter(({ name }) =>
    `${name} ${info.get(name)?.alt ?? ""}`.toLowerCase().includes(wanted),
  );
  const selected = images?.find(({ name }) => name === chosen);
  return (
    <Dialog
      open
      onClose={closeImages}
      className="media-dialog"
      title={t(pick ? "media.pick" : "media.title")}
      description={t("media.text")}
      data-testid="media-dialog"
      footer={
        pick && (
          <Button
            variant="primary"
            disabled={!selected}
            onClick={() => selected && use(selected)}
            data-testid="media-use"
          >
            {t("media.use")}
          </Button>
        )
      }
    >
      {!hasEngine() ? (
        <p className="media-hint">{t("media.noEngine")}</p>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: dropping files is a second way to upload, beside the button
        <div
          className="media-body"
          onDragOver={(event) => {
            if (write && event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDrop={(event) => {
            const files = [...event.dataTransfer.files];
            if (!write || files.length === 0) return;
            event.preventDefault();
            void upload(files);
          }}
        >
          <div className="media-main">
            <div className="media-tools">
              <Input
                value={query}
                onChange={setQuery}
                aria-label={t("media.search")}
                placeholder={t("media.search")}
                prefix={<Search size={13} />}
                data-testid="media-search"
              />
              {write && (
                <Button
                  disabled={busy}
                  onClick={() => picker.current?.click()}
                  data-testid="media-upload"
                >
                  <Upload size={13} /> {t(busy ? "media.uploading" : "media.upload")}
                </Button>
              )}
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                accept={IMAGE_ACCEPT}
                data-testid="media-file"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  if (files.length > 0) void upload(files);
                }}
              />
            </div>
            <ul className="media-grid ui-scroll" data-testid="media-grid">
              {shown.map((image) => (
                <li key={image.name}>
                  <button
                    type="button"
                    className="media-tile"
                    aria-pressed={image.name === chosen}
                    title={image.name}
                    onClick={() => setChosen(image.name)}
                    onDoubleClick={() => use(image)}
                    data-testid={`media-${image.name}`}
                  >
                    <img src={image.url} alt={info.get(image.name)?.alt ?? ""} loading="lazy" />
                    <span>{image.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            {images && shown.length === 0 && (
              <p className="media-none">{t(wanted === "" ? "media.empty" : "media.noMatch")}</p>
            )}
          </div>
          {selected ? (
            <Details
              key={selected.name}
              image={selected}
              uses={uses.get(selected.name) ?? []}
              onRemoved={() => {
                setChosen(null);
                void load();
              }}
            />
          ) : (
            <p className="media-details media-hint">{t("media.select")}</p>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function ImagesDialog() {
  const open = useSelector(imageLibrary.subscribe, imageLibrary.get, (s) => s.open);
  return open ? <Library /> : null;
}
