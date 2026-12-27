import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EntryQuery } from "@pagestead/doc";
import { collectionOf, contentList } from "@pagestead/doc";
import type { JsonValue } from "@pagestead/schema";
import type { FunctionMember } from "@pagestead/sdk/functions";
import { type BundleProblem, changeHeld, heldFiles } from "../components/index.ts";
import { writeAtomic } from "../files.ts";
import type { SendMail } from "../mail.ts";
import { INSTALLED_MARK } from "../packages.ts";
import type { Site } from "../site.ts";
import {
  API_PATH,
  answers,
  bundleFunctions,
  type FunctionFile,
  functionFiles,
  hashOf,
} from "./bundle.ts";
import type { FunctionInfo } from "./core.ts";
import { isDue, parseCron } from "./cron.ts";

/**
 * Runs the site's server functions. They live in a process of their own, so that one that
 * crashes or never ends takes nothing with it, and one that reads its environment finds only
 * what it was given. What it asks of the site comes back here as a message.
 *
 * Code runs on this machine only after an admin has allowed exactly this code: files get
 * here from Git, from agents and from drafts. A server that was deployed with its code
 * (`pagestead start`) allows what it finds when it starts.
 */

const REQUEST_MS = 30_000;
const START_MS = 20_000;
const PING_MS = 2_000;
const MAX_LOG = 300;
const TOKEN_HEADER = "x-cms-functions";
const WAITING = "the server code of this site is waiting to be allowed";
export const ENV_NAME = /^(?!CMS_|BUN_|NODE_)[A-Z][A-Z0-9_]{0,63}$/;

/** In the bundle after the functions: the other end of the messages below. */
const GLUE = `
let next = 0;
const waiting = new Map();
const call = (name) => (...args) => new Promise((resolve, reject) => {
  waiting.set(++next, { resolve, reject });
  process.send({ call: next, name, args });
});
const group = (name, keys) => Object.fromEntries(keys.map((key) => [key, call(name + "." + key)]));
let set;
process.on("message", async (message) => {
  if (message.reply !== undefined) {
    const { resolve, reject } = waiting.get(message.reply) ?? {};
    waiting.delete(message.reply);
    if (message.error !== undefined) reject?.(new Error(message.error));
    else resolve?.(message.value ?? null);
  } else if (message.ping) process.send({ pong: true });
  else if (message.event) await set.event(message.event, message.data);
  else if (message.scheduled)
    await set.scheduled(message.scheduled).catch((error) => console.error(message.scheduled + " failed on schedule:", error));
  else if (message.start) {
    const { env, token } = message.start;
    const store = group("store", ["get", "set", "remove", "keys", "add"]);
    set = functions({
      env,
      content: group("content", ["list", "create", "update", "remove"]),
      email: group("email", ["send"]),
      store,
    });
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 60,
      async fetch(request) {
        if (request.headers.get("${TOKEN_HEADER}") !== token) return new Response(null, { status: 403 });
        const url = request.headers.get("${TOKEN_HEADER}-url");
        const ip = request.headers.get("${TOKEN_HEADER}-ip") || null;
        const member = JSON.parse(decodeURIComponent(request.headers.get("${TOKEN_HEADER}-member") || "null"));
        const headers = new Headers(request.headers);
        for (const name of [...headers.keys()]) if (name.startsWith("${TOKEN_HEADER}")) headers.delete(name);
        const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
        const asked = new Request(url, { method: request.method, headers, body, signal: request.signal });
        return (await set.fetch(asked, ip, member)) ?? new Response(null, { status: 404, headers: { "${TOKEN_HEADER}": "none" } });
      },
    });
    process.send({ ready: { port: server.port, functions: await set.info() } });
  }
});
process.on("disconnect", () => process.exit());
process.on("unhandledRejection", (error) => console.error("unhandled:", error));
`;

interface Allowed {
  /** File -> hash of the code that may run. */
  sources: Record<string, string>;
  by: string;
  at: string;
}

