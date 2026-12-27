import type { Document } from "@pagestead/schema";
import { withoutThinking } from "./anthropic.ts";
import { wait } from "./http.ts";
import { labelOf, startLabel } from "./labels.ts";
import type { AiTool, ToolOutcome } from "./tools.ts";
import {
  type Adapter,
  AiError,
  type Message,
  type ToolAnswer,
  type Turn,
  type Usage,
} from "./types.ts";

export type ChatEvent =
  | { type: "text"; delta: string }
  | {
      type: "tool";
      id: string;
      name: string;
      label: string;
      status: "running" | "done" | "error";
      detail?: string;
    };

export interface ChatRun {
  adapter: Adapter;
  model: string;
  system: string;
  tools: readonly AiTool[];
  /** The conversation so far; the last one is what the person asks now. */
  messages: Message[];
  getDoc(): Document;
  signal: AbortSignal;
  maxSteps?: number;
  /** Most characters of one tool result. */
  maxResult?: number;
  /** Most characters of the conversation before old tool results are dropped from it. */
  maxHistory?: number;
  /** Waits before a turn that broke off is asked for again, in milliseconds. */
  retryMs?: readonly number[];
}

export const MAX_STEPS = 60;
const MAX_RESULT = 40_000;
const MAX_HISTORY = 600_000;
const MAX_CONTINUES = 2;

/** The start and the end of a long text: results open with what matters and close with notes. */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.8);
  const left = text.length - limit;
  return `${text.slice(0, head)}\n[… ${left} characters left out: ask for a smaller part …]\n${text.slice(text.length - (limit - head))}`;
}

const sizeOf = (message: Message): number =>
  message.role === "tool"
    ? message.answers.reduce((sum, answer) => sum + answer.text.length, 0)
    : message.role === "assistant"
      ? message.text.length + JSON.stringify(message.calls).length
      : message.text.length;

const DROPPED = "[This result was dropped to save space. Call the tool again if you need it.]";

/**
 * Keep a long piece of work within what the model can read: old tool results go first. In one
 * sweep down to half, not a little at every step, because each edit of the conversation makes
 * the provider read all of it again.
 */
export function shorten(messages: Message[], limit: number): Message[] {
  let size = messages.reduce((sum, message) => sum + sizeOf(message), 0);
  if (size <= limit) return messages;
  const results = messages.filter((message) => message.role === "tool");
  const kept = new Set<Message>(results.slice(-2));
  return messages.map((message): Message => {
    // Signed reasoning is only valid after exactly the conversation it was written in.
    if (message.role === "assistant") return { ...message, raw: withoutThinking(message.raw) };
    if (message.role !== "tool" || kept.has(message) || size <= limit / 2) return message;
    const before = sizeOf(message);
    const next: Message = {
      role: "tool",
      answers: message.answers.map((answer) =>
        answer.text.length > 400 || answer.images
          ? { ...answer, text: DROPPED, images: undefined }
          : answer,
      ),
    };
    size -= before - sizeOf(next);
    return next;
  });
}

const firstLine = (text: string) =>
  text
    .replace(/^\[[a-z_]+\]\s*/, "")
    .split("\n", 1)[0]!
    .slice(0, 200);

