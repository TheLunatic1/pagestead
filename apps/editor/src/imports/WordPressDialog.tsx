import { freeCollectionId } from "@pagestead/commands";
import { Button, Dialog, Select } from "@pagestead/ui";
import { useState } from "react";
import { blogSteps } from "../content/design.ts";
import { PRESETS } from "../content/presets.ts";
import { openContent } from "../content/state.ts";
import { errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatchAll, getDoc, notify, settled, useDoc } from "../session.ts";
import { FilePicker } from "./FilePicker.tsx";
import {
  closeImport,
  importWordPress,
  lookAtWordPress,
  type WordPressFound,
  type WordPressReport,
} from "./state.ts";
import "../outreach/outreach.css";
import "./imports.css";

const NEW = "";

/** The blog the posts go into, made the way the Blog preset is. */
function makeBlog(): string | undefined {
  const preset = PRESETS.find(({ id }) => id === "blog")!;
  const id = freeCollectionId(getDoc(), t("wp.blog"));
  const { sort = "", fields } = preset;
  const blog = { id, name: t("wp.blog"), singular: t("wp.post"), sort, fields };
  return dispatchAll(blogSteps(getDoc(), blog, true)) ? id : undefined;
}

export function WordPressDialog() {
  const collections = useDoc((doc) => doc.collections);
  const into = Object.values(collections).filter((collection) =>
    collection.fields.some((field) => field.type === "richtext"),
  );
  const [file, setFile] = useState<{ key: string; found: WordPressFound } | null>(null);
  const [collection, setCollection] = useState(NEW);
  const [step, setStep] = useState<"choose" | "reading" | "ready" | "working">("choose");
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [report, setReport] = useState<WordPressReport | null>(null);
  const [home, setHome] = useState<string | null>(null);

  const look = async (picked: File) => {
    setStep("reading");
    try {
      setFile(await lookAtWordPress(picked));
      setStep("ready");
    } catch (error) {
      notify(errorText(error), "error");
      setStep("choose");
    }
  };
  const start = async () => {
    if (!file) return;
    setStep("working");
    setProgress([0, file.found.images]);
    try {
      const target = collection || makeBlog();
      if (!target) return setStep("ready");
      setCollection(target);
      setHome(target);
      // The Engine has to know the collection before posts can go into it.
      await settled();
      setReport(await importWordPress(file.key, target, (done, of) => setProgress([done, of])));
    } catch (error) {
      notify(errorText(error), "error");
      setStep("ready");
    }
  };

  const found = file?.found;
  const left = Object.entries(found?.left ?? {}).map(([what, count]) => `${count} ${what}`);
  return (
    <Dialog
      open
      // Closing would not stop it, and would lose what it has to say at the end.
      onClose={() => (step !== "working" || report !== null) && closeImport()}
      title={t("wp.title")}
      description={report ? undefined : t("wp.text")}
      className="import-dialog"
      data-testid="wordpress-dialog"
    >
      {report ? (
        <div className="out-body ui-scroll" data-testid="wordpress-report">
          <p>
            {t("wp.done", {
              posts: report.posts,
              pages: report.pages,
              images: report.images,
              redirects: report.redirects,
            })}
          </p>
          {report.skipped > 0 && <p>{t("wp.skipped", { count: report.skipped })}</p>}
          {report.codes.length > 0 && (
            <>
              <p>{t("wp.codes")}</p>
              <ul className="import-names">
                {report.codes.map((title) => (
                  <li key={title}>{title}</li>
                ))}
              </ul>
            </>
          )}
          {report.missing.length > 0 && (
            <>
              <p>{t("wp.missing", { count: report.missing.length })}</p>
              <ul className="import-names">
                {report.missing.map(({ url, why }) => (
                  <li key={url}>
                    {url} <small>{why}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="ui-dialog__footer">
            <Button
              variant="primary"
              onClick={() => {
                closeImport();
                if (home) openContent(home);
              }}
              data-testid="wordpress-close"
            >
              {t("wp.close")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="out-body">
          {!found && (
            <div className="out-bar">
              <FilePicker
                label={t(step === "reading" ? "wp.reading" : "wp.choose")}
                accept=".xml,text/xml,application/xml"
                disabled={step === "reading"}
                onPick={(picked) => void look(picked)}
                testId="wordpress-file"
              />
            </div>
          )}
          {found && (
            <>
              <p data-testid="wordpress-found">
                {t("wp.found", {
                  title: found.title,
                  posts: found.posts,
                  pages: found.pages,
                  images: found.images,
                })}
              </p>
              {found.drafts > 0 && <p>{t("wp.drafts", { count: found.drafts })}</p>}
              {left.length > 0 && <p>{t("wp.left", { what: left.join(", ") })}</p>}
              <p className="insp-note">{t("wp.design")}</p>
              <div className="out-bar">
                <span className="ui-micro">{t("wp.into")}</span>
                <Select
                  ariaLabel={t("wp.into")}
                  value={collection}
                  onChange={setCollection}
                  options={[
                    { value: NEW, label: t("wp.new") },
                    ...into.map(({ id, name }) => ({ value: id, label: name })),
                  ]}
                  data-testid="wordpress-into"
                />
                <Button
                  variant="primary"
                  disabled={step === "working"}
                  onClick={() => void start()}
                  data-testid="wordpress-start"
                >
                  {t("wp.start")}
                </Button>
              </div>
              {step === "working" && (
                <p role="status">
                  {progress[0] < progress[1]
                    ? t("wp.pictures", { done: progress[0], of: progress[1] })
                    : t("wp.putting")}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
