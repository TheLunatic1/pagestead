import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import {
  type Adapter,
  AiError,
  createAdapter,
  type ModelInfo,
  PROVIDERS,
  type ProviderInfo,
  providerInfo,
} from "@pagestead/ai";
import { z } from "zod";
import { writeAtomic } from "./files.ts";

/**
 * Which AI provider the assistant uses and with what key. The key belongs to this server: it is
 * kept in `.cms/ai.json`, which is never in the repo, or given in the environment, and no route
 * ever says what it is.
 */

const Saved = z.object({
  provider: z.string().optional(),
  /** Per provider, so that changing to another one and back loses nothing. */
  providers: z
    .record(
      z.string(),
      z.object({
        key: z.string().optional(),
        model: z.string().optional(),
        baseUrl: z.string().optional(),
      }),
    )
    .default({}),
});
type Saved = z.infer<typeof Saved>;

const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // A line break in a key would end up in a header.
    .regex(/^[\x20-\x7e]*$/, "must be plain characters on one line");

export const AiSettingsInput = z.strictObject({
  provider: z.enum(PROVIDERS.map((provider) => provider.id)),
  model: plain(200).optional(),
  /** "" removes the key. Left out, the one that is there stays. */
  key: plain(1000).optional(),
  /** "" goes back to the provider's own address. */
  baseUrl: plain(500).optional(),
});
export type AiSettingsInput = z.infer<typeof AiSettingsInput>;

export interface AiView {
  ready: boolean;
  provider: string;
  model: string;
  canConfigure: boolean;
  providers: (ProviderInfo & { hasKey: boolean })[];
}

export interface AiConnection {
  provider: ProviderInfo;
  model: string;
  adapter: Adapter;
}

/** A setting that cannot be used, in words for the person who typed it. */
export class AiSettingsError extends Error {}

// This machine and home, office and VPN networks. Not the link-local range, where the servers
// of cloud hosts keep credentials.
const nearby = new BlockList();
for (const [net, bits] of [
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const)
  nearby.addSubnet(net, bits);
nearby.addAddress("::1", "ipv6");
nearby.addSubnet("fc00::", 7, "ipv6");

/** A key and the site's content only travel encrypted, except within the person's own network. */
export async function checkAddress(address: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new AiSettingsError("This is not a web address.");
  }
  if (url.username || url.password)
    throw new AiSettingsError("An address with a password in it is not taken.");
  if (url.search || url.hash)
    throw new AiSettingsError("The address must end with its path, such as /v1.");
  if (url.protocol === "https:") return url.href.replace(/\/+$/, "");
  if (url.protocol !== "http:")
    throw new AiSettingsError("The address must start with https:// or http://.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true }).catch(() => {
        throw new AiSettingsError(`${host} was not found.`);
      });
  if (!found.every((each) => nearby.check(each.address, each.family === 6 ? "ipv6" : "ipv4")))
    throw new AiSettingsError(
      "http:// is only for a server on this machine or in your own network. Use https://.",
    );
  return url.href.replace(/\/+$/, "");
}

/** The provider a key is from, by how it begins. */
function providerOfKey(key: string): string {
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("sk-or-")) return "openrouter";
  return key.startsWith("AIza") ? "gemini" : "openai";
}

export class AiSettings {
  private saved: Promise<Saved> | undefined;
  private saving: Promise<unknown> = Promise.resolve();
  private readonly fixed:
    | { provider: string; key: string | undefined; baseUrl: string | undefined }
    | undefined;
  private readonly fixedModel: string | undefined;

  constructor(
    private readonly file: string,
    env: Record<string, string | undefined> = {},
  ) {
    const key = env.CMS_AI_KEY?.trim() || undefined;
    const baseUrl = env.CMS_AI_URL?.trim() || undefined;
    const named = env.CMS_AI_PROVIDER?.trim().toLowerCase() || undefined;
    if (named !== undefined && !providerInfo(named))
      throw new Error(
        `CMS_AI_PROVIDER must be one of ${PROVIDERS.map((provider) => provider.id).join(", ")}`,
      );
    const provider = named ?? (baseUrl ? "custom" : key ? providerOfKey(key) : undefined);
    this.fixed = provider === undefined ? undefined : { provider, key, baseUrl };
    this.fixedModel = env.CMS_AI_MODEL?.trim() || undefined;
  }

  /** Set by whoever runs the server, so the Studio cannot change it. */
  get managed(): boolean {
    return this.fixed !== undefined;
  }

  private load(): Promise<Saved> {
    this.saved ??= (async () => {
      const text = await readFile(this.file, "utf8").catch(() => undefined);
      if (text === undefined) return { providers: {} };
      try {
        return Saved.parse(JSON.parse(text));
      } catch {
        // The error itself could quote the file, and with it the key.
        console.error(`${this.file} cannot be read, so the assistant has no settings`);
        return { providers: {} };
      }
    })();
    return this.saved;
  }

