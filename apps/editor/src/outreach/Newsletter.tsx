import { entryPage, entryPath, entryTitle, queryEntries } from "@pagestead/doc";
import { Button, Dialog, IconButton, Input, Tabs } from "@pagestead/ui";
import { ArrowLeft, Download, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAccess } from "../access/access.ts";
import { api, engineSite, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { getDoc, notify, useDoc } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { closeOutreach } from "./state.ts";
import "./outreach.css";

interface Issue {
  id: string;
  subject: string;
  text: string;
  status: "draft" | "sending" | "sent";
  at: string;
  sent: number;
  failed: number;
  total: number;
}
interface State {
  on: boolean;
  canSend: boolean;
  counts: { asked: number; active: number; left: number };
  issues: Issue[];
}
interface Subscriber {
  id: string;
  email: string;
  name: string;
  status: "asked" | "active" | "left";
}

const fail = (error: unknown) => notify(errorText(error), "error");

function Readers({ counts, changed }: { counts: State["counts"]; changed(): void }) {
  const [search, setSearch] = useState("");
  const [list, setList] = useState<Subscriber[]>([]);
  const load = useCallback(
    () =>
      api<{ subscribers: Subscriber[] }>(
        "GET",
        `newsletter/subscribers?${new URLSearchParams({ search })}`,
      ).then(({ subscribers }) => setList(subscribers), fail),
    [search],
  );
  useEffect(() => void load(), [load]);
  if (counts.active + counts.asked + counts.left === 0)
    return <p className="insp-note">{t("news.none")}</p>;
  return (
    <>
      <p className="insp-note">{t("news.counts", counts)}</p>
      <div className="out-bar">
        <Input
          type="search"
          aria-label={t("news.search")}
          placeholder={t("news.search")}
          value={search}
          onChange={setSearch}
        />
        <a
          className="ui-btn ui-btn--sm ui-btn--ghost"
          href={`/_api/newsletter/subscribers.csv?site=${encodeURIComponent(engineSite() ?? "")}`}
          download
        >
          <Download size={12} /> {t("members.export")}
        </a>
      </div>
      <ul className="out-list">
        {list.map((each) => (
          <li key={each.id}>
            <span>
              <strong>{each.email}</strong>
              <small>{each.name}</small>
            </span>
            <small>{t(`news.status.${each.status}`)}</small>
            <IconButton
              size="sm"
              label={t("news.remove", { email: each.email })}
              onClick={() =>
                void api("DELETE", `newsletter/subscribers/${each.id}`)
                  .then(load)
                  .then(changed, fail)
              }
            >
              <Trash2 size={13} />
            </IconButton>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The newest entries of a collection with pages, as links to put in a letter. */
function newest(collectionId: string): string {
  const doc = getDoc();
  const page = entryPage(doc, collectionId);
  if (!page) return "";
  return queryEntries(doc, collectionId)
    .slice(0, 3)
    .map((entry) => `## [${entryTitle(doc, entry)}](${entryPath(page.path, entry.slug)})\n`)
    .join("\n");
}

function Letter(props: { issue: Issue; state: State; back(): void; reload(): Promise<unknown> }) {
  const { state, back, reload } = props;
  const [issue, setIssue] = useState(props.issue);
  const [html, setHtml] = useState("");
  const me = useAccess((s) => s.person?.email ?? "");
  const [to, setTo] = useState(me);
  const [sending, setSending] = useState(false);
  const { subject, text, id } = issue;
  const draft = issue.status === "draft";
  const collections = JSON.parse(
    useDoc((doc) =>
      JSON.stringify(
        Object.values(doc.collections)
          .filter(({ id: each }) => entryPage(doc, each))
          .map(({ id: each, name }) => ({ id: each, name })),
      ),
    ),
  ) as { id: string; name: string }[];
  // Kept as it is written, and shown as it will look.
  useEffect(() => {
    const timer = setTimeout(() => {
      void api<{ html: string }>("POST", "newsletter/preview", { subject, text }).then(
        (made) => setHtml(made.html),
        fail,
      );
      if (draft) void api("PUT", `newsletter/issues/${id}`, { subject, text }).catch(fail);
    }, 400);
    return () => clearTimeout(timer);
  }, [subject, text, id, draft]);
  /** What is on the screen is what is sent, also when it was typed a moment ago. */
  const saved = () => api("PUT", `newsletter/issues/${id}`, { subject, text });
  return (
    <div className="out-letter">
      <div className="out-bar">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void (draft ? saved() : Promise.resolve()).then(reload).then(back, fail)}
        >
          <ArrowLeft size={12} /> {t("news.back")}
        </Button>
        <span className="topbar-spacer" />
        {draft && (
          <Button
            size="sm"
            variant="primary"
            disabled={
              !state.canSend || state.counts.active === 0 || !subject.trim() || !text.trim()
            }
            onClick={() => setSending(true)}
            data-testid="news-send"
          >
            {t("news.send", { count: state.counts.active })}
          </Button>
        )}
      </div>
      <div className="out-columns">
        <div className="out-write">
          <span className="ui-micro">{t("news.subject")}</span>
          <Input
            aria-label={t("news.subject")}
            value={subject}
            disabled={!draft}
            onChange={(next) => setIssue({ ...issue, subject: next })}
            data-testid="news-subject"
          />
          <span className="ui-micro">{t("news.body")}</span>
          <textarea
            className="ui-input"
            aria-label={t("news.body")}
            value={text}
            disabled={!draft}
            onChange={(event) => setIssue({ ...issue, text: event.target.value })}
            data-testid="news-text"
          />
          {draft && (
            <>
              <p className="insp-note">{t("news.body.hint")}</p>
              <div className="out-chips">
                {collections.map(({ id: each, name }) => (
                  <Button
                    key={each}
                    size="sm"
                    onClick={() =>
                      setIssue({
                        ...issue,
                        text: `${text.trimEnd()}\n\n${newest(each)}`.trimStart(),
                      })
                    }
                  >
                    {t("news.insert", { name })}
                  </Button>
                ))}
              </div>
              <form
                className="out-bar"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saved()
                    .then(() => api("POST", `newsletter/issues/${id}/test`, { to }))
                    .then(() => notify(t("news.test.sent", { email: to })), fail);
                }}
              >
                <Input
                  type="email"
                  aria-label={t("news.test")}
                  placeholder={t("news.test")}
                  value={to}
                  onChange={setTo}
                />
                <Button type="submit" size="sm" disabled={!state.canSend || !to.trim()}>
                  {t("news.test.send")}
                </Button>
              </form>
            </>
          )}
        </div>
        <iframe title={t("news.preview")} sandbox="" srcDoc={html} data-testid="news-preview" />
      </div>
      <Confirm
        open={sending}
        title={t("news.send.title")}
        description={t("news.send.text", { subject, count: state.counts.active })}
        confirm={t("news.send", { count: state.counts.active })}
        onClose={() => setSending(false)}
        onConfirm={() =>
          void saved()
            .then(() => api("POST", `newsletter/issues/${id}/send`))
            .then(reload)
            .then(back, fail)
        }
        data-testid="news-send-dialog"
      />
    </div>
  );
}

const progress = (issue: Issue) =>
  issue.status === "draft"
    ? t("news.draft")
    : [
        issue.status === "sending"
          ? t("news.sending", { sent: issue.sent, total: issue.total })
          : t("news.sent", { sent: issue.sent }),
        ...(issue.failed > 0 ? [t("news.failed", { failed: issue.failed })] : []),
      ].join(" · ");

export function NewsletterDialog() {
  const [state, setState] = useState<State | null>(
    hasEngine()
      ? null
      : { on: false, canSend: false, counts: { asked: 0, active: 0, left: 0 }, issues: [] },
  );
  const [tab, setTab] = useState("letters");
  const [chosen, setChosen] = useState<Issue | null>(null);
  const load = useCallback(async () => {
    if (hasEngine()) await api<State>("GET", "newsletter").then(setState, fail);
  }, []);
  const sending = state?.issues.some(({ status }) => status === "sending") ?? false;
  useEffect(() => {
    void load();
    if (!sending) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load, sending]);
  return (
    <Dialog
      open
      onClose={closeOutreach}
      className="out-dialog"
      title={t("news.open")}
      description={t("news.text")}
      data-testid="newsletter-dialog"
    >
      {state && !state.on && <p className="insp-note">{t("news.off")}</p>}
      {state?.on && !state.canSend && <p className="insp-note">{t("news.cannot")}</p>}
      {state?.on &&
        (chosen ? (
          <Letter issue={chosen} state={state} back={() => setChosen(null)} reload={load} />
        ) : (
          <>
            <Tabs
              value={tab}
              onChange={setTab}
              items={[
                { value: "letters", label: t("news.issues") },
                { value: "readers", label: `${t("news.readers")} (${state.counts.active})` },
              ]}
            />
            <div className="out-body ui-scroll">
              {tab === "readers" ? (
                <Readers counts={state.counts} changed={() => void load()} />
              ) : (
                <>
                  <Button
                    size="sm"
                    onClick={() =>
                      setChosen({
                        id: crypto.randomUUID(),
                        subject: "",
                        text: "",
                        status: "draft",
                        at: "",
                        sent: 0,
                        failed: 0,
                        total: 0,
                      })
                    }
                    data-testid="news-new"
                  >
                    <Plus size={12} /> {t("news.new")}
                  </Button>
                  <ul className="out-list">
                    {state.issues.map((issue) => (
                      <li key={issue.id}>
                        <button type="button" onClick={() => setChosen(issue)}>
                          <strong>{issue.subject || t("news.untitled")}</strong>
                          <small>
                            {progress(issue)} · {new Date(issue.at).toLocaleDateString()}
                          </small>
                        </button>
                        {issue.status !== "sending" && (
                          <IconButton
                            size="sm"
                            label={t("news.delete")}
                            onClick={() =>
                              void api("DELETE", `newsletter/issues/${issue.id}`).then(load, fail)
                            }
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </>
        ))}
    </Dialog>
  );
}
