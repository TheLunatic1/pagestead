import { nodeLabel } from "@pagestead/canvas-protocol";
import { scopeRootId } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { can } from "../access/access.ts";
import { api, engineSite, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { getDoc, notify, ui } from "../session.ts";
import { createStore, useSelector } from "../store.ts";
import { sseEvents } from "./sse.ts";

export interface AiProvider {
  id: string;
  name: string;
  needsKey: boolean;
  hasKey: boolean;
  local: boolean;
  baseUrl: string | null;
  defaultModel: string | null;
  keyUrl: string | null;
}

export interface AiStatus {
  ready: boolean;
  provider: string | null;
  model: string | null;
  canConfigure: boolean;
  providers: AiProvider[];
  /** Coding agents installed on the computer the Engine runs on, for its owner. */
  agents: { id: string; name: string }[];
}

/** Something an agent wants to do beyond the site, which only the person can allow. */
export interface Question {
  id: string;
  title: string;
  options: { id: string; name: string; kind: string }[];
}

/** Something of the site a message is about. */
export interface Mention {
  kind: "node" | "page" | "image" | "component" | "collection" | "token" | "file";
  id?: string;
  url?: string;
  label: string;
  text?: string;
}

export interface Picture {
  name: string;
  mediaType: string;
  data: string;
}

export interface Step {
  id: string;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
}

export interface Message {
  id: number;
  role: "user" | "assistant";
  text: string;
  mentions?: Mention[];
  pictures?: number;
  steps?: Step[];
  /** What to give back to take the changes of this reply away. */
  change?: string | null;
  undone?: boolean;
  error?: string;
}

interface AiState {
  status: AiStatus | null;
  messages: readonly Message[];
  draft: string;
  mentions: readonly Mention[];
  pictures: readonly Picture[];
  mode: "build" | "ask";
  busy: boolean;
  setup: boolean;
  /** The agent on this computer that answers, or null for the connected provider. */
  agent: string | null;
  questions: readonly Question[];
  /** Something is being dragged that can be dropped in the chat; `over`: it is above it. */
  drag: { label: string; x: number; y: number; over: boolean } | null;
  /** Counts up to ask for the text field to be focused. */
  focus: number;
}

export const ai = createStore<AiState>({
  status: null,
  messages: [],
  draft: "",
  mentions: [],
  pictures: [],
  mode: "build",
  busy: false,
  setup: false,
  agent: null,
  questions: [],
  drag: null,
  focus: 0,
});

const subscribe = (listener: () => void) => ai.subscribe(listener);
export const useAi = <R>(selector: (state: AiState) => R): R =>
  useSelector(subscribe, ai.get, selector);

const MAX_KEPT = 60;
const storeKey = () => `cms.ai.${engineSite() ?? "demo"}`;
let loadedFor: string | null = null;
let counter = Date.now();
let running: AbortController | null = null;
/** Names the conversation for an agent, which remembers it by itself. */
let chatId: string = crypto.randomUUID();
const agentKey = "cms.ai.agent";

function keep(): void {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(ai.get().messages.slice(-MAX_KEPT)));
  } catch {
    // A chat that cannot be kept lasts for this visit.
  }
}

export async function loadAi(): Promise<void> {
  if (!hasEngine()) return;
  if (loadedFor !== storeKey()) {
    loadedFor = storeKey();
    let messages: Message[] = [];
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storeKey()) ?? "[]");
      if (Array.isArray(saved)) messages = saved as Message[];
    } catch {
      // Unreadable: start with an empty chat.
    }
    ai.set({ messages });
  }
  try {
    const status = await api<AiStatus>("GET", "ai");
    const chosen = localStorage.getItem(agentKey);
    ai.set({
      status,
      agent: status.agents.some((each) => each.id === chosen) ? chosen : null,
    });
  } catch (error) {
    notify(errorText(error), "error");
  }
}

export function chooseAgent(agent: string | null): void {
  if (ai.get().busy) return;
  ai.set({ agent, setup: agent === null && !ai.get().status?.ready });
  chatId = crypto.randomUUID();
  if (agent === null) localStorage.removeItem(agentKey);
  else localStorage.setItem(agentKey, agent);
}

export async function answerQuestion(id: string, option: string | null): Promise<void> {
  ai.set({ questions: ai.get().questions.filter((each) => each.id !== id) });
  try {
    await api("POST", "ai/answer", { id, option });
  } catch (error) {
    notify(errorText(error), "error");
  }
}

export async function saveAi(settings: {
  provider: string;
  model?: string;
  key?: string;
  baseUrl?: string;
}): Promise<boolean> {
  try {
    const status = await api<AiStatus>("PUT", "ai/settings", settings);
    ai.set({ status: { ...status, agents: ai.get().status?.agents ?? [] }, setup: !status.ready });
    if (status.ready) chooseAgent(null);
    if (status.ready) {
      const name = status.providers.find((each) => each.id === status.provider)?.name ?? "";
      notify(t("ai.setup.saved", { name }), "success");
    }
    return status.ready;
  } catch (error) {
    notify(errorText(error), "error");
    return false;
  }
}

