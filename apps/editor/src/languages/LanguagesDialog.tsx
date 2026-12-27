import {
  languageName,
  localPath,
  siteLanguages,
  siteTexts,
  type TextGroup,
  translationsOf,
} from "@pagestead/doc";
import { Button, Dialog, IconButton, Input, Select, Tabs } from "@pagestead/ui";
import { ExternalLink, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { askAi } from "../App.tsx";
import { useCan } from "../access/access.ts";
import { ai } from "../ai/state.ts";
import { hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatch, useDoc } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { Field } from "./Field.tsx";
import { closeLanguages, useLanguagesOpen } from "./state.ts";
import "../outreach/outreach.css";
import "./languages.css";

const CODES =
  "ar bg bn ca cs da de el en es et fa fi fr he hi hr hu id is it ja ko lt lv ms nl no pl pt pt-BR ro ru sk sl sr sv sw ta th tr uk ur vi zh zh-TW".split(
    " ",
  );
const NAMES = CODES.map((value) => ({ value, label: `${languageName(value)} (${value})` })).sort(
  (a, b) => a.label.localeCompare(b.label),
);
/** More rows than this at once make typing slow. */
const PAGE = 60;

function Texts({ language, groups }: { language: string; groups: TextGroup[] }) {
  const done = useDoc((doc) => translationsOf(doc, language));
  const [search, setSearch] = useState("");
  const [missing, setMissing] = useState(false);
  const [most, setMost] = useState(PAGE);
  // A row does not go away while somebody is in it: what is missing is looked up when asked.
  const [before, setBefore] = useState(done);
  const asked = search.trim().toLowerCase();
  let left = most;
  let hidden = 0;
  const shown = groups
    .map((group) => {
      const found = group.texts.filter(
        (text) =>
          !(missing && before.has(text)) &&
          (!asked ||
            text.toLowerCase().includes(asked) ||
            done.get(text)?.toLowerCase().includes(asked)),
      );
      const texts = found.slice(0, left);
      left -= texts.length;
      hidden += found.length - texts.length;
      return { ...group, texts };
    })
    .filter(({ texts }) => texts.length > 0);
  return (
    <>
      <div className="out-bar">
        <Input
          type="search"
          aria-label={t("lang.search")}
          placeholder={t("lang.search")}
          value={search}
          onChange={setSearch}
        />
        <label className="shell-check">
          <input
            type="checkbox"
            checked={missing}
            onChange={(event) => {
              setBefore(done);
              setMissing(event.target.checked);
            }}
            data-testid="lang-missing"
          />
          <span>{t("lang.missing")}</span>
        </label>
      </div>
      <div className="out-body ui-scroll">
        {shown.length === 0 && <p className="insp-note">{t("lang.done")}</p>}
        {shown.map((group) => (
          <section key={`${group.kind}:${group.id}`} className="lang-group">
            <h3>{group.name}</h3>
            {group.texts.map((text) => (
              <div key={text} className="lang-row" data-testid="lang-row">
                <p>{text}</p>
                <Field
                  label={text}
                  lang={language}
                  value={done.get(text) ?? ""}
                  onCommit={(value) => {
                    if (value.trim() === (done.get(text) ?? "")) return;
                    dispatch("translation.set", {
                      language,
                      texts: [{ text, translation: value.trim() || null }],
                    });
                  }}
                />
              </div>
            ))}
          </section>
        ))}
        {hidden > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setMost(most + PAGE)}>
            {t("lang.more")} ({hidden})
          </Button>
        )}
      </div>
    </>
  );
}

export function LanguagesDialog() {
  return useLanguagesOpen() ? <OpenDialog /> : null;
}

function OpenDialog() {
  const doc = useDoc((doc) => doc);
  const designs = useCan("design.write");
  const { main, others } = siteLanguages(doc);
  const groups = useMemo(() => siteTexts(doc), [doc]);
  const [chosen, setChosen] = useState("");
  const [removing, setRemoving] = useState(false);
  const language = others.find(({ code }) => code === chosen) ?? others[0];
  const all = groups.reduce((sum, { texts }) => sum + texts.length, 0);
  const progress = (code: string) => {
    const known = translationsOf(doc, code);
    return groups.reduce((sum, { texts }) => sum + texts.filter((x) => known.has(x)).length, 0);
  };
  const codes = others.map(({ code }) => code);
  return (
    <Dialog
      open
      onClose={closeLanguages}
      className="out-dialog"
      title={t("lang.open")}
      description={t("lang.text")}
      data-testid="languages-dialog"
    >
      {designs && (
        <div className="out-bar lang-choose">
          <span>{t("lang.main")}</span>
          <Select
            ariaLabel={t("lang.main")}
            value={main.code}
            options={
              CODES.includes(main.code) ? NAMES : [{ value: main.code, label: main.name }, ...NAMES]
            }
            onChange={(code) =>
              dispatch("languages.set", {
                main: code,
                others: codes.filter((each) => each !== code),
              })
            }
            data-testid="lang-main"
          />
          <Select
            ariaLabel={t("lang.add")}
            value=""
            options={[
              { value: "", label: t("lang.add") },
              ...NAMES.filter(({ value }) => value !== main.code && !codes.includes(value)),
            ]}
            onChange={(code) => {
              if (!code) return;
              dispatch("languages.set", { others: [...codes, code] });
              setChosen(code);
            }}
            data-testid="lang-add"
          />
        </div>
      )}
      {!language && <p className="insp-note">{t("lang.none")}</p>}
      {language && (
        <>
          <Tabs
            value={language.code}
            onChange={setChosen}
            items={others.map(({ code, name }) => ({
              value: code,
              label: `${name} ${t("lang.progress", { done: progress(code), all })}`,
            }))}
          />
          <div className="out-bar lang-tools">
            {designs && (
              <Button
                size="sm"
                onClick={() => {
                  closeLanguages();
                  ai.set({ draft: t("lang.ai.text", { ...language }) });
                  askAi([]);
                }}
              >
                <Sparkles size={12} /> {t("lang.ai")}
              </Button>
            )}
            {hasEngine() && (
              <a
                className="ui-btn ui-btn--sm ui-btn--ghost"
                href={localPath(language.code, "/")}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={12} /> {t("lang.view", { path: localPath(language.code, "/") })}
              </a>
            )}
            <span className="topbar-spacer" />
            {designs && (
              <IconButton
                size="sm"
                label={t("lang.remove", { name: language.name })}
                onClick={() => setRemoving(true)}
              >
                <Trash2 size={13} />
              </IconButton>
            )}
          </div>
          <Texts key={language.code} language={language.code} groups={groups} />
          <p className="insp-note">
            {t("lang.original")}. {t("lang.switch")}
          </p>
        </>
      )}
      {language && (
        <Confirm
          open={removing}
          title={t("lang.remove.title", { name: language.name })}
          description={t("lang.remove.text", { count: translationsOf(doc, language.code).size })}
          confirm={t("lang.remove", { name: language.name })}
          onConfirm={() =>
            dispatch("languages.set", { others: codes.filter((code) => code !== language.code) })
          }
          onClose={() => setRemoving(false)}
        />
      )}
    </Dialog>
  );
}
