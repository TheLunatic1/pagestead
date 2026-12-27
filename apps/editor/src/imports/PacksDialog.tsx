import { Button, Dialog, IconButton, Input, Segmented, Tabs } from "@pagestead/ui";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { openNewSite } from "../NewSite.tsx";
import { getDoc, notify } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { loadLibrary, useLibrary } from "../user-library.ts";
import { FilePicker } from "./FilePicker.tsx";
import { closeImport, download, sendFile } from "./state.ts";
import "../outreach/outreach.css";
import "./imports.css";

interface About {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
}
interface Found extends About {
  blocks: { name: string; category: string }[];
  code: { path: string; text: string }[];
  images: number;
  taken: string[];
  missing: string[];
  installed?: string;
}

const tryIt = async (work: () => Promise<unknown>): Promise<boolean> => {
  try {
    await work();
    return true;
  } catch (error) {
    notify(errorText(error), "error");
    return false;
  }
};

const Name = ({ pack }: { pack: About }) => (
  <>
    <strong>
      {pack.name} <small>{pack.version}</small>
    </strong>
    <small>
      {[pack.description, pack.author && t("packs.by", { author: pack.author })]
        .filter(Boolean)
        .join(" · ")}
    </small>
  </>
);

function Have() {
  const [packs, setPacks] = useState<About[] | null>(null);
  const [leaving, setLeaving] = useState<About | null>(null);
  const load = useCallback(
    () => tryIt(async () => setPacks((await api<{ packs: About[] }>("GET", "packs")).packs)),
    [],
  );
  useEffect(() => void load(), [load]);
  if (!packs) return null;
  if (packs.length === 0) return <p className="insp-note">{t("packs.none")}</p>;
  return (
    <>
      <ul className="out-list">
        {packs.map((pack) => (
          <li key={pack.id} data-testid={`pack-${pack.id}`}>
            <div>
              <Name pack={pack} />
            </div>
            <IconButton
              label={t("packs.remove", { name: pack.name })}
              onClick={() => setLeaving(pack)}
              data-testid={`pack-remove-${pack.id}`}
            >
              <Trash2 size={13} />
            </IconButton>
          </li>
        ))}
      </ul>
      <Confirm
        open={leaving !== null}
        title={t("packs.remove", { name: leaving?.name ?? "" })}
        description={t("packs.remove.text")}
        confirm={t("content.delete")}
        onClose={() => setLeaving(null)}
        onConfirm={() =>
          void tryIt(async () => {
            const { kept } = await api<{ kept: string[] }>("DELETE", `packs/${leaving!.id}`);
            if (kept.length > 0) notify(t("packs.removed", { files: kept.join(", ") }), "success");
            await loadLibrary();
            await load();
          })
        }
        data-testid="pack-remove-confirm"
      />
    </>
  );
}

interface MarketItem {
  id: string;
  name: string;
  kind: "pack" | "template";
  source: string;
  summary?: string;
  author?: string;
  picture?: string;
  page?: string;
}

const KINDS = ["all", "pack", "template"] as const;

