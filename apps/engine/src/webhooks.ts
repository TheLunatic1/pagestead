import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdir, readFile } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { dirname } from "node:path";
import type { Document, Entry } from "@pagestead/schema";
import { writeAtomic } from "./files.ts";
import type { Site } from "./site.ts";

/**
 * Tells other programs what happens on a site: one signed POST for each event to every
 * address that asked for it. The addresses and their secrets belong to this server, so they
 * are kept in `.cms/webhooks.json` and never in the repo.
 */

export const HOOK_EVENTS = ["content", "form", "member", "order", "version", "publish"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface Webhook {
  id: string;
  url: string;
  events: HookEvent[];
  /** Signs each call: `X-Webhook-Signature: sha256=<HMAC of the body>`. */
  secret: string;
  /** How the last call ended. */
  last?: { at: string; ok: boolean; status?: number; message?: string };
}

export interface ContentChange {
  id: string;
  collection: string;
  slug: string;
  change: "published" | "updated" | "unpublished" | "removed";
}

export interface WebhooksOptions {
  /** Let addresses inside this network be called. Off: a server must not be a way in. */
  allowPrivate?: boolean;
  /** Waits before the second and the third try, in milliseconds. */
  retryMs?: readonly number[];
  /** How long changes to content are gathered into one call, in milliseconds. */
  gatherMs?: number;
  /** Hears of every event, whether an address asked for it or not. */
  onEvent?: (event: HookEvent, data: Record<string, unknown>) => void;
}

const MAX_HOOKS = 20;
const TIMEOUT_MS = 10_000;

const inside = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  inside.addSubnet(net, bits);
for (const [net, bits] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  inside.addSubnet(net, bits, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const plain = mapped ?? address;
  return inside.check(plain, isIP(plain) === 6 ? "ipv6" : "ipv4");
}

export class WebhookError extends Error {}

/** A server must not be a way into its own network: throws for an address in there. */
export async function assertOutside(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true }).catch(() => {
        throw new WebhookError(`${host} was not found`);
      });
  if (found.some(({ address }) => isPrivateAddress(address)))
    throw new WebhookError(
      `${host} is inside this server's own network (CMS_ALLOW_PRIVATE_HOOKS=1 allows that)`,
    );
}

export class Webhooks {
  private hooks: Webhook[] = [];
  private loaded: Promise<void> | undefined;
  private saving: Promise<void> = Promise.resolve();
  private entries: Document["entries"];
  private readonly touched = new Map<string, Entry | undefined>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly unsubscribe: () => void;
  private readonly calls = new Set<Promise<void>>();
  private readonly closing = new AbortController();

  constructor(
    private readonly site: Site,
    private readonly file: string,
    private readonly options: WebhooksOptions = {},
  ) {
    this.entries = site.doc.entries;
    this.unsubscribe = site.server.onTransaction((_entry, doc) => this.noticed(doc));
  }

