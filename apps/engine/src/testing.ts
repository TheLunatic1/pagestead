import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "@pagestead/sync";
import { type EngineOptions, type RunningEngine, serveEngine } from "./app.ts";
import { Auth, type AuthOptions } from "./auth.ts";
import { FormInbox } from "./form-inbox.ts";
import { type OpenSiteOptions, openSite, type Site } from "./site.ts";

/** Helpers for the Engine's own tests: real folders, a real listening server. */

const cleanups: (() => Promise<void>)[] = [];

/** A new empty folder. The name has a space in it on purpose. */
export async function tempDir(label = "site"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `cms test ${label} `));
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** Git must not pick up the developer's signing setup, hooks or identity. */
export async function isolateGit(): Promise<void> {
  const dir = await tempDir("gitconfig");
  const file = join(dir, "gitconfig");
  await writeFile(file, "[user]\n\tname = Test Person\n\temail = test@example.com\n");
  process.env.GIT_CONFIG_GLOBAL = file;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

export interface TestEngine {
  site: Site;
  engine: RunningEngine;
  auth: Auth;
  url: string;
  token: string;
  /** A request with the owner token unless `token` says otherwise (null: none). */
  api(path: string, init?: RequestInit & { token?: string | null }): Promise<Response>;
  /** Run a command over REST and return its result. */
  command<T = unknown>(name: string, input: unknown): Promise<T>;
}

export async function startEngine(
  dir: string,
  options: {
    site?: OpenSiteOptions;
    auth?: AuthOptions;
    engine?: Partial<EngineOptions>;
    /** Parts of the Engine that need the open site. */
    withSite?: (site: Site) => Partial<EngineOptions>;
  } = {},
): Promise<TestEngine> {
  const site = await openSite(dir, { debounceMs: 30, ...options.site });
  const auth = new Auth({ ownerToken: "owner-token", ...options.auth });
  const inbox = new FormInbox(join(site.dir, ".cms", "forms.db"));
  const engine = serveEngine({
    sites: [site],
    auth,
    inbox,
    version: "test",
    port: 0,
    ...options.engine,
    ...options.withSite?.(site),
  });
  cleanups.push(async () => {
    await engine.stop();
    await site.close();
    inbox.close();
  });
  const api: TestEngine["api"] = (path, init = {}) => {
    const { token, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (token !== null) headers.set("Authorization", `Bearer ${token ?? auth.ownerToken}`);
    return fetch(`${engine.url}${path}`, { redirect: "manual", ...rest, headers });
  };
  return {
    site,
    engine,
    auth,
    url: engine.url,
    token: auth.ownerToken,
    api,
    async command<T>(name: string, input: unknown) {
      const response = await api(`/_api/commands/${name}`, {
        method: "POST",
        body: JSON.stringify(input),
      });
      const body = (await response.json()) as { result: T; error?: { message: string } };
      if (!response.ok) throw new Error(`${name} failed: ${body.error?.message}`);
      return body.result;
    },
  };
}

/** Stop every engine and delete every folder made so far, newest first. */
export async function cleanup(): Promise<void> {
  while (cleanups.length > 0)
    await cleanups
      .pop()?.()
      .catch(() => {});
}

/** One HTTP/1.1 request written byte for byte, for what `fetch` would normalise away. */
export function rawRequest(
  port: number,
  requestLine: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; head: string; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let data = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      const lines = [requestLine, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
      socket.write(`${lines.join("\r\n")}\r\nConnection: close\r\n\r\n`);
    });
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("error", reject);
    socket.on("close", () => {
      const split = data.indexOf("\r\n\r\n");
      const head = split === -1 ? data : data.slice(0, split);
      resolve({
        status: Number(/^HTTP\/1\.1 (\d{3})/.exec(head)?.[1] ?? 0),
        head,
        body: split === -1 ? "" : data.slice(split + 4),
      });
    });
  });
}

export interface SyncSocket {
  messages: ServerMessage[];
  /** The first message, already received or yet to come, that `match` accepts. */
  next(match: (message: ServerMessage) => boolean, timeoutMs?: number): Promise<ServerMessage>;
  send(message: import("@pagestead/sync").ClientMessage): void;
  close(): void;
}

/** A `/_sync` client that records what the Engine sends. Resolves after `welcome`. */
export function openSync(url: string, headers: Record<string, string>): Promise<SyncSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${url.replace(/^http/, "ws")}/_sync`, { headers } as never);
    const messages: ServerMessage[] = [];
    const waiting: { match: (m: ServerMessage) => boolean; done: (m: ServerMessage) => void }[] =
      [];
    const socket: SyncSocket = {
      messages,
      next(match, timeoutMs = 3000) {
        const seen = messages.find(match);
        if (seen) return Promise.resolve(seen);
        return new Promise((done, fail) => {
          const timer = setTimeout(() => fail(new Error("no matching message in time")), timeoutMs);
          waiting.push({
            match,
            done: (message) => {
              clearTimeout(timer);
              done(message);
            },
          });
        });
      },
      send: (message) => ws.send(JSON.stringify(message)),
      close: () => ws.close(),
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      messages.push(message);
      for (let i = waiting.length - 1; i >= 0; i--)
        if (waiting[i]!.match(message)) waiting.splice(i, 1)[0]!.done(message);
      if (message.type === "welcome") resolve(socket);
    };
    ws.onerror = () => reject(new Error("the WebSocket failed to connect"));
    ws.onclose = (event) => reject(new Error(`the WebSocket closed (${event.code})`));
  });
}

export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Poll until `check` returns something truthy. */
export async function until<T>(check: () => T | Promise<T>, timeoutMs = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("condition not met in time");
    await sleep(15);
  }
}