export interface LogLine {
  at: string;
  level: "info" | "error";
  text: string;
}

export interface FunctionsView {
  functions: (FunctionInfo & { file: string })[];
  problems: BundleProblem[];
  /** Files that are new or different since somebody allowed the code to run. */
  waiting: string[];
  /** Names this state of the code; allowing it needs the name. */
  state: string;
  running: boolean;
  env: { name: string; source: "studio" | "host" }[];
}

export interface FunctionsOptions {
  sendMail?: SendMail | undefined;
  /** The code came with the server: what is there at the start may run. */
  trusted?: boolean;
  /** Values the host gives to functions. They win over the ones from the Studio. */
  env?: Record<string, string>;
  /** Longest a function may take to answer. */
  requestMs?: number;
}

/** What `CMS_FUNCTION_ENV=STRIPE_KEY,OWNER_EMAIL` lets through from the server's environment. */
export function functionEnv(env: Record<string, string | undefined>): Record<string, string> {
  const names = (env.CMS_FUNCTION_ENV ?? "").split(/[\s,]+/).filter(Boolean);
  const wrong = names.find((name) => !ENV_NAME.test(name));
  if (wrong) throw new Error(`CMS_FUNCTION_ENV names ${wrong}, which functions cannot be given`);
  return Object.fromEntries(
    names.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])),
  );
}

/** Names one state of the code. */
const stateOf = (sources: Record<string, string>) =>
  createHash("sha256").update(JSON.stringify(sources)).digest("hex").slice(0, 16);

interface Process {
  child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  token: string;
  port: number;
  functions: FunctionInfo[];
  pong?: () => void;
  stopped: boolean;
}

export class Functions {
  private readonly folder: string;
  private readonly db: Database;
  private readonly unsubscribe: () => void;
  private files: FunctionFile[] = [];
  private problems: BundleProblem[] = [];
  /** The code as it is now, whether it may run or not. */
  private built: { sources: Record<string, string>; script: string } | undefined;
  private allowed: Allowed | undefined;
  private secrets: Record<string, string> = {};
  private stamp = "";
  private process: Promise<Process> | undefined;
  private info: FunctionInfo[] = [];
  private readonly lines: LogLine[] = [];
  private work: Promise<unknown> = Promise.resolve();
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private readonly clock: ReturnType<typeof setInterval>;
  private lastMinute = 0;
  private closed = false;
  readonly ready: Promise<void>;

  constructor(
    private readonly site: Site,
    private readonly options: FunctionsOptions = {},
  ) {
    this.folder = join(site.dir, ".cms", "functions");
    this.db = new Database(join(site.dir, ".cms", "functions.db"), { create: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("CREATE TABLE IF NOT EXISTS store (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.unsubscribe = site.onCodeChange(() => {
      clearTimeout(this.debounce);
      this.debounce = setTimeout(() => void this.refresh(), 80);
    });
    this.clock = setInterval(() => void this.tick(new Date()), 10_000);
    this.clock.unref?.();
    this.ready = this.start();
  }

  private async start(): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    const read = async <T>(name: string): Promise<T | undefined> => {
      const text = await readFile(join(this.folder, name), "utf8").catch(() => undefined);
      try {
        return text === undefined ? undefined : (JSON.parse(text) as T);
      } catch {
        this.log("error", `${name} cannot be read and was left out`);
        return undefined;
      }
    };
    this.allowed = await read<Allowed>("allowed.json");
    this.secrets = (await read<Record<string, string>>("secrets.json")) ?? {};
    await this.refresh();
    if (this.options.trusted) await this.trust("the deployment");
    else if (this.runnable() && this.files.length > 0) await this.running().catch(() => {});
  }

  private log(level: LogLine["level"], text: string): void {
    this.lines.push({ at: new Date().toISOString(), level, text: text.slice(0, 4000) });
    if (this.lines.length > MAX_LOG) this.lines.shift();
  }

