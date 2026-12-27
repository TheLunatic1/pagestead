import { shownEntry } from "@pagestead/doc";
import { IconButton, Segmented } from "@pagestead/ui";
import {
  ExternalLink,
  Monitor,
  MoveHorizontal,
  RefreshCw,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { engineSite } from "../engine.ts";
import { t } from "../i18n.ts";
import { getDoc, useDoc, useUi } from "../session.ts";
import { closeDialog } from "./shell.ts";

const DEVICES = [
  { id: "fill", width: 0, icon: <MoveHorizontal size={13} /> },
  { id: "desktop", width: 1440, icon: <Monitor size={13} /> },
  { id: "tablet", width: 768, icon: <Tablet size={13} /> },
  { id: "phone", width: 390, icon: <Smartphone size={13} /> },
] as const;
type DeviceId = (typeof DEVICES)[number]["id"];

const isDynamic = (path: string) => /[[\]*]/.test(path);

/**
 * The page as it is published, over the Studio. With an Engine the frame shows the site
 * runtime's own answer for the page's address, so links, components and headers are the
 * real ones. In the demo, and for a page whose path has parameters (which no address
 * names), the same renderer draws it here in publish mode.
 *
 * The frame is sandboxed either way: a published page can carry the person's own scripts,
 * and they must not run with the Studio's session.
 */
export function Preview() {
  // While a component is edited, the page it was opened from.
  const pageId = useUi((s) => s.returnPageId ?? s.pageId);
  const entryId = useUi((s) => s.previewEntry);
  const page = useDoc((doc) => doc.pages[pageId]);
  const [device, setDevice] = useState<DeviceId>("fill");
  const [reload, setReload] = useState(0);
  const [html, setHtml] = useState<string | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const area = useRef<HTMLDivElement | null>(null);
  const site = engineSite();
  const served = site !== null && page !== undefined && !isDynamic(page.path);
  const url =
    served && page ? `${encodeURI(page.path)}?site=${encodeURIComponent(site ?? "")}` : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` asks for a fresh render
  useEffect(() => {
    if (served || !page) return;
    let live = true;
    void import("@pagestead/renderer").then(({ renderPageToHtml }) => {
      if (!live) return;
      const rendered = renderPageToHtml(getDoc(), page.id, {
        mode: "publish",
        entryId: shownEntry(getDoc(), page.id, entryId ?? undefined)?.id,
      });
      // Links would load the Studio's own address inside the frame; this keeps them
      // inert (the sandbox opens no windows).
      setHtml(rendered.replace("<head>", '<head><base target="_blank">'));
    });
    return () => {
      live = false;
    };
  }, [served, page?.id, entryId, reload]);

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
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!page) return null;
  const preset = DEVICES.find((entry) => entry.id === device)?.width ?? 0;
  const width = preset === 0 ? room.width : preset;
  // A device wider than the window is shown whole, scaled down; its viewport stays true.
  const scale = width > 0 && room.width > 0 ? Math.min(1, room.width / width) : 1;
  const height = room.height / scale;

  return (
    <div
      className="preview"
      role="dialog"
      aria-modal="true"
      aria-label={t("preview.title")}
      data-testid="preview"
    >
      <header className="preview-bar">
        <span className="preview-name">
          <b>{page.title || t("pages.untitled")}</b> <code>{page.path}</code>
        </span>
        <span className="preview-mode ui-micro" data-testid="preview-mode">
          {served ? t("preview.mode.engine") : t("preview.mode.local")}
        </span>
        <span className="topbar-spacer" />
        <Segmented
          ariaLabel={t("preview.device")}
          size="sm"
          value={device}
          onChange={(next) => setDevice(next as DeviceId)}
          options={DEVICES.map((entry) => ({
            value: entry.id,
            label:
              entry.width === 0
                ? t("preview.device.fill")
                : `${t(`preview.device.${entry.id}`)} · ${entry.width}px`,
            icon: entry.icon,
          }))}
        />
        <span className="preview-size" data-testid="preview-size">
          {Math.round(width)}px{scale < 1 ? ` · ${Math.round(scale * 100)}%` : ""}
        </span>
        <span className="topbar-spacer" />
        <IconButton
          label={t("preview.reload")}
          size="sm"
          onClick={() => setReload((n) => n + 1)}
          data-testid="preview-reload"
        >
          <RefreshCw size={13} />
        </IconButton>
        {url && (
          <a
            className="ui-btn ui-btn--ghost ui-btn--sm preview-open"
            href={url}
            target="_blank"
            rel="noreferrer"
            data-testid="preview-open-tab"
          >
            <ExternalLink size={13} /> {t("preview.newTab")}
          </a>
        )}
        <IconButton
          label={t("preview.close")}
          shortcut="Esc"
          size="sm"
          onClick={closeDialog}
          data-testid="preview-close"
        >
          <X size={14} />
        </IconButton>
      </header>
      <div className="preview-area" ref={area}>
        {room.width > 0 && (
          <div
            className="preview-frame"
            data-device={device}
            style={{ width: width * scale, height: height * scale }}
          >
            {url ? (
              <iframe
                key={`${url}#${reload}`}
                title={t("preview.title")}
                src={url}
                sandbox="allow-scripts allow-forms"
                data-testid="preview-frame"
                style={{ width, height, transform: `scale(${scale})` }}
              />
            ) : html !== null ? (
              <iframe
                title={t("preview.title")}
                srcDoc={html}
                sandbox=""
                data-testid="preview-frame"
                style={{ width, height, transform: `scale(${scale})` }}
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
