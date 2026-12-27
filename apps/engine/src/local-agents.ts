import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AiError, type ChatEvent, type Picture, startLabel } from "@pagestead/ai";
import { createMcpHttpHandler, type McpHost } from "@pagestead/mcp";

/**
 * The coding agents a person already has on this computer, in the Studio's chat. The Engine
 * starts the agent as a program and speaks the Agent Client Protocol with it (JSON-RPC, one
 * message a line); the agent works on the site through an MCP address made for this chat.
 *
 * Only where the Engine runs for the person who sits in front of it (`pagestead dev`): it starts
 * programs with their account and their sign-in. The agent is told of no files and no
 * terminal; when it wants to use its own, the person is asked in the chat.
 */
export interface LocalAgent {
  id: string;
  name: string;
  command: string[];
  /** What to do when it says that nobody is signed in. */
  signIn: string;
}

const START_MS = 120_000;
const CANCEL_MS = 4000;
const IDLE_MS = 10 * 60_000;
const AUTH_REQUIRED = -32000;
/** How the agent knows the site's tools; also how its calls to them are told from others. */
const SERVER = "cms-site";
export const AGENT_MCP_PATH = "/_agent/mcp";

/**
 * The agents found on this computer; nothing is offered that is not installed. Any other one
 * that speaks the protocol is named with `CMS_AGENT_COMMAND` (and `CMS_AGENT_NAME`).
 */
export function findLocalAgents(
  which: (name: string) => string | null = (name) => Bun.which(name),
  env: Record<string, string | undefined> = {},
): LocalAgent[] {
  // Two of them speak the protocol through an adapter that npm fetches.
  const npx = which("npx") ? (process.platform === "win32" ? ["cmd", "/c", "npx"] : ["npx"]) : null;
  const run = (name: string) =>
    process.platform === "win32" ? ["cmd", "/c", name] : [which(name) ?? name];
  const agents: LocalAgent[] = [];
  if (npx && which("claude"))
    agents.push({
      id: "claude",
      name: "Claude Code",
      command: [...npx, "-y", "@agentclientprotocol/claude-agent-acp"],
      signIn: "Run `claude` in a terminal and sign in there",
    });
  if (npx && which("codex"))
    agents.push({
      id: "codex",
      name: "Codex",
      command: [...npx, "-y", "@agentclientprotocol/codex-acp"],
      signIn: "Run `codex` in a terminal and sign in there",
    });
  if (which("gemini"))
    agents.push({
      id: "gemini",
      name: "Gemini CLI",
      command: [...run("gemini"), "--acp"],
      signIn: "Run `gemini` in a terminal and sign in there",
    });
  if (which("opencode"))
    agents.push({
      id: "opencode",
      name: "OpenCode",
      command: [...run("opencode"), "acp"],
      signIn: "Run `opencode auth login` in a terminal",
    });
  const own = env.CMS_AGENT_COMMAND?.trim();
  if (own) {
    const command = own.startsWith("[") ? (JSON.parse(own) as unknown) : own.split(/\s+/);
    if (!Array.isArray(command) || !command.every((part) => typeof part === "string"))
      throw new Error("CMS_AGENT_COMMAND must be a command, or a JSON list of its parts");
    const name = env.CMS_AGENT_NAME?.trim() || "My agent";
    agents.push({ id: "own", name, command, signIn: "Sign in with its own program" });
  }
  return agents;
}

export interface AgentQuestion {
  type: "question";
  id: string;
  title: string;
  options: { id: string; name: string; kind: string }[];
}
export type AgentEvent = ChatEvent | AgentQuestion;

export interface AgentTurn {
  agent: string;
  /** The conversation: the same agent goes on with it for as long as it runs. */
  chat: string;
  /** Who asks. One person's agent never answers another. */
  person: string;
  /** The site, as this person's agent may work on it. */
  host: McpHost;
  dir: string;
  /** Address of this Engine on this machine. */
  url: string;
  /** What to say now; `opening` is put before it when the agent does not know the chat yet. */
  text: string;
  opening: string;
  images: readonly Picture[];
  signal: AbortSignal;
}