/** Let the model work until it has nothing left to call. Throws `AiError`, or the abort reason. */
export async function* runChat(run: ChatRun): AsyncGenerator<ChatEvent, Usage> {
  const { adapter, model, system, getDoc, signal } = run;
  const maxSteps = run.maxSteps ?? MAX_STEPS;
  const retryMs = run.retryMs ?? [2_000, 8_000];
  const tools = new Map(run.tools.map((tool) => [tool.name, tool]));
  const specs = run.tools.map(({ name, description, schema }) => ({ name, description, schema }));
  const usage: Usage = { input: 0, output: 0 };
  let messages = [...run.messages];
  let spoken = "";
  let continued = 0;

  for (let step = 0; step < maxSteps; step++) {
    messages = shorten(messages, run.maxHistory ?? MAX_HISTORY);

    let turn: Turn | undefined;
    for (let attempt = 0; !turn; attempt++) {
      signal.throwIfAborted();
      const started = new Map<string, string>();
      let shown = false;
      try {
        const writing = adapter.turn({ model, system, tools: specs, messages }, signal);
        let next = await writing.next();
        for (; !next.done; next = await writing.next()) {
          const event = next.value;
          if (event.type === "call") {
            started.set(event.id, event.name);
            const label = startLabel(event.name);
            yield { type: "tool", id: event.id, name: event.name, label, status: "running" };
          } else if (event.delta !== "") {
            // What it says after a step is a new paragraph of the same answer.
            const gap = !shown && spoken !== "" && !spoken.endsWith("\n") ? "\n\n" : "";
            shown = true;
            spoken += gap + event.delta;
            yield { type: "text", delta: gap + event.delta };
          }
        }
        turn = next.value;
        for (const { id } of turn.calls) started.delete(id);
      } catch (error) {
        signal.throwIfAborted();
        for (const [id, name] of started)
          yield { type: "tool", id, name, label: startLabel(name), status: "error" };
        const pause = retryMs[attempt];
        // Words that were shown cannot be taken back, so such an answer is not started again.
        if (!(error instanceof AiError && error.retryable) || shown || pause === undefined)
          throw error;
        await wait(pause, signal);
        continue;
      }
      for (const [id, name] of started)
        yield { type: "tool", id, name, label: startLabel(name), status: "error" };
    }

    usage.input += turn.usage.input;
    usage.output += turn.usage.output;
    if (turn.stop === "refused")
      throw new AiError(
        "The model declined this request. Say it differently or try another model.",
      );
    messages.push({ role: "assistant", text: turn.text, calls: turn.calls, raw: turn.raw });

    if (turn.calls.length === 0) {
      if (turn.stop !== "length" || continued++ >= MAX_CONTINUES) return usage;
      if (turn.text === "") messages.pop();
      messages.push({ role: "user", text: "You were cut off. Go on exactly where you stopped." });
      continue;
    }

    const answers: ToolAnswer[] = [];
    for (const call of turn.calls) {
      signal.throwIfAborted();
      const { id, name } = call;
      const [doing, done] = labelOf(name, call.input, getDoc());
      const tool = tools.get(name);
      let outcome: ToolOutcome;
      if (turn.stop === "length")
        outcome = {
          isError: true,
          text: "Your answer reached its length limit, so this call was not run. Write smaller pieces, one section at a time.",
        };
      else if (call.invalid !== undefined)
        outcome = {
          isError: true,
          text: `The input was not a JSON object, so nothing was run. It began: ${JSON.stringify(call.invalid.slice(0, 300))}`,
        };
      else if (!tool)
        outcome = { isError: true, text: `There is no tool named ${JSON.stringify(name)}.` };
      else {
        yield { type: "tool", id, name, label: doing, status: "running" };
        outcome = await tool.run(call.input);
      }
      const { isError, images } = outcome;
      const text = clip(outcome.text, run.maxResult ?? MAX_RESULT);
      answers.push({ id, name, text, isError, ...(images ? { images } : {}) });
      yield isError
        ? { type: "tool", id, name, label: doing, status: "error", detail: firstLine(text) }
        : { type: "tool", id, name, label: done, status: "done" };
    }
    messages.push({ role: "tool", answers });
  }
  yield {
    type: "text",
    delta: `${spoken ? "\n\n" : ""}I stopped after ${maxSteps} steps. Say "go on" and I will continue.`,
  };
  return usage;
}

/** Turns of a conversation that fit: the newest ones, starting with something the person said. */
export function recent(
  messages: readonly { role: "user" | "assistant"; text: string }[],
  limits: { count: number; characters: number },
): { role: "user" | "assistant"; text: string }[] {
  const out: { role: "user" | "assistant"; text: string }[] = [];
  let size = 0;
  for (const { role, text } of [...messages].reverse()) {
    if (text.trim() === "") continue;
    size += text.length;
    if (out.length > 0 && (size > limits.characters || out.length >= limits.count)) break;
    const next = out[0];
    // An answer that only worked and said nothing leaves two questions in a row.
    if (next?.role === role) next.text = `${text}\n\n${next.text}`;
    else out.unshift({ role, text });
  }
  while (out[0]?.role === "assistant") out.shift();
  return out;
}
