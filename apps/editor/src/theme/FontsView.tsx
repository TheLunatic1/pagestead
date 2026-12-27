import { tokenOrder } from "@pagestead/commands";
import { compileFonts, type FontFamily, siteFonts } from "@pagestead/css";
import { Button, IconButton, Input } from "@pagestead/ui";
import { Check, Download, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatch, dispatchAll, getDoc, notify, useDoc } from "../session.ts";
import { fontStack } from "./font-options.ts";
import { type CatalogEntry, installFont, listFonts, uploadFont } from "./state.ts";

function weightsOf(font: FontFamily): string {
  const weights = [...new Set(font.faces.map((face) => face.weight.replace(" ", "–")))];
  return weights.join(", ");
}

function axesOf(font: FontFamily): string {
  const axes = new Map<string, string>();
  for (const face of font.faces)
    for (const axis of face.axes ?? []) axes.set(axis.tag, `${axis.tag} ${axis.min}–${axis.max}`);
  return [...axes.values()].join(", ");
}

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

/**
 * Point a font-family token at a family, creating the token on a site that has none.
 * On a site where nothing reads that token yet (a blank one), the page would not change
 * at all, so the base style of the text (or of the headings) is made to read it, in the
 * same step.
 */
function assignFont(font: FontFamily, role: "body" | "heading"): void {
  const name = `font-${role}`;
  const doc = getDoc();
  const token = tokenOrder(doc).find((entry) => entry.name === name);
  const value = fontStack(font);
  const reference = `var(--${name}`;
  const inUse = Object.values(doc.styles).some((decl) => decl.value.includes(reference));
  const done = dispatchAll([
    token
      ? { name: "token.update", input: { id: token.id, value } }
      : { name: "token.create", input: { name, kind: "font", value } },
    ...(inUse
      ? []
      : (role === "body" ? ["body"] : HEADINGS).map((tag) => ({
          name: "baseStyle.set",
          input: { tag, declarations: { "font-family": `var(--${name})` } },
        }))),
  ]);
  if (done !== undefined)
    notify(
      t("theme.fonts.used", { family: font.family, role: t(`theme.fonts.role.${role}`) }),
      "success",
    );
}

function Installed({ font }: { font: FontFamily }) {
  const axes = axesOf(font);
  return (
    <li className="font-item" data-testid={`font-${font.family}`}>
      <div className="font-item-head">
        <span className="font-item-name" style={{ fontFamily: fontStack(font) }}>
          {font.family}
        </span>
        <IconButton
          size="sm"
          label={t("theme.fonts.remove", { family: font.family })}
          onClick={() => dispatch("font.remove", { family: font.family })}
        >
          <Trash2 size={12} />
        </IconButton>
      </div>
      <span className="font-item-sample" style={{ fontFamily: fontStack(font) }}>
        {t("theme.specimen")}
      </span>
      <span className="ui-micro">
        {t("theme.fonts.files", { count: font.faces.length, weights: weightsOf(font) })}
        {font.license ? ` · ${font.license}` : ""}
      </span>
      {axes !== "" && <span className="ui-micro">{t("theme.fonts.axes", { axes })}</span>}
      <div className="font-item-actions">
        <Button size="sm" onClick={() => assignFont(font, "body")} data-testid="font-use-body">
          {t("theme.fonts.use.body")}
        </Button>
        <Button
          size="sm"
          onClick={() => assignFont(font, "heading")}
          data-testid="font-use-heading"
        >
          {t("theme.fonts.use.heading")}
        </Button>
      </div>
    </li>
  );
}

export function FontsView() {
  const fonts = useDoc(siteFonts);
  // The Studio's own document has to know the site's fonts to draw their specimens.
  const faces = useDoc((doc) => compileFonts(doc, true));
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const engine = hasEngine();

  useEffect(() => {
    if (!engine) return;
    let live = true;
    listFonts()
      .then((list) => live && setCatalog(list.catalog))
      .catch(
        (error: unknown) =>
          live && notify(t("theme.fonts.error", { message: errorText(error) }), "error"),
      );
    return () => {
      live = false;
    };
  }, [engine]);

  const add = async (key: string, work: () => ReturnType<typeof installFont>) => {
    setBusy(key);
    try {
      const font = await work();
      if (dispatch("font.add", { font }) !== undefined)
        notify(t("theme.fonts.added", { family: font.family }), "success");
    } catch (error) {
      notify(t("theme.fonts.error", { message: errorText(error) }), "error");
    } finally {
      setBusy(null);
    }
  };

  const have = useMemo(() => new Set(fonts.map((font) => font.catalogId ?? "")), [fonts]);
  const matches = (catalog ?? []).filter((entry) =>
    `${entry.family} ${entry.category}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="theme-fonts">
      <style>{faces}</style>
      <h3 className="ui-panel-title">{t("theme.fonts.installed")}</h3>
      {fonts.length === 0 ? (
        <p className="theme-hint">{t("theme.fonts.none")}</p>
      ) : (
        <ul className="font-list">
          {fonts.map((font) => (
            <Installed key={font.family} font={font} />
          ))}
        </ul>
      )}

      <h3 className="ui-panel-title">{t("theme.fonts.catalog")}</h3>
      {!engine ? (
        <p className="theme-hint" data-testid="fonts-no-engine">
          {t("theme.fonts.noEngine")}
        </p>
      ) : (
        <>
          <p className="theme-hint">{t("theme.fonts.catalog.hint")}</p>
          <div className="font-upload">
            <input
              ref={fileInput}
              type="file"
              hidden
              accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
              data-testid="font-file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void add("upload", () => uploadFont(file));
              }}
            />
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => fileInput.current?.click()}
              data-testid="font-upload"
            >
              <Upload size={12} />{" "}
              {busy === "upload" ? t("theme.fonts.installing") : t("theme.fonts.upload")}
            </Button>
            <span className="font-upload-hint">{t("theme.fonts.upload.hint")}</span>
          </div>
          <Input
            value={query}
            onChange={setQuery}
            placeholder={t("theme.fonts.search", { count: catalog?.length ?? 0 })}
            aria-label={t("theme.fonts.search", { count: catalog?.length ?? 0 })}
            data-testid="font-search"
          />
          <ul className="font-catalog">
            {matches.map((entry) => (
              <li key={entry.id}>
                <span className="font-catalog-name">{entry.family}</span>
                <span className="ui-micro">
                  {entry.category}
                  {entry.variable ? ` · ${t("theme.fonts.variable")}` : ""} · {entry.license}
                </span>
                {have.has(entry.id) ? (
                  <span className="font-has ui-micro">
                    <Check size={11} /> {t("theme.fonts.has")}
                  </span>
                ) : (
                  <IconButton
                    size="sm"
                    label={
                      busy === entry.id
                        ? t("theme.fonts.installing")
                        : t("theme.fonts.install", { family: entry.family })
                    }
                    disabled={busy !== null}
                    onClick={() => void add(entry.id, () => installFont(entry.id))}
                    data-testid={`font-install-${entry.id}`}
                  >
                    <Download size={12} />
                  </IconButton>
                )}
              </li>
            ))}
            {catalog !== null && matches.length === 0 && (
              <li className="theme-hint">{t("theme.fonts.empty", { query })}</li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