type Json = Record<string, any>;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Events from callbacks, read as a sequence. */
class Mailbox<T> {
  private readonly items: T[] = [];
  private wake: (() => void) | undefined;
  private ended = false;
  put(item: T): void {
    this.items.push(item);
    this.wake?.();
  }
  end(): void {
    this.ended = true;
    this.wake?.();
  }
  async *read(): AsyncGenerator<T> {
    for (;;) {
      while (this.items.length > 0) yield this.items.shift()!;
      if (this.ended) return;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

class Running {
  private next = 1;
  private readonly waiting = new Map<
    number,
    { resolve(value: Json): void; reject(error: Error): void }
  >();
  private readonly child: Bun.Subprocess<"pipe", "pipe", "ignore">;
  readonly token = randomBytes(32).toString("base64url");
  session = "";
  canSee = false;
  /** What the agent is doing for whom right now. */
  turn: { host: McpHost; events: Mailbox<AgentEvent>; steps: Map<string, string> } | undefined;
  readonly questions = new Map<string, (option: string | null) => void>();
  idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly agent: LocalAgent,
    readonly chat: string,
    readonly person: string,
    cwd: string,
    private readonly onGone: () => void,
  ) {
    // The Engine's own keys are not the agent's business.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith("CMS_")),
    );
    this.child = Bun.spawn(agent.command, {
      cwd,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
    });
    void this.listen();
  }

  private async listen(): Promise<void> {
    const decoder = new TextDecoder();
    let rest = "";
    try {
      for await (const chunk of this.child.stdout) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          let message: Json;
          try {
            message = JSON.parse(line) as Json;
          } catch {
            // npm says things of its own on the same pipe.
            continue;
          }
          this.receive(message);
        }
      }
    } catch {
      // The pipe broke with the program.
    }
    this.gone();
  }

  private gone(): void {
    for (const { reject } of this.waiting.values())
      reject(new AiError(`${this.agent.name} stopped.`));
    this.waiting.clear();
    this.onGone();
  }

  private write(message: Json): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    this.child.stdin.flush();
  }

  request(method: string, params: Json): Promise<Json> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  private receive(message: Json): void {
    if (message.method === undefined) {
      const call = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error)
        call?.reject(new RpcError(message.error.code, String(message.error.message)));
      else call?.resolve(message.result ?? {});
      return;
    }
    if (message.method === "session/update") this.update(message.params?.update ?? {});
    else if (message.method === "session/request_permission")
      void this.permission(message.params ?? {}).then((outcome) =>
        this.write({ id: message.id, result: { outcome } }),
      );
    else if (message.id !== undefined)
      this.write({ id: message.id, error: { code: -32601, message: "not offered" } });
  }

  private update(update: Json): void {
    const { turn } = this;
    if (!turn) return;
    if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text")
      turn.events.put({ type: "text", delta: String(update.content.text) });
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
    const id = String(update.toolCallId);
    const said = update.title ?? update.name;
    if (said) turn.steps.set(id, labelFor(String(said)));
    const label = turn.steps.get(id) ?? "Working";
    const status =
      update.status === "completed" ? "done" : update.status === "failed" ? "error" : "running";
    turn.events.put({ type: "tool", id, name: String(update.name ?? ""), label, status });
  }

  private async permission(params: Json): Promise<Json> {
    const options = (Array.isArray(params.options) ? params.options : []) as Json[];
    const { turn } = this;
    const call = (params.toolCall ?? {}) as Json;
    const cancelled = { outcome: "cancelled" };
    if (!turn) return cancelled;
    // The site's own tools were given to it for this, with the rights of the person asking.
    if (isSiteTool(call)) {
      const yes =
        options.find(({ kind }) => kind === "allow_always") ??
        options.find(({ kind }) => kind === "allow_once");
      if (yes) return { outcome: "selected", optionId: yes.optionId };
    }
    const id = randomBytes(8).toString("hex");
    const answer = await new Promise<string | null>((resolve) => {
      this.questions.set(id, resolve);
      turn.events.put({
        type: "question",
        id,
        title: String(call.title ?? turn.steps.get(String(call.toolCallId)) ?? "Use another tool"),
        options: options.map(({ optionId, name, kind }) => ({
          id: String(optionId),
          name: String(name),
          kind: String(kind),
        })),
      });
    });
    this.questions.delete(id);
    return answer !== null && options.some(({ optionId }) => optionId === answer)
      ? { outcome: "selected", optionId: answer }
      : cancelled;
  }

  cancel(): void {
    for (const answer of [...this.questions.values()]) answer(null);
    this.write({ method: "session/cancel", params: { sessionId: this.session } });
  }

  stop(): void {
    clearTimeout(this.idle);
    try {
      this.child.stdin.end();
    } catch {
      // Closed already.
    }
    // Started through npx it is a tree of programs, and Windows ends only the one named.
    if (process.platform === "win32" && this.child.exitCode === null)
      Bun.spawnSync(["taskkill", "/pid", String(this.child.pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
        windowsHide: true,
      });
    else this.child.kill();
  }
}