  async close(): Promise<void> {
    this.unsubscribe();
    clearTimeout(this.timer);
    this.closing.abort();
    await Promise.allSettled([...this.calls]);
    await this.saving;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const text = await readFile(this.file, "utf8").catch(() => "[]");
      try {
        const read = JSON.parse(text) as Webhook[];
        if (Array.isArray(read)) this.hooks = read;
      } catch {
        console.error(`${this.file} cannot be read, so nobody is told about events`);
      }
    })();
    return this.loaded;
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true });
        await writeAtomic(this.file, `${JSON.stringify(this.hooks, null, 2)}\n`);
      })
      .catch((error: unknown) => console.error(`webhooks were not saved: ${error}`));
    return this.saving;
  }

  async list(): Promise<Webhook[]> {
    await this.load();
    return this.hooks;
  }

  async add(address: string, events: readonly string[]): Promise<Webhook> {
    await this.load();
    if (this.hooks.length >= MAX_HOOKS)
      throw new WebhookError(`there can be at most ${MAX_HOOKS} webhooks`);
    let url: URL;
    try {
      url = new URL(address.trim());
    } catch {
      throw new WebhookError("this is not a web address");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:")
      throw new WebhookError("the address must start with https:// or http://");
    if (url.username || url.password)
      throw new WebhookError("an address with a password in it is not taken");
    const wanted = HOOK_EVENTS.filter((event) => events.includes(event));
    if (wanted.length === 0) throw new WebhookError("choose what to be told about");
    const hook: Webhook = {
      id: randomUUID(),
      url: url.href,
      events: wanted,
      secret: randomBytes(24).toString("base64url"),
    };
    await this.allowed(url);
    this.hooks = [...this.hooks, hook];
    await this.save();
    return hook;
  }

  async remove(id: string): Promise<boolean> {
    await this.load();
    const kept = this.hooks.filter((hook) => hook.id !== id);
    if (kept.length === this.hooks.length) return false;
    this.hooks = kept;
    await this.save();
    return true;
  }

  /** Call one address now, whatever it asked for, to see whether it answers. */
  async test(id: string): Promise<Webhook | undefined> {
    const hook = (await this.list()).find((each) => each.id === id);
    if (hook) await this.deliver(hook, "test", {}, []);
    return hook;
  }

  /** Something happened. Never throws and never waits for the other side. */
  send(event: HookEvent, data: Record<string, unknown>): void {
    this.options.onEvent?.(event, data);
    const call = (async () => {
      await this.load();
      await Promise.all(
        this.hooks
          .filter((hook) => hook.events.includes(event))
          .map((hook) => this.deliver(hook, event, data, this.options.retryMs ?? [5_000, 60_000])),
      );
    })();
    this.calls.add(call);
    void call.finally(() => this.calls.delete(call));
  }

  private async allowed(url: URL): Promise<void> {
    if (!this.options.allowPrivate) await assertOutside(url);
  }

  private async deliver(
    hook: Webhook,
    event: string,
    data: Record<string, unknown>,
    waits: readonly number[],
  ): Promise<void> {
    const at = new Date().toISOString();
    const body = JSON.stringify({ id: randomUUID(), event, site: this.site.name, at, ...data });
    const signature = createHmac("sha256", hook.secret).update(body).digest("hex");
    for (let attempt = 0; ; attempt++) {
      let last: Webhook["last"];
      try {
        // Looked up again each time: a name can come to point somewhere else.
        await this.allowed(new URL(hook.url));
        const response = await fetch(hook.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Webhook-Event": event,
            "X-Webhook-Signature": `sha256=${signature}`,
          },
          body,
          // Where it leads was not checked, and a call is not a page to follow.
          redirect: "manual",
          signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        await response.body?.cancel();
        last = { at, ok: response.ok, status: response.status };
      } catch (error) {
        last = { at, ok: false, message: error instanceof Error ? error.message : String(error) };
      }
      hook.last = last;
      const wait = waits[attempt];
      if (last.ok || wait === undefined || this.closing.signal.aborted) break;
      await new Promise<void>((done) => {
        const timer = setTimeout(done, wait);
        this.closing.signal.addEventListener("abort", () => {
          clearTimeout(timer);
          done();
        });
      });
      if (this.closing.signal.aborted) break;
    }
    if (this.hooks.includes(hook)) await this.save();
  }

  /** Gather what changed for readers of the site: drafts are nobody else's business. */
  private noticed(doc: Document): void {
    const before = this.entries;
    this.entries = doc.entries;
    if (before === doc.entries) return;
    for (const id of new Set([...Object.keys(before), ...Object.keys(doc.entries)]))
      if (before[id] !== doc.entries[id] && !this.touched.has(id)) this.touched.set(id, before[id]);
    if (this.touched.size === 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tellContent(), this.options.gatherMs ?? 2_000);
  }

  private tellContent(): void {
    const changes: ContentChange[] = [];
    for (const [id, before] of this.touched) {
      const now = this.entries[id];
      const was = before?.status === "published";
      const is = now?.status === "published";
      if (!was && !is) continue;
      if (JSON.stringify(before) === JSON.stringify(now)) continue;
      const { collectionId, slug } = (now ?? before)!;
      const change = !now ? "removed" : !is ? "unpublished" : was ? "updated" : "published";
      changes.push({ id, collection: collectionId, slug, change });
    }
    this.touched.clear();
    if (changes.length > 0) this.send("content", { changes });
  }
}