export const listModels = (provider: string) =>
  api<{ models: { id: string; name?: string }[] }>(
    "GET",
    `ai/models?provider=${encodeURIComponent(provider)}`,
  ).then((answer) => answer.models);

export const sameMention = (a: Mention, b: Mention) =>
  a.kind === b.kind && a.id === b.id && a.url === b.url && a.label === b.label;

export function addMentions(mentions: readonly Mention[]): void {
  const now = ai.get().mentions;
  const fresh = mentions.filter((each) => !now.some((other) => sameMention(each, other)));
  ai.set({ mentions: [...now, ...fresh].slice(0, 20), focus: ai.get().focus + 1 });
}

export function removeMention(mention: Mention): void {
  ai.set({ mentions: ai.get().mentions.filter((each) => !sameMention(each, mention)) });
}

/** What a person would call an element: its kind, and the first words in it. */
export function nodeMention(doc: Document, id: string): Mention | null {
  const node = doc.nodes[id];
  if (!node) return null;
  const words: string[] = [];
  const walk = (at: string) => {
    for (const each of Object.values(doc.nodes)) {
      if (words.join(" ").length > 40) return;
      if (each.parentId !== at) continue;
      if (each.kind === "text") words.push((each.text ?? "").trim());
      else walk(each.id);
    }
  };
  walk(id);
  const text = words.join(" ").replace(/\s+/g, " ").trim();
  const short = text.length > 28 ? `${text.slice(0, 27)}…` : text;
  const label = nodeLabel(doc, id);
  return {
    kind: "node",
    id,
    label: short ? `${label} “${short}”` : label,
    ...(node.tag === "img" && typeof node.props.src === "string" && node.props.src.startsWith("/")
      ? { url: node.props.src }
      : {}),
  };
}

export function mentionNodes(ids: readonly string[]): void {
  const doc = getDoc();
  addMentions(ids.flatMap((id) => nodeMention(doc, id) ?? []));
}

export function newChat(): void {
  stop();
  chatId = crypto.randomUUID();
  ai.set({ messages: [], mentions: [], pictures: [], focus: ai.get().focus + 1 });
  keep();
}

export function stop(): void {
  running?.abort();
}

function change(id: number, update: (message: Message) => Message): void {
  ai.set({ messages: ai.get().messages.map((each) => (each.id === id ? update(each) : each)) });
}

type ChatEvent =
  | { type: "text"; delta: string }
  | {
      type: "tool";
      id: string;
      name: string;
      label: string;
      status: Step["status"];
      detail?: string;
    }
  | ({ type: "question" } & Question)
  | { type: "done"; change: string | null }
  | { type: "error"; message: string };

const withStep = (steps: readonly Step[] = [], step: Step): Step[] =>
  steps.some((each) => each.id === step.id)
    ? steps.map((each) => (each.id === step.id ? { ...each, ...step } : each))
    : [...steps, step];

/** The words of a message with what it was about, for the turns that follow it. */
const asSent = (message: Message) => ({
  role: message.role,
  text: message.mentions?.length
    ? `${message.text}\n\n(About: ${message.mentions
        .map((each) => `${each.label}${each.id ? ` [${each.kind} ${each.id}]` : ""}`)
        .join("; ")})`
    : message.text,
});