  logs(): readonly LogLine[] {
    return this.lines;
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.work.then(work);
    this.work = done.catch(() => {});
    return done;
  }

  /** Look at the code again, and bundle it when it is not the same. */
  refresh(): Promise<void> {
    return this.inTurn(async () => {
      if (this.closed) return;
      const files = await functionFiles(this.site.dir);
      const stamp = files.length === 0 ? "none" : await this.stampOf();
      if (stamp === this.stamp) return;
      this.stamp = stamp;
      this.files = files;
      this.problems = [];
      if (files.length === 0) {
        this.built = undefined;
        this.info = [];
        this.stop();
        return;
      }
      const result = await bundleFunctions(this.site.dir, files, GLUE);
      if (!result.ok) {
        // What runs goes on running; the code that does not build is said to be broken.
        this.problems = result.problems;
        this.built = undefined;
        return;
      }
      const hash = createHash("sha256").update(result.code).digest("hex").slice(0, 16);
      const script = join(this.folder, `${hash}.mjs`);
      const fresh = this.built?.script !== script;
      this.built = { sources: result.sources, script };
      await writeFile(script, result.code);
      if (this.runnable() && fresh) {
        this.stop();
        await this.tidy(script);
        await this.running().catch(() => {});
      }
    });
  }

  private async stampOf(): Promise<string> {
    const root = join(this.site.dir, "code");
    const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
    const paths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort();
    paths.push(
      ...["package.json", "bun.lock", INSTALLED_MARK].map((name) => join(this.site.dir, name)),
    );
    const stamps = await Promise.all(
      paths.map(async (path) => {
        const found = await stat(path).catch(() => undefined);
        return found ? `${path}:${found.mtimeMs}:${found.size}` : "";
      }),
    );
    return stamps.join("\n");
  }

  private async tidy(keep: string): Promise<void> {
    for (const name of await readdir(this.folder))
      if (name.endsWith(".mjs") && join(this.folder, name) !== keep)
        await rm(join(this.folder, name), { force: true }).catch(() => {});
  }

  private runnable(): boolean {
    return (
      this.built !== undefined &&
      Object.entries(this.built.sources).every(
        ([file, hash]) => this.allowed?.sources[file] === hash,
      )
    );
  }

  /** What came with the server or from its repo may run, but not what an agent wrote here. */
  async trust(by: string): Promise<void> {
    await this.refresh();
    const held = await heldFiles(this.site.dir);
    if (Object.keys(this.built?.sources ?? {}).some((file) => Object.hasOwn(held, file))) {
      this.log("info", "code by an AI waits to be allowed, so the functions did not start anew");
      return;
    }
    await this.allow(by);
  }

  /**
   * An admin says that the code as it is now may run. False when it is not the state they
   * have `seen`; without one, whatever is there is meant.
   */
  async allow(by: string, seen?: string): Promise<boolean> {
    await this.refresh();
    return this.inTurn(async () => {
      if (!this.built || (seen !== undefined && stateOf(this.built.sources) !== seen)) return false;
      if (this.runnable()) {
        if (!this.process) await this.running().catch(() => {});
        return true;
      }
      this.allowed = { sources: this.built.sources, by, at: new Date().toISOString() };
      await this.save("allowed.json", this.allowed);
      await this.letGo(Object.keys(this.allowed.sources));
      this.stop();
      await this.tidy(this.built.script);
      await this.running().catch(() => {});
      return true;
    });
  }

  /** Files an admin has just written may run as they are; the rest of the code may not. */
  async vouch(paths: readonly string[], by: string): Promise<void> {
    await this.ready;
    await this.inTurn(async () => {
      const sources = { ...this.allowed?.sources };
      for (const path of paths) {
        const hash = await hashOf(this.site.dir, path);
        if (hash) sources[path] = hash;
      }
      this.allowed = { sources, by, at: new Date().toISOString() };
      await this.save("allowed.json", this.allowed);
      await this.letGo(paths);
    });
    await this.refresh();
    await this.inTurn(async () => {
      if (this.runnable()) await this.running().catch(() => {});
    });
  }