  private async of(info: ProviderInfo): Promise<{
    key: string | undefined;
    model: string;
    baseUrl: string;
  }> {
    const own = Object.entries((await this.load()).providers).find(([id]) => id === info.id)?.[1];
    const fixed = this.fixed?.provider === info.id ? this.fixed : undefined;
    const chosen = this.fixed?.provider ?? (await this.load()).provider ?? "anthropic";
    return {
      key: fixed ? fixed.key : own?.key,
      baseUrl: (fixed ? fixed.baseUrl : own?.baseUrl) ?? info.baseUrl,
      model:
        (chosen === info.id ? this.fixedModel : undefined) ||
        (fixed ? undefined : own?.model) ||
        info.defaultModel,
    };
  }

  private async current(): Promise<ProviderInfo> {
    const id = this.fixed?.provider ?? (await this.load()).provider;
    return providerInfo(id ?? "") ?? PROVIDERS[0]!;
  }

  async view(admin: boolean): Promise<AiView> {
    const info = await this.current();
    const now = await this.of(info);
    const chosen = this.fixed !== undefined || (await this.load()).provider !== undefined;
    const providers = await Promise.all(
      PROVIDERS.map(async (provider) => {
        const { key, baseUrl } = await this.of(provider);
        return { ...provider, hasKey: key !== undefined, baseUrl };
      }),
    );
    return {
      ready:
        chosen &&
        now.model !== "" &&
        now.baseUrl !== "" &&
        (!info.needsKey || now.key !== undefined),
      provider: info.id,
      model: now.model,
      canConfigure: admin && !this.managed,
      // Where a server inside the network is, is not everybody's business.
      providers: admin
        ? providers
        : providers.map((provider) => ({
            ...provider,
            baseUrl: providerInfo(provider.id)?.baseUrl ?? "",
          })),
    };
  }

  /** Change the provider and what it needs. Throws `AiSettingsError`. */
  async update(input: AiSettingsInput): Promise<void> {
    if (this.managed)
      throw new AiSettingsError(
        "The AI provider is set in the environment of this server (CMS_AI_*), so it is changed there.",
      );
    const info = providerInfo(input.provider)!;
    const address = input.baseUrl ? await checkAddress(input.baseUrl) : undefined;
    const change = this.saving.then(async () => {
      const saved = await this.load();
      const before = saved.providers[info.id] ?? {};
      const next = { ...before };
      if (input.baseUrl !== undefined) next.baseUrl = address;
      if (input.model !== undefined) next.model = input.model || undefined;
      if (input.key !== undefined) next.key = input.key || undefined;
      // A key was given for one address. Sending it to another one would be a way to read it.
      else if ((next.baseUrl ?? info.baseUrl) !== (before.baseUrl ?? info.baseUrl))
        next.key = undefined;
      if ((next.baseUrl ?? info.baseUrl) === "")
        throw new AiSettingsError(
          "Give the address of the server, such as https://ai.example.com/v1.",
        );
      const all: Saved = {
        provider: info.id,
        providers: { ...saved.providers, [info.id]: next },
      };
      await writeAtomic(this.file, `${JSON.stringify(all, null, 2)}\n`, 0o600);
      this.saved = Promise.resolve(all);
    });
    this.saving = change.catch(() => {});
    await change;
    // A server of one's own has its own models: take the first until one is chosen.
    if ((await this.of(info)).model === "") {
      const [first] = await this.models(info.id, AbortSignal.timeout(5_000)).catch(() => []);
      if (first) await this.update({ provider: input.provider, model: first.id });
    }
  }

  private async adapter(info: ProviderInfo): Promise<Adapter> {
    const { key, baseUrl } = await this.of(info);
    if (baseUrl === "") throw new AiError("Give the address of the AI server first.");
    if (info.needsKey && key === undefined) throw new AiError(`Add a key for ${info.name} first.`);
    // Looked at again each time: a name can come to point somewhere else.
    const address = await checkAddress(baseUrl).catch((error: unknown) => {
      throw new AiError(error instanceof Error ? error.message : String(error));
    });
    return createAdapter(info.id, {
      baseUrl: address,
      ...(key === undefined ? {} : { key }),
      local: info.local || address.startsWith("http:"),
    });
  }

  /** The models of a provider, asked from it now. Throws `AiError`. */
  async models(id: string, signal: AbortSignal): Promise<ModelInfo[]> {
    const info = providerInfo(id);
    if (!info) throw new AiError("There is no such AI provider.");
    return (await this.adapter(info)).models(signal);
  }

  /** What a chat runs on. Throws `AiError` while nothing is set up. */
  async connect(): Promise<AiConnection> {
    const { ready, provider, model } = await this.view(false);
    if (!ready) throw new AiError("The assistant is not set up yet. An admin can do that here.");
    const info = providerInfo(provider)!;
    return { provider: info, model, adapter: await this.adapter(info) };
  }
}