function Market({ look }: { look(source: string): void }) {
  const [items, setItems] = useState<MarketItem[] | null>(null);
  const [problem, setProblem] = useState("");
  const [words, setWords] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");
  useEffect(() => {
    api<{ items: MarketItem[] }>("GET", "market").then(
      (answer) => setItems(answer.items),
      (error: unknown) => setProblem(errorText(error)),
    );
  }, []);
  if (problem)
    return (
      <p className="insp-note" role="alert">
        {problem}
      </p>
    );
  if (!items) return <p className="insp-note">{t("market.loading")}</p>;
  const asked = words.trim().toLowerCase();
  const shown = items.filter(
    (item) =>
      (kind === "all" || item.kind === kind) &&
      `${item.name} ${item.summary ?? ""} ${item.author ?? ""}`.toLowerCase().includes(asked),
  );
  return (
    <>
      <div className="out-bar">
        <Input
          value={words}
          onChange={setWords}
          placeholder={t("market.search")}
          aria-label={t("market.search")}
          data-testid="market-search"
        />
        <Segmented
          ariaLabel={t("packs.tab.market")}
          value={kind}
          onChange={(value) => setKind(value as (typeof KINDS)[number])}
          options={KINDS.map((value) => ({ value, label: t(`market.${value}`) }))}
        />
      </div>
      {shown.length === 0 && <p className="insp-note">{t("market.none")}</p>}
      <ul className="market-grid">
        {shown.map((item) => (
          <li key={item.id} data-testid={`market-${item.id}`}>
            {item.picture ? (
              <img src={item.picture} alt="" loading="lazy" />
            ) : (
              <span className="market-blank" aria-hidden="true">
                {item.name.slice(0, 1)}
              </span>
            )}
            <strong>{item.name}</strong>
            <p>{item.summary}</p>
            <small>
              {item.author && t("packs.by", { author: item.author })}{" "}
              {item.page && (
                <a href={item.page} target="_blank" rel="noreferrer">
                  {t("market.more", { name: item.name })}
                </a>
              )}
            </small>
            <Button
              size="sm"
              onClick={() => {
                if (item.kind === "pack") return look(item.source);
                closeImport();
                openNewSite(item.source);
              }}
              data-testid={`market-get-${item.id}`}
            >
              {t(`market.get.${item.kind}`)}
            </Button>
          </li>
        ))}
      </ul>
      <p className="insp-note">{t("market.note")}</p>
    </>
  );
}