  /** What somebody allowed is no longer an agent's alone, wherever else it is used. */
  private async letGo(paths: readonly string[]): Promise<void> {
    await changeHeld(this.site.dir, Object.fromEntries(paths.map((path) => [path, null])));
  }

  private save(name: string, value: unknown): Promise<void> {
    return writeAtomic(join(this.folder, name), `${JSON.stringify(value, null, 2)}\n`);
  }

  async setSecret(name: string, value: string | null): Promise<void> {
    await this.ready;
    await this.inTurn(async () => {
      const { [name]: _, ...rest } = this.secrets;
      this.secrets = value === null ? rest : { ...rest, [name]: value };
      await this.save("secrets.json", this.secrets);
      // The next request starts it again, with the new value.
      this.stop();
    });
  }

  async view(): Promise<FunctionsView> {
    await this.ready;
    await this.work;
    const waiting = Object.entries(this.built?.sources ?? {})
      .filter(([file, hash]) => this.allowed?.sources[file] !== hash)
      .map(([file]) => file);
    const host = this.options.env ?? {};
    return {
      functions: await Promise.all(
        this.files.map(async ({ route, file }) => {
          const known = this.runnable()
            ? this.info.find((each) => each.route === route)
            : undefined;
          return { ...(known ?? (await this.outline(route, file))), file };
        }),
      ),
      problems: this.problems,
      waiting,
      state: this.built ? stateOf(this.built.sources) : "",
      running: this.process !== undefined,
      env: [
        ...Object.keys(host).map((name) => ({ name, source: "host" as const })),
        ...Object.keys(this.secrets)
          .filter((name) => !Object.hasOwn(host, name))
          .map((name) => ({ name, source: "studio" as const })),
      ].sort((a, b) => (a.name < b.name ? -1 : 1)),
    };
  }

  /** What a function that may not run yet says it is: read, not run. */
  private async outline(route: string, file: string): Promise<FunctionInfo> {
    const text = await readFile(join(this.site.dir, ...file.split("/")), "utf8").catch(() => "");
    let names: string[] = [];
    try {
      names = new Bun.Transpiler({ loader: "tsx" }).scan(text).exports;
    } catch {
      // It does not parse; the bundler says where.
    }
    return {
      route,
      methods: names.filter((name) => /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(name)),
      schedule: null,
      events: [],
    };
  }

  private stop(): void {
    const { process } = this;
    this.process = undefined;
    void process?.then(
      (running) => {
        running.stopped = true;
        running.child.kill();
      },
      () => {},
    );
  }

  private running(): Promise<Process> {
    if (this.process) return this.process;
    const script = this.built && this.runnable() ? this.built.script : undefined;
    if (!script || this.closed) return Promise.reject(new Error("nothing may run"));
    const starting = this.spawn(script);
    this.process = starting;
    starting.catch((error: unknown) => {
      this.log("error", `the functions did not start: ${error}`);
      if (this.process === starting) this.process = undefined;
    });
    return starting;
  }

