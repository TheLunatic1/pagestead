import { Button, Dialog } from "@pagestead/ui";
import { Download, Mail, ShieldAlert, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, engineSite, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { inbox, loadForms, useFreshForms, useInbox } from "./state.ts";
import "./forms.css";

interface Message {
  id: string;
  formId: string;
  formName: string;
  receivedAt: string;
  status: "unread" | "read" | "spam";
  page: string;
  values: { name: string; label: string; value: string }[];
}

/** As many as the Engine gives at a time. */
const PAGE_LENGTH = 100;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
/** What a message is called in the list: the first thing that was written. */
const opening = (message: Message) => message.values[0]?.value ?? "";
const rest = (message: Message) =>
  message.values
    .slice(1)
    .map(({ value }) => value)
    .join(" · ");

function Reader(props: { message: Message; act(change: "unread" | "read" | "spam" | null): void }) {
  const { message, act } = props;
  const email = message.values.find(({ value }) => EMAIL.test(value))?.value;
  const [confirming, setConfirming] = useState(false);
  return (
    <article className="msg-reader ui-scroll" data-testid="message">
      <header>
        <strong>{message.formName}</strong>
        <small>
          {when(message.receivedAt)}
          {message.page && ` · ${t("forms.from", { page: message.page })}`}
        </small>
      </header>
      <dl>
        {message.values.map(({ name, label, value }) => (
          <div key={name}>
            <dt className="ui-micro">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <footer>
        {email && (
          <a className="ui-btn ui-btn--sm" href={`mailto:${encodeURIComponent(email)}`}>
            <Mail size={12} /> {t("forms.reply")}
          </a>
        )}
        {message.status !== "spam" && (
          <Button size="sm" variant="ghost" onClick={() => act("unread")}>
            {t("forms.unread")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => act(message.status === "spam" ? "read" : "spam")}
          data-testid="message-spam"
        >
          <ShieldAlert size={12} />{" "}
          {t(message.status === "spam" ? "forms.notSpam" : "forms.isSpam")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setConfirming(true)}
          data-testid="message-delete"
        >
          <Trash2 size={12} /> {t("forms.delete")}
        </Button>
      </footer>
      <Confirm
        open={confirming}
        title={t("forms.delete.title")}
        description={t("forms.delete.text")}
        confirm={t("forms.delete")}
        onClose={() => setConfirming(false)}
        onConfirm={() => act(null)}
        data-testid="message-delete-dialog"
      />
    </article>
  );
}

function Messages() {
  useFreshForms();
  const { formId, forms, mail } = useInbox((s) => s);
  const [spam, setSpam] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [more, setMore] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const unread = forms?.reduce((sum, form) => sum + form.unread, 0) ?? 0;
  const spams = forms?.reduce((sum, form) => sum + form.spam, 0) ?? 0;

  const fetchPage = useCallback(
    async (before?: string) => {
      const query = new URLSearchParams();
      if (spam) query.set("spam", "1");
      else if (formId) query.set("form", formId);
      if (before) query.set("before", before);
      try {
        const page = await api<{ messages: Message[] }>("GET", `forms/messages?${query}`);
        setMore(page.messages.length === PAGE_LENGTH);
        return page.messages;
      } catch (error) {
        notify(errorText(error), "error");
        return [];
      }
    },
    [formId, spam],
  );
  // A new message changes the count of its form, which is asked for anyway.
  const arrived = forms?.reduce((sum, form) => sum + form.total + form.spam, 0) ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `arrived` is what says there is something new
  useEffect(() => {
    if (!hasEngine()) return;
    let current = true;
    void fetchPage().then((found) => {
      if (current) setMessages(found);
    });
    return () => {
      current = false;
    };
  }, [fetchPage, arrived]);

  const show = (form: string | null, onlySpam: boolean) => {
    setChosen(null);
    setSpam(onlySpam);
    inbox.set({ formId: form });
  };
  const change = async (message: Message, status: Message["status"] | null) => {
    const path = `forms/messages/${message.id}`;
    try {
      if (status === null) await api("DELETE", path);
      else await api("PATCH", path, { status });
      const gone = status === null || (status === "spam") !== spam;
      setMessages((all) =>
        gone
          ? all.filter(({ id }) => id !== message.id)
          : all.map((each) => (each.id === message.id ? { ...each, status } : each)),
      );
      if (gone || status === "unread") setChosen(null);
      await loadForms();
    } catch (error) {
      notify(errorText(error), "error");
    }
  };
  const selected = messages.find(({ id }) => id === chosen);
  const folder = (key: string, label: string, count: number, on: boolean, open: () => void) => (
    <li key={key}>
      <button
        type="button"
        className="content-item"
        aria-current={on || undefined}
        onClick={open}
        data-testid={`messages-${key}`}
      >
        <span className="content-item-name">{label}</span>
        {count > 0 && <small>{count}</small>}
      </button>
    </li>
  );
  return (
    <Dialog
      open
      onClose={() => inbox.set({ open: false })}
      className="msg-dialog"
      title={t("forms.title")}
      description={t("forms.text")}
      data-testid="messages-dialog"
    >
      {!hasEngine() ? (
        <p className="insp-note">{t("forms.noEngine")}</p>
      ) : forms?.length === 0 ? (
        <p className="insp-note">{t("forms.none")}</p>
      ) : (
        <>
          <div className="msg-body">
            <nav aria-label={t("forms.title")}>
              <ul className="msg-folders ui-scroll">
                {folder("all", t("forms.all"), unread, !spam && formId === null, () =>
                  show(null, false),
                )}
                {forms?.map((form) =>
                  folder(form.id, form.name, form.unread, !spam && formId === form.id, () =>
                    show(form.id, false),
                  ),
                )}
                {folder("spam", t("forms.spam"), spams, spam, () => show(null, true))}
              </ul>
              {!spam && messages.length > 0 && (
                <a
                  className="ui-btn ui-btn--sm ui-btn--ghost"
                  href={`/_api/forms/messages.csv?site=${encodeURIComponent(engineSite() ?? "")}${formId ? `&form=${encodeURIComponent(formId)}` : ""}`}
                  download
                  data-testid="messages-export"
                >
                  <Download size={12} /> {t("forms.export")}
                </a>
              )}
            </nav>
            <ul className="msg-list ui-scroll" data-testid="message-list">
              {messages.map((message) => (
                <li key={message.id}>
                  <button
                    type="button"
                    className="msg-item"
                    data-unread={message.status === "unread" || undefined}
                    aria-current={message.id === chosen || undefined}
                    onClick={() => {
                      setChosen(message.id);
                      if (message.status === "unread") void change(message, "read");
                    }}
                  >
                    <span>
                      <strong>{opening(message)}</strong>
                      <small>{when(message.receivedAt)}</small>
                    </span>
                    <em>{rest(message)}</em>
                  </button>
                </li>
              ))}
              {messages.length === 0 && <li className="msg-none">{t("forms.empty")}</li>}
              {more && (
                <li>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void fetchPage(messages.at(-1)?.id).then((older) =>
                        setMessages((all) => [...all, ...older]),
                      )
                    }
                  >
                    {t("forms.more")}
                  </Button>
                </li>
              )}
            </ul>
            {selected ? (
              <Reader
                key={selected.id}
                message={selected}
                act={(status) => void change(selected, status)}
              />
            ) : (
              <p className="msg-reader msg-none">{t("forms.pick")}</p>
            )}
          </div>
          {!mail && <p className="insp-note msg-mail">{t("forms.noMail")}</p>}
        </>
      )}
    </Dialog>
  );
}

export function MessagesDialog() {
  return useInbox((s) => s.open) ? <Messages /> : null;
}