function Get({ done, from }: { done(): void; from: string }) {
  const [url, setUrl] = useState(from);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ pack: Found; key: string } | null>(null);
  const work = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await tryIt(what);
    setBusy(false);
  };
  const look = (from: { key: string } | { url: string }) =>
    api<typeof found>("POST", "packs/look", from);
  const pack = found?.pack;
  // Chosen in the marketplace: it is looked at without asking for the same again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for what it was opened with
  useEffect(() => {
    if (from) void work(async () => setFound(await look({ url: from })));
  }, []);
  return (
    <>
      <div className="out-bar">
        <FilePicker
          label={t("packs.from.file")}
          accept=".zip,application/zip"
          disabled={busy}
          onPick={(file) =>
            void work(async () => setFound(await look({ key: await sendFile(file) })))
          }
          testId="pack-file"
        />
        <Input
          value={url}
          onChange={setUrl}
          placeholder={t("packs.from.url")}
          aria-label={t("packs.from.url")}
          data-testid="pack-url"
        />
        <Button
          disabled={busy || url.trim() === ""}
          onClick={() => void work(async () => setFound(await look({ url: url.trim() })))}
          data-testid="pack-look"
        >
          {t("packs.look")}
        </Button>
      </div>
      {found && pack && (
        <section className="import-pack" data-testid="pack-found">
          <Name pack={pack} />
          {pack.blocks.length > 0 && (
            <p>{t("packs.blocks", { names: pack.blocks.map(({ name }) => name).join(", ") })}</p>
          )}
          {pack.code.length > 0 && <p>{t("packs.code")}</p>}
          {pack.code.map(({ path, text }) => (
            <details key={path}>
              <summary>{path}</summary>
              <pre className="ui-scroll">{text}</pre>
            </details>
          ))}
          {pack.missing.length > 0 && (
            <p>{t("packs.missing", { names: pack.missing.join(", ") })}</p>
          )}
          {pack.taken.length > 0 && <p>{t("packs.taken", { files: pack.taken.join(", ") })}</p>}
          <div className="ui-dialog__footer">
            <Button
              variant="primary"
              disabled={busy || pack.taken.length > 0}
              onClick={() =>
                void work(async () => {
                  await api("POST", "packs", { key: found.key });
                  await loadLibrary();
                  notify(
                    t(pack.code.length > 0 ? "packs.waiting" : "packs.installed", {
                      name: pack.name,
                    }),
                    "success",
                  );
                  done();
                })
              }
              data-testid="pack-install"
            >
              {pack.installed === undefined
                ? t("packs.install")
                : t("packs.update", { version: pack.installed })}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}

const idOf = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

function Share() {
  const items = useLibrary((s) => s.items);
  const [code, setCode] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [about, setAbout] = useState({ name: "", version: "1.0", author: "", description: "" });
  useEffect(() => {
    void loadLibrary();
    api<{ files: { path: string }[] }>("GET", "code").then(
      ({ files }) =>
        setCode(
          files
            .map(({ path }) => path)
            .filter((path) => /^code\/(components\/[^/]+\.tsx|functions\/[^/]+\.ts)$/.test(path)),
        ),
      () => {},
    );
  }, []);
  const toggle = (key: string) =>
    setChosen((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const pick = (key: string, label: string) => (
    <label key={key} className="import-pick">
      <input
        type="checkbox"
        checked={chosen.has(key)}
        onChange={() => toggle(key)}
        data-testid={`pack-pick-${key}`}
      />
      {label}
    </label>
  );
  const id = idOf(about.name);
  const own = (["name", "version", "author", "description"] as const).map((field) => (
    <Input
      key={field}
      value={about[field]}
      onChange={(value) => setAbout({ ...about, [field]: value })}
      prefix={t(`packs.share.${field}`)}
      aria-label={t(`packs.share.${field}`)}
      maxLength={field === "description" ? 300 : field === "version" ? 20 : 60}
      data-testid={`pack-${field}`}
    />
  ));
  return (
    <>
      <h3 className="ui-micro">{t("packs.share.pack")}</h3>
      {items.length + code.length === 0 ? (
        <p className="insp-note">{t("packs.share.empty")}</p>
      ) : (
        <>
          <div className="import-about">{own}</div>
          {items.length > 0 && <span className="ui-micro">{t("packs.share.blocks")}</span>}
          <div className="import-picks">{items.map(({ id, name }) => pick(id, name))}</div>
          {code.length > 0 && <span className="ui-micro">{t("packs.share.code")}</span>}
          <div className="import-picks">{code.map((path) => pick(path, path.slice(5)))}</div>
          <div className="out-bar">
            <Button
              variant="primary"
              disabled={id === "" || about.version.trim() === "" || chosen.size === 0}
              onClick={() =>
                void tryIt(() =>
                  download("POST", "packs/make", `${id}.zip`, {
                    id,
                    name: about.name,
                    version: about.version,
                    ...(about.author.trim() ? { author: about.author } : {}),
                    ...(about.description.trim() ? { description: about.description } : {}),
                    blocks: items.map((item) => item.id).filter((each) => chosen.has(each)),
                    code: code.filter((path) => chosen.has(path)),
                  }),
                )
              }
              data-testid="pack-make"
            >
              {t("packs.share.make")}
            </Button>
          </div>
        </>
      )}
      <h3 className="ui-micro">{t("packs.share.site")}</h3>
      <p className="insp-note">{t("packs.share.site.text")}</p>
      <div className="out-bar">
        <Button
          onClick={() =>
            void tryIt(() =>
              download(
                "GET",
                "template",
                `${idOf(getDoc().site.site?.name ?? "") || "site"}-template.zip`,
              ),
            )
          }
          data-testid="template-download"
        >
          {t("packs.share.site.make")}
        </Button>
      </div>
    </>
  );
}

export function PacksDialog() {
  const [tab, setTab] = useState("market");
  const [from, setFrom] = useState("");
  return (
    <Dialog
      open
      onClose={closeImport}
      title={t("packs.title")}
      description={t("packs.text")}
      className="import-dialog"
      data-testid="packs-dialog"
    >
      <Tabs
        value={tab}
        onChange={(next) => {
          setFrom("");
          setTab(next);
        }}
        items={(["market", "have", "get", "share"] as const).map((value) => ({
          value,
          label: t(`packs.tab.${value}`),
        }))}
      />
      <div className="out-body ui-scroll">
        {tab === "market" && (
          <Market
            look={(source) => {
              setFrom(source);
              setTab("get");
            }}
          />
        )}
        {tab === "have" && <Have />}
        {tab === "get" && <Get done={() => setTab("have")} from={from} />}
        {tab === "share" && <Share />}
      </div>
    </Dialog>
  );
}