const TOOL = new RegExp(`(?:mcp__)?${SERVER}(?:__|[./: -]+)([a-z_]+)`);

function labelFor(title: string): string {
  const name = TOOL.exec(title)?.[1];
  return name ? startLabel(name) : title.slice(0, 80);
}

/** A command it wants to run may mention the site's tools; that does not make it one. */
function isSiteTool(call: Json): boolean {
  if (["execute", "edit", "delete", "move", "fetch"].includes(call.kind)) return false;
  const names = [call.name, call.title].filter((each) => typeof each === "string");
  return names.some((each) => new RegExp(`^${TOOL.source}`).test(each));
}

const late = <T>(work: Promise<T>, ms: number, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AiError(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

export class LocalAgents {
  private readonly running = new Set<Running>();

  constructor(private readonly agents: readonly LocalAgent[] = findLocalAgents()) {}

  list(): { id: string; name: string }[] {
    return this.agents.map(({ id, name }) => ({ id, name }));
  }

  /** Answer a question an agent put to the person who started it. */
  answer(person: string, id: string, option: string | null): boolean {
    for (const run of this.running) {
      const question = run.person === person ? run.questions.get(id) : undefined;
      if (!question) continue;
      question(option);
      return true;
    }
    return false;
  }

  /** The site's tools for the agent that carries the token of its chat. */
  async handle(request: Request): Promise<Response> {
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const run = [...this.running].find((each) => each.token === token);
    if (!run) return new Response("unknown agent\n", { status: 401 });
    return createMcpHttpHandler(() => {
      // Between two messages nobody asked it for anything.
      if (!run.turn) throw new Error("the person has not asked for anything");
      return run.turn.host;
    })(request);
  }

  private async start(turn: AgentTurn, begin: (run: Running) => void): Promise<Running> {
    const agent = this.agents.find(({ id }) => id === turn.agent);
    if (!agent) throw new AiError("This agent is not on this computer.");
    // An empty folder: what the agent does to files by habit happens there.
    const cwd = join(turn.dir, ".cms", "agent");
    await mkdir(cwd, { recursive: true });
    const run: Running = new Running(agent, turn.chat, turn.person, cwd, () =>
      this.running.delete(run),
    );
    this.running.add(run);
    begin(run);
    try {
      const { agentCapabilities = {} } = await late(
        run.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: "pagestead", version: "0.1.0" },
        }),
        START_MS,
        `${agent.name} did not start in time.`,
      );
      if (!agentCapabilities.mcpCapabilities?.http)
        throw new AiError(
          `This version of ${agent.name} cannot use the site's tools. Update it and try again.`,
        );
      run.canSee = agentCapabilities.promptCapabilities?.image === true;
      const headers = [{ name: "Authorization", value: `Bearer ${run.token}` }];
      const { sessionId } = await late(
        run.request("session/new", {
          cwd,
          mcpServers: [
            { type: "http", name: SERVER, url: `${turn.url}${AGENT_MCP_PATH}`, headers },
          ],
        }),
        START_MS,
        `${agent.name} did not get ready in time.`,
      );
      run.session = String(sessionId);
      return run;
    } catch (error) {
      run.stop();
      if (error instanceof RpcError && error.code === AUTH_REQUIRED)
        throw new AiError(
          `${agent.name} is not signed in on this computer. ${agent.signIn}, then try again.`,
        );
      throw error instanceof RpcError
        ? new AiError(`${agent.name} could not start: ${error.message}`)
        : error;
    }
  }

  /** One message to an agent and everything it does about it. */
  async *chat(turn: AgentTurn): AsyncGenerator<AgentEvent, undefined> {
    let run = [...this.running].find(
      (each) =>
        each.chat === turn.chat &&
        each.person === turn.person &&
        each.agent.id === turn.agent &&
        each.session !== "",
    );
    const events = new Mailbox<AgentEvent>();
    const steps = new Map<string, string>();
    const known = run !== undefined;
    // One program for a person: another chat ends the one before.
    if (!run)
      for (const other of [...this.running])
        if (other.person === turn.person && !other.turn) other.stop();
    if (run?.turn) throw new AiError(`${run.agent.name} is still working on the last message.`);
    // It asks for the site's tools while it gets ready, so it has the site from the start.
    const begin = (started: Running) => {
      started.turn = { host: turn.host, events, steps };
    };
    if (!run) {
      let starting: Running | undefined;
      const giveUp = () => starting?.stop();
      turn.signal.addEventListener("abort", giveUp, { once: true });
      run = await this.start(turn, (started) => {
        starting = started;
        begin(started);
      }).finally(() => turn.signal.removeEventListener("abort", giveUp));
    }
    turn.signal.throwIfAborted();
    const active = run;
    clearTimeout(active.idle);
    begin(active);

    let failure: unknown;
    const prompt = active
      .request("session/prompt", {
        sessionId: active.session,
        prompt: [
          { type: "text", text: known ? turn.text : `${turn.opening}\n\n${turn.text}` },
          ...(active.canSee
            ? turn.images.map(({ mediaType, data }) => ({
                type: "image",
                mimeType: mediaType,
                data,
              }))
            : []),
        ],
      })
      .then(
        ({ stopReason }) => {
          if (stopReason === "refusal")
            failure = new AiError(`${active.agent.name} declined this request.`);
        },
        (error: unknown) => {
          failure =
            error instanceof RpcError && error.code === AUTH_REQUIRED
              ? new AiError(
                  `${active.agent.name} is not signed in on this computer. ${active.agent.signIn}, then try again.`,
                )
              : error instanceof RpcError
                ? new AiError(`${active.agent.name}: ${error.message}`)
                : error;
        },
      )
      .finally(() => events.end());
    let forced: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      active.cancel();
      forced = setTimeout(() => active.stop(), CANCEL_MS);
      void prompt.finally(() => clearTimeout(forced));
      events.end();
    };
    turn.signal.addEventListener("abort", onAbort, { once: true });
    try {
      yield* events.read();
      turn.signal.throwIfAborted();
      if (failure) throw failure;
      return undefined;
    } finally {
      turn.signal.removeEventListener("abort", onAbort);
      // After a stop the agent is only free again when it has said so.
      void prompt.finally(() => {
        active.turn = undefined;
        active.idle = setTimeout(() => active.stop(), IDLE_MS);
        active.idle.unref?.();
      });
    }
  }

  close(): void {
    for (const run of this.running) run.stop();
    this.running.clear();
  }
}