  private spawn(script: string): Promise<Process> {
    const token = randomBytes(24).toString("base64url");
    const env = { ...this.secrets, ...this.options.env };
    const base = Object.fromEntries(
      ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "LANG", "TZ"].flatMap(
        (name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]),
      ),
    );
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("they took too long"));
      }, START_MS);
      const running: Process = {
        child: undefined as never,
        token,
        port: 0,
        functions: [],
        stopped: false,
      };
      // Compiled, this program is also the runtime for other scripts.
      const child = Bun.spawn([process.execPath, script], {
        cwd: this.site.dir,
        env: { ...base, ...env, BUN_BE_BUN: "1", NODE_ENV: "production" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
        serialization: "json",
        ipc: (message) => {
          const said = message as Record<string, any>;
          if (said.ready) {
            clearTimeout(timer);
            running.port = said.ready.port;
            running.functions = said.ready.functions;
            this.info = running.functions;
            for (const { route, problem, schedule } of running.functions) {
              if (problem) this.log("error", `${route} does not load: ${problem}`);
              if (schedule && !parseCron(schedule))
                this.log("error", `${route}: "${schedule}" is not a schedule`);
            }
            resolve(running);
          } else if (said.pong) running.pong?.();
          else if (said.call !== undefined)
            void this.serve(String(said.name), said.args ?? []).then(
              (value) => this.tell(running, { reply: said.call, value }),
              (error: unknown) =>
                this.tell(running, {
                  reply: said.call,
                  error: error instanceof Error ? error.message : String(error),
                }),
            );
        },
        onExit: (_child, code, signal) => {
          clearTimeout(timer);
          reject(new Error(`they ended with ${code ?? signal}`));
          if (running.stopped || this.closed) return;
          this.log(
            "error",
            `the functions ended (${code ?? signal}); the next request starts them`,
          );
          void this.process?.then(
            (now) => {
              if (now === running) this.process = undefined;
            },
            () => {},
          );
        },
      });
      running.child = child;
      void this.follow(child.stdout, "info");
      void this.follow(child.stderr, "error");
      this.tell(running, { start: { env, token } });
    });
  }

  private tell(running: Process, message: object): void {
    try {
      running.child.send(message);
    } catch {
      // It has just ended; whoever waits hears that from `onExit`.
    }
  }

  private async follow(stream: ReadableStream<Uint8Array>, level: LogLine["level"]) {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) this.log(level, line.trimEnd());
    }
    if (rest.trim()) this.log(level, rest);
  }

  /** What functions may ask for. Everything else they do with their own means. */
  private async serve(name: string, args: any[]): Promise<unknown> {
    const { server } = this.site;
    const run = (command: string, input: object) =>
      server.execute(
        {
          actor: { kind: "system", id: "functions", name: "Server functions" },
          permissions: new Set(["content.write"]),
        },
        command,
        input,
      );
    const status = (publish: unknown) =>
      publish === undefined ? {} : { status: publish ? "published" : "draft" };
    const key = String(args[0]);
    switch (name) {
      case "content.list": {
        const collection = collectionOf(server.doc, key);
        if (!collection) throw new Error(`there is no collection "${key}"`);
        const query: EntryQuery = { drafts: args[1]?.drafts === true };
        return contentList(server.doc, collection, query).entries;
      }
      case "content.create": {
        const { result } = run("entry.create", {
          collectionId: key,
          values: args[1] ?? {},
          ...(args[2]?.slug === undefined ? {} : { slug: String(args[2].slug) }),
          ...status(args[2]?.publish),
        });
        return result as JsonValue;
      }
      case "content.update":
        run("entry.update", { id: key, values: args[1] ?? {}, ...status(args[2]?.publish) });
        return null;
      case "content.remove":
        run("entry.remove", { id: key });
        return null;
      case "email.send": {
        const { sendMail } = this.options;
        if (!sendMail) throw new Error("this server sends no mail (CMS_SMTP_URL is not set)");
        const { to, subject, text, replyTo } = args[0] ?? {};
        await sendMail({
          to: [to].flat().map(String),
          subject: String(subject ?? ""),
          text: String(text ?? ""),
          ...(replyTo === undefined ? {} : { replyTo: String(replyTo) }),
        });
        return null;
      }
      case "store.get": {
        const row = this.db
          .query<{ value: string }, [string]>("SELECT value FROM store WHERE key = ?")
          .get(key);
        return row ? JSON.parse(row.value) : null;
      }
      case "store.set":
        this.db.run("INSERT OR REPLACE INTO store (key, value) VALUES (?, ?)", [
          key,
          JSON.stringify(args[1] ?? null),
        ]);
        return null;
      case "store.remove":
        this.db.run("DELETE FROM store WHERE key = ?", [key]);
        return null;
      case "store.keys": {
        const prefix = args[0] === undefined || args[0] === null ? "" : key;
        return this.db
          .query<{ key: string }, [string, number]>(
            "SELECT key FROM store WHERE substr(key, 1, ?2) = ?1 ORDER BY key LIMIT 1000",
          )
          .all(prefix, prefix.length)
          .map((row) => row.key);
      }
      case "store.add": {
        const by = Number(args[1] ?? 1);
        const row = this.db
          .query<{ value: string }, [string, number]>(
            "INSERT INTO store (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = value + ?2 RETURNING value",
          )
          .get(key, by);
        return Number(row?.value);
      }
      default:
        throw new Error(`functions cannot ask for ${name}`);
    }
  }

  /** Whether an address is one a function may have; everything else is not looked at. */
  has(pathname: string): boolean {
    return (
      pathname.startsWith(API_PATH) &&
      answers(
        this.files.map(({ route }) => route),
        pathname,
      )
    );
  }

  async fetch(
    request: Request,
    url: string,
    ip: string | null,
    member?: FunctionMember,
  ): Promise<Response> {
    await this.ready;
    const failed = (status: number, error: string) => Response.json({ error }, { status });
    if (!this.process && !this.runnable()) return failed(503, WAITING);
    let running: Process;
    try {
      running = await this.running();
    } catch {
      return failed(503, "the server code of this site does not start");
    }
    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith(TOKEN_HEADER)) headers.delete(name);
    headers.set(TOKEN_HEADER, running.token);
    headers.set(`${TOKEN_HEADER}-url`, url);
    if (ip) headers.set(`${TOKEN_HEADER}-ip`, ip);
    if (member) headers.set(`${TOKEN_HEADER}-member`, encodeURIComponent(JSON.stringify(member)));
    const limit = AbortSignal.timeout(this.options.requestMs ?? REQUEST_MS);
    try {
      const answer = await fetch(`http://127.0.0.1:${running.port}/`, {
        method: request.method,
        headers,
        ...(request.body ? { body: request.body, duplex: "half" } : {}),
        redirect: "manual",
        decompress: false,
        signal: AbortSignal.any([limit, request.signal]),
      } as RequestInit);
      // The code that runs is older than the file that has this address.
      if (answer.headers.get(TOKEN_HEADER) === "none") return failed(503, WAITING);
      return answer;
    } catch {
      if (!limit.aborted) return failed(502, "the server code of this site stopped");
      void this.revive(running);
      return failed(504, "this took too long");
    }
  }

  /** One that answers no more, not even to its own host, hangs in a loop: end it. */
  private async revive(running: Process): Promise<void> {
    const alive = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), PING_MS);
      running.pong = () => {
        clearTimeout(timer);
        resolve(true);
      };
      this.tell(running, { ping: true });
    });
    if (alive || running.stopped) return;
    this.log("error", "the functions hang and were ended; the next request starts them");
    running.child.kill(9);
  }

  /** Something happened on the site. Never throws and nobody waits for it. */
  event(name: string, data: unknown): void {
    if (this.closed || !this.runnable()) return;
    void this.running().then(
      (running) => {
        if (running.functions.some(({ events }) => events.includes(name)))
          this.tell(running, { event: name, data });
      },
      () => {},
    );
  }

  async tick(now: Date): Promise<void> {
    const minute = Math.floor(now.getTime() / 60_000);
    if (minute === this.lastMinute || !this.runnable()) return;
    this.lastMinute = minute;
    const due = this.info.filter(({ schedule }) => {
      const parsed = schedule ? parseCron(schedule) : undefined;
      return parsed !== undefined && isDue(parsed, now);
    });
    if (due.length === 0) return;
    const running = await this.running().catch(() => undefined);
    if (running) for (const { route } of due) this.tell(running, { scheduled: route });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.unsubscribe();
    clearTimeout(this.debounce);
    clearInterval(this.clock);
    await this.ready.catch(() => {});
    await this.work;
    const running = await this.process?.catch(() => undefined);
    this.stop();
    await running?.child.exited;
    this.db.close();
  }
}
