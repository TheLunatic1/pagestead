import { Button, IconButton, Input, Segmented, Select } from "@pagestead/ui";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ImagePlus,
  LoaderCircle,
  MessageSquarePlus,
  Settings2,
  Sparkles,
  Square,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan } from "../access/access.ts";
import { openCode, openFile, refreshCode, useCode } from "../code/state.ts";
import { errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { getDoc, notify, useDoc, useUi } from "../session.ts";
import { Markdown } from "./Markdown.tsx";
import {
  addFiles,
  addMentions,
  ai,
  answerQuestion,
  chooseAgent,
  listModels,
  loadAi,
  type Mention,
  type Message,
  mentionables,
  newChat,
  nodeMention,
  removeMention,
  sameMention,
  saveAi,
  send,
  stop,
  undoReply,
  useAi,
} from "./state.ts";
import "./ai.css";

function Setup() {
  const status = useAi((s) => s.status);
  const agent = useAi((s) => s.agent);
  const [provider, setProvider] = useState(status?.provider ?? status?.providers[0]?.id ?? "");
  const chosen = status?.providers.find((each) => each.id === provider);
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(chosen?.baseUrl ?? "");
  const [model, setModel] = useState(status?.provider === provider ? (status?.model ?? "") : "");
  const [models, setModels] = useState<{ id: string; name?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  if (!status || !chosen) return null;

  const pick = (id: string) => {
    const next = status.providers.find((each) => each.id === id);
    setProvider(id);
    setKey("");
    setBaseUrl(next?.baseUrl ?? "");
    setModel(status.provider === id ? (status.model ?? "") : "");
    setModels([]);
  };
  const save = async () => {
    setBusy(true);
    const ok = await saveAi({
      provider,
      ...(model ? { model } : {}),
      ...(key ? { key: key.trim() } : {}),
      ...(baseUrl && baseUrl !== chosen.baseUrl ? { baseUrl: baseUrl.trim() } : {}),
    });
    setBusy(false);
    setKey("");
    return ok;
  };
  const showModels = async () => {
    setBusy(true);
    try {
      setModels(await listModels(provider));
    } catch (error) {
      notify(errorText(error), "error");
    } finally {
      setBusy(false);
    }
  };
  const custom = chosen.local || chosen.baseUrl === null || provider === "custom";
  const known = chosen.hasKey || !chosen.needsKey;
  return (
    <form
      className="ai-setup"
      data-testid="ai-setup"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>{t("ai.setup.title")}</h3>
      <p>{t("ai.setup.text")}</p>
      {status.agents.length > 0 && (
        <div className="ai-agents">
          <span>{t("ai.setup.agents")}</span>
          {status.agents.map(({ id, name }) => (
            <Button key={id} size="sm" onClick={() => chooseAgent(id)}>
              {name}
            </Button>
          ))}
        </div>
      )}
      <div className="ai-field">
        <span>{t("ai.setup.provider")}</span>
        <Select
          ariaLabel={t("ai.setup.provider")}
          value={provider}
          onChange={pick}
          options={status.providers.map((each) => ({ value: each.id, label: each.name }))}
          data-testid="ai-provider"
        />
      </div>
      {(chosen.needsKey || provider === "custom") && (
        <div className="ai-field">
          <span>
            {t("ai.setup.key")}
            {chosen.keyUrl && (
              <a href={chosen.keyUrl} target="_blank" rel="noreferrer">
                {t("ai.setup.key.get")}
              </a>
            )}
          </span>
          <input
            className="ai-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("ai.setup.key")}
            value={key}
            placeholder={chosen.hasKey ? t("ai.setup.key.kept") : ""}
            onChange={(event) => setKey(event.target.value)}
            data-testid="ai-key"
          />
        </div>
      )}
      {custom && (
        <div className="ai-field">
          <span>{t("ai.setup.url")}</span>
          <Input
            mono
            value={baseUrl}
            onChange={setBaseUrl}
            aria-label={t("ai.setup.url")}
            data-testid="ai-url"
          />
        </div>
      )}
      <div className="ai-field">
        <span>
          {t("ai.setup.model")}
          {known && (
            <button type="button" disabled={busy} onClick={() => void showModels()}>
              {t("ai.setup.models")}
            </button>
          )}
        </span>
        {models.length > 0 ? (
          <Select
            ariaLabel={t("ai.setup.model")}
            value={model}
            onChange={setModel}
            options={[
              ...(chosen.defaultModel
                ? [{ value: "", label: t("ai.setup.model.auto", { model: chosen.defaultModel }) }]
                : []),
              ...models.map((each) => ({ value: each.id, label: each.name ?? each.id })),
            ]}
            data-testid="ai-model"
          />
        ) : (
          <Input
            mono
            value={model}
            placeholder={chosen.defaultModel ?? ""}
            onChange={setModel}
            aria-label={t("ai.setup.model")}
            data-testid="ai-model"
          />
        )}
      </div>
      <div className="ai-setup-actions">
        {(status.ready || agent !== null) && (
          <Button size="sm" onClick={() => ai.set({ setup: false })}>
            {t("ai.setup.cancel")}
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          type="submit"
          disabled={busy || (chosen.needsKey && !chosen.hasKey && key.trim() === "")}
          data-testid="ai-connect"
        >
          {t("ai.setup.save")}
        </Button>
      </div>
    </form>
  );
}

/** Which AI answers, when there is more than one to choose from. */
function Agents() {
  const { status, agent } = useAi((s) => ({ status: s.status, agent: s.agent }));
  if (!status || status.agents.length === 0)
    return (
      <span className="ui-micro" title={status?.model ?? undefined}>
        {status?.ready ? status.model : ""}
      </span>
    );
  return (
    <Select
      ariaLabel={t("ai.agent")}
      size="sm"
      value={agent ?? ""}
      onChange={(id) => chooseAgent(id || null)}
      options={[
        { value: "", label: (status.ready && status.model) || t("ai.agent.key") },
        ...status.agents.map(({ id, name }) => ({ value: id, label: name })),
      ]}
      data-testid="ai-agent"
    />
  );
}

/** Code by the AI does nothing on the site until somebody has read it. */
function HeldCode() {
  const { busy, wrote } = useAi((s) => ({
    busy: s.busy,
    wrote: s.messages.some((each) => each.change && !each.undone),
  }));
  const may = useCan("code.write");
  const { held, open } = useCode((s) => ({ held: s.held, open: s.open }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: closing the code screen is when it may have changed
  useEffect(() => {
    if (may && wrote && !busy) void refreshCode().catch(() => {});
  }, [may, wrote, busy, open]);
  const [first] = held;
  if (!first || busy || !may) return null;
  return (
    <div className="ai-question" role="status" data-testid="ai-held">
      <p>{t("code.held.short")}</p>
      <code>{held.map(({ path }) => path).join("\n")}</code>
      <div>
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            openCode();
            void openFile(first.path);
          }}
          data-testid="ai-held-open"
        >
          {t("code.held.open")}
        </Button>
      </div>
    </div>
  );
}

/** What an agent wants to do on this computer waits for a yes or a no. */
function Questions() {
  const { questions, status, agent } = useAi((s) => ({
    questions: s.questions,
    status: s.status,
    agent: s.agent,
  }));
  const name = status?.agents.find(({ id }) => id === agent)?.name ?? "";
  return questions.map((question) => (
    <div key={question.id} className="ai-question" role="alert" data-testid="ai-question">
      <p>{t("ai.question", { name })}</p>
      <code>{question.title}</code>
      <div>
        {question.options.map((option) => (
          <Button
            key={option.id}
            size="sm"
            onClick={() => void answerQuestion(question.id, option.id)}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  ));
}

function Chip({ mention, onRemove }: { mention: Mention; onRemove?: () => void }) {
  return (
    <span className="ai-chip" data-kind={mention.kind} data-testid="ai-chip">
      <span>{mention.label}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={t("ai.remove", { name: mention.label })}
          onClick={onRemove}
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}

function Steps({ message, live }: { message: Message; live: boolean }) {
  const steps = message.steps ?? [];
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  const last = steps[steps.length - 1]!;
  return (
    <div className="ai-steps" data-testid="ai-steps">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
        {live ? (
          <LoaderCircle size={12} className="ai-spin" />
        ) : open ? (
          <ChevronDown size={12} />
        ) : (
          <ChevronRight size={12} />
        )}
        {live
          ? last.label
          : t(steps.length === 1 ? "ai.step" : "ai.steps", { count: steps.length })}
      </button>
      {open && (
        <ul>
          {steps.map((step) => (
            <li key={step.id} data-status={step.status} title={step.detail}>
              {step.status === "done" ? (
                <Check size={11} />
              ) : step.status === "error" ? (
                <CircleAlert size={11} />
              ) : (
                <LoaderCircle size={11} className="ai-spin" />
              )}
              {step.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Turn({ message, live }: { message: Message; live: boolean }) {
  if (message.role === "user")
    return (
      <div className="ai-turn" data-role="user">
        {message.mentions && (
          <div className="ai-chips">
            {message.mentions.map((each) => (
              <Chip key={`${each.kind}${each.id}${each.label}`} mention={each} />
            ))}
          </div>
        )}
        <p>{message.text}</p>
      </div>
    );
  return (
    <div className="ai-turn" data-role="assistant" data-testid="ai-reply">
      <Steps message={message} live={live} />
      {message.text ? (
        <Markdown text={message.text} />
      ) : (
        live && (message.steps ?? []).length === 0 && <p className="ai-wait">{t("ai.thinking")}</p>
      )}
      {message.error && (
        <p className="ai-error" role="alert">
          {message.error}
        </p>
      )}
      {message.change && !live && (
        <button
          type="button"
          className="ai-undo"
          disabled={message.undone}
          onClick={() => void undoReply(message)}
          data-testid="ai-undo"
        >
          <Undo2 size={12} /> {t(message.undone ? "ai.undone" : "ai.undo")}
        </button>
      )}
    </div>
  );
}

const IDEAS = ["site", "section", "phone", "words"] as const;

/** The text after an "@" the caret is in, or null. */
const asked = (text: string, caret: number): { from: number; query: string } | null => {
  const found = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret));
  return found ? { from: caret - (found[2] ?? "").length - 1, query: found[2] ?? "" } : null;
};

function Composer() {
  const { draft, mentions, pictures, busy, mode, focus } = useAi((s) => ({
    draft: s.draft,
    mentions: s.mentions,
    pictures: s.pictures,
    busy: s.busy,
    mode: s.mode,
    focus: s.focus,
  }));
  const design = useCan("content.write");
  const field = useRef<HTMLTextAreaElement | null>(null);
  const files = useRef<HTMLInputElement | null>(null);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const pageId = useUi((s) => s.pageId);
  const at = asked(draft, caret);
  const query = at?.query.toLowerCase();
  const found = useMemo(() => {
    if (query === undefined) return [];
    return mentionables(getDoc(), pageId)
      .filter((each) => each.label.toLowerCase().includes(query))
      .slice(0, 40);
  }, [query, pageId]);

  useEffect(() => {
    if (focus > 0) field.current?.focus();
  }, [focus]);
  // As tall as what is written in it, up to a point.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for every text
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [draft]);

  const mention = (each: Mention) => {
    if (!at) return;
    const text = `${draft.slice(0, at.from)}@${each.label} ${draft.slice(caret)}`;
    const next = at.from + each.label.length + 2;
    ai.set({ draft: text });
    addMentions([each]);
    setCaret(next);
    requestAnimationFrame(() => field.current?.setSelectionRange(next, next));
  };

  return (
    <div className="ai-composer">
      {at !== null && (
        <div className="ai-mentions ui-scroll" role="listbox" aria-label={t("ai.mention")}>
          {found.length === 0 && <span className="ui-micro">{t("ai.mention.none")}</span>}
          {found.map((each, i) => (
            <button
              key={`${each.kind}${each.id}`}
              type="button"
              role="option"
              aria-selected={i === active}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => mention(each)}
            >
              <span>{each.label}</span>
              <span className="ui-micro">{t(`ai.mention.${each.kind as "node"}`)}</span>
            </button>
          ))}
        </div>
      )}
      <SelectedChip />
      {(mentions.length > 0 || pictures.length > 0) && (
        <div className="ai-chips">
          {mentions.map((each) => (
            <Chip
              key={`${each.kind}${each.id}${each.label}`}
              mention={each}
              onRemove={() => removeMention(each)}
            />
          ))}
          {pictures.map((each, i) => (
            <span className="ai-picture" key={`${each.name}${each.data.length}`}>
              <img alt={each.name} src={`data:${each.mediaType};base64,${each.data}`} />
              <button
                type="button"
                aria-label={t("ai.remove", { name: each.name })}
                onClick={() => ai.set({ pictures: pictures.filter((_, other) => other !== i) })}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={field}
        rows={2}
        value={draft}
        placeholder={t("ai.placeholder")}
        aria-label={t("ai.ask")}
        data-testid="ai-input"
        onChange={(event) => {
          ai.set({ draft: event.target.value });
          setCaret(event.target.selectionStart);
          setActive(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onPaste={(event) => {
          const pasted = [...event.clipboardData.files];
          if (pasted.length === 0) return;
          event.preventDefault();
          void addFiles(pasted);
        }}
        onKeyDown={(event) => {
          if (at !== null && found.length > 0) {
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (step !== 0) {
              event.preventDefault();
              setActive((active + step + found.length) % found.length);
              return;
            }
            if (event.key === "Enter" || event.key === "Tab") {
              event.preventDefault();
              mention(found[Math.min(active, found.length - 1)]!);
              return;
            }
          }
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="ai-bar">
        <input
          ref={files}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,text/*,.md,.csv,.json,.yaml,.yml"
          data-testid="ai-files"
          onChange={(event) => {
            void addFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        <IconButton label={t("ai.attach")} size="sm" onClick={() => files.current?.click()}>
          <ImagePlus size={14} />
        </IconButton>
        <IconButton
          label={t("ai.mention")}
          size="sm"
          onClick={() => {
            const text = draft === "" || /\s$/.test(draft) ? `${draft}@` : `${draft} @`;
            ai.set({ draft: text, focus: focus + 1 });
            setCaret(text.length);
          }}
        >
          <AtSign size={14} />
        </IconButton>
        <span className="topbar-spacer" />
        {design && (
          <Segmented
            ariaLabel={t("ai.mode")}
            size="sm"
            value={mode}
            options={[
              { value: "build", label: t("ai.mode.build") },
              { value: "ask", label: t("ai.mode.ask") },
            ]}
            onChange={(next) => ai.set({ mode: next === "ask" ? "ask" : "build" })}
          />
        )}
        {busy ? (
          <button
            type="button"
            className="ai-send"
            aria-label={t("ai.stop")}
            title={t("ai.stop")}
            onClick={stop}
            data-testid="ai-stop"
          >
            <Square size={12} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className="ai-send"
            aria-label={t("ai.send")}
            title={t("ai.send")}
            disabled={draft.trim() === "" && pictures.length === 0 && mentions.length === 0}
            onClick={() => void send()}
            data-testid="ai-send"
          >
            <ArrowUp size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

/** What is selected goes along with every message: said, so nobody has to wonder. */
function SelectedChip() {
  const selection = useUi((s) => s.selection);
  const mentions = useAi((s) => s.mentions);
  const id = selection[0];
  const label = useDoc((doc) =>
    id && doc.nodes[id]?.parentId != null ? (nodeMention(doc, id)?.label ?? "") : "",
  );
  if (
    !id ||
    label === "" ||
    mentions.some((each) => sameMention(each, { kind: "node", id, label }))
  )
    return null;
  return (
    <span className="ai-selected" data-testid="ai-selected">
      {t("ai.selected", {
        name: selection.length > 1 ? `${label} +${selection.length - 1}` : label,
      })}
    </span>
  );
}

export function AiPanel() {
  const { status, messages, busy, setup, agent, drag } = useAi((s) => ({
    status: s.status,
    messages: s.messages,
    busy: s.busy,
    setup: s.setup,
    agent: s.agent,
    drag: s.drag,
  }));
  const connection = useUi((s) => s.connection);
  const [filesOver, setFilesOver] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the Engine is back
  useEffect(() => {
    void loadAi();
  }, [connection]);
  // Follow the reply as it is written, unless someone scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on every new word
  useEffect(() => {
    const element = list.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  if (!hasEngine())
    return (
      <div className="ai-panel" data-ai-drop data-testid="ai-panel">
        <p className="ai-note">{t("ai.noEngine")}</p>
      </div>
    );
  const setting = status !== null && (setup || (!status.ready && agent === null));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a place to drop files; the button does the same
    <div
      className="ai-panel"
      data-ai-drop
      data-over={drag?.over || filesOver || undefined}
      data-testid="ai-panel"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setFilesOver(true);
      }}
      onDragLeave={() => setFilesOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setFilesOver(false);
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <div className="ai-head">
        <Agents />
        <span className="topbar-spacer" />
        <IconButton label={t("ai.new")} size="sm" onClick={newChat} data-testid="ai-new">
          <MessageSquarePlus size={14} />
        </IconButton>
        {status?.canConfigure && (
          <IconButton
            label={t("ai.settings")}
            size="sm"
            active={setup}
            onClick={() => ai.set({ setup: !setup })}
            data-testid="ai-settings"
          >
            <Settings2 size={14} />
          </IconButton>
        )}
      </div>
      {setting ? (
        status.canConfigure ? (
          <Setup />
        ) : (
          <p className="ai-note">{t("ai.notReady")}</p>
        )
      ) : (
        <>
          <div
            className="ai-list ui-scroll"
            ref={list}
            aria-live="polite"
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
              pinned.current = scrollHeight - scrollTop - clientHeight < 40;
            }}
          >
            {messages.length === 0 && (
              <div className="ai-empty">
                <Sparkles size={20} />
                <h3>{t("ai.empty.title")}</h3>
                <p>{t("ai.empty.text")}</p>
                {IDEAS.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    onClick={() =>
                      ai.set({ draft: t(`ai.idea.${idea}.text`), focus: ai.get().focus + 1 })
                    }
                  >
                    {t(`ai.idea.${idea}`)}
                  </button>
                ))}
              </div>
            )}
            {messages.map((message, i) => (
              <Turn
                key={message.id}
                message={message}
                live={busy && i === messages.length - 1 && message.role === "assistant"}
              />
            ))}
          </div>
          <Questions />
          <HeldCode />
          <Composer />
        </>
      )}
      {(drag || filesOver) && <div className="ai-dropzone">{t("ai.drop")}</div>}
    </div>
  );
}

/** What follows the pointer from the page to the chat. */
export function AiDragGhost() {
  const drag = useAi((s) => s.drag);
  if (!drag) return null;
  return (
    <div
      className="add-ghost"
      style={{ transform: `translate(${drag.x + 14}px, ${drag.y + 16}px)` }}
    >
      {drag.label}
    </div>
  );
}