export async function send(): Promise<void> {
  const state = ai.get();
  const site = engineSite();
  const given = state.pictures.length > 0 || state.mentions.length > 0;
  const text = state.draft.trim() || (given ? t("ai.look") : "");
  if (state.busy || site === null || text === "") return;
  const asked: Message = {
    id: ++counter,
    role: "user",
    text,
    // What a file says goes with this message only: kept, a few of them would fill the storage.
    ...(state.mentions.length > 0
      ? { mentions: state.mentions.map(({ text: _, ...each }) => each) }
      : {}),
    ...(state.pictures.length > 0 ? { pictures: state.pictures.length } : {}),
  };
  const reply: Message = { id: ++counter, role: "assistant", text: "", steps: [] };
  const history = [...state.messages, asked].filter((each) => each.text !== "");
  ai.set({
    messages: [...state.messages, asked, reply],
    draft: "",
    mentions: [],
    pictures: [],
    busy: true,
  });
  const { pageId, breakpointId, selection } = ui.get();
  const abort = new AbortController();
  running = abort;
  /** The name of this reply's changes, known from the start: a stopped reply never says `done`. */
  let offered: string | null = null;
  try {
    const response = await fetch(`/_api/ai/chat?site=${encodeURIComponent(site)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      signal: abort.signal,
      body: JSON.stringify({
        messages: history.slice(-MAX_KEPT).map(asSent),
        context: {
          pageId,
          breakpointId,
          selection: [...selection],
          mentions: state.mentions,
          images: state.pictures.map(({ mediaType, data }) => ({ mediaType, data })),
        },
        mode: can("content.write") ? state.mode : "ask",
        ...(state.agent ? { agent: { id: state.agent, chat: chatId } } : {}),
      }),
    });
    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(body?.error?.message ?? t("error.http", { status: response.status }));
    }
    offered = response.headers.get("X-AI-Change");
    let ended = false;
    for await (const data of sseEvents(response.body)) {
      const event = JSON.parse(data) as ChatEvent;
      if (event.type === "text")
        change(reply.id, (each) => ({ ...each, text: each.text + event.delta }));
      else if (event.type === "tool") {
        const { id, label, status, detail } = event;
        change(reply.id, (each) => ({
          ...each,
          // Words said before a step and after it are two paragraphs.
          text: each.text && !/\n\n$/.test(each.text) ? `${each.text}\n\n` : each.text,
          steps: withStep(each.steps, { id, label, status, ...(detail ? { detail } : {}) }),
        }));
      } else if (event.type === "question") {
        const { id, title, options } = event;
        ai.set({ questions: [...ai.get().questions, { id, title, options }] });
      } else if (event.type === "done") {
        ended = true;
        change(reply.id, (each) => ({ ...each, change: event.change }));
      } else change(reply.id, (each) => ({ ...each, error: event.message }));
    }
    if (!ended && !ai.get().messages.some((each) => each.id === reply.id && each.error))
      change(reply.id, (each) => ({ ...each, error: t("error.offline") }));
  } catch (error) {
    change(reply.id, (each) => ({
      ...each,
      error: abort.signal.aborted ? t("ai.stopped") : errorText(error),
      ...(offered && (each.steps ?? []).some((step) => step.status === "done")
        ? { change: offered }
        : {}),
    }));
  } finally {
    change(reply.id, (each) => ({
      ...each,
      text: each.text.trimEnd(),
      // Nothing goes on after the reply has ended.
      steps: (each.steps ?? []).map((step) =>
        step.status === "running" ? { ...step, status: "error" as const } : step,
      ),
    }));
    if (running === abort) running = null;
    ai.set({ busy: false, questions: [] });
    keep();
  }
}

export async function undoReply(message: Message): Promise<void> {
  if (!message.change) return;
  try {
    await api("POST", "ai/undo", { change: message.change });
    change(message.id, (each) => ({ ...each, undone: true }));
    keep();
  } catch (error) {
    notify(errorText(error), "error");
  }
}

const READABLE = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_PICTURE = 5 * 1024 * 1024;

const TEXT_FILE = /\.(txt|md|markdown|html?|css|csv|tsv|json|ya?ml|xml|rtf)$/i;
const MAX_TEXT = 100_000;

/** Pictures to look at, and documents to read. */
export async function addFiles(files: Iterable<File>): Promise<void> {
  for (const file of files) {
    if (file.type.startsWith("text/") || TEXT_FILE.test(file.name)) {
      const text = await file.text();
      if (text.length > MAX_TEXT) notify(t("ai.file.long", { name: file.name }), "error");
      addMentions([{ kind: "file", label: file.name, text: text.slice(0, MAX_TEXT) }]);
      continue;
    }
    if (!READABLE.includes(file.type) || file.size > MAX_PICTURE) {
      notify(t("ai.image.bad", { name: file.name }), "error");
      continue;
    }
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const data = url.slice(url.indexOf(",") + 1);
    ai.set({
      pictures: [...ai.get().pictures, { name: file.name, mediaType: file.type, data }].slice(0, 6),
      focus: ai.get().focus + 1,
    });
  }
}

/** Whether a point of the window is above the chat. */
export const overAi = (x: number, y: number): boolean =>
  document.elementFromPoint(x, y)?.closest("[data-ai-drop]") != null;

/** Everything the site has that a message can be about, for the list behind "@". */
export function mentionables(doc: Document, pageId: string): Mention[] {
  const out: Mention[] = Object.values(doc.pages).map((page) => ({
    kind: "page",
    id: page.id,
    label: page.title || page.path,
  }));
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "text" || node.kind === "comment" || node.parentId === null) continue;
    if (scopeRootId(doc, node.id) !== pageId) continue;
    const mention = nodeMention(doc, node.id);
    if (mention) out.push(mention);
    if (out.length > 400) break;
  }
  for (const each of Object.values(doc.components))
    out.push({ kind: "component", id: each.id, label: each.name });
  for (const each of Object.values(doc.collections))
    out.push({ kind: "collection", id: each.id, label: each.name });
  for (const each of Object.values(doc.tokens))
    out.push({ kind: "token", id: each.id, label: `--${each.name}` });
  return out;
}
