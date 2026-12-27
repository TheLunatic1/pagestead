import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Permission } from "@pagestead/commands";
import type { EnginePrincipal } from "./auth.ts";
import { writeAtomic } from "./files.ts";

/**
 * Keys for AI agents that connect from outside (MCP and the API). Each has a name, shown in
 * the history, and what it may do. The key itself is shown once and kept only as a hash, in
 * `.cms/agents.json`.
 */
export const AGENT_ACCESS = ["read", "drafts", "live"] as const;
/** `drafts`: it reads the site and changes only drafts, which somebody puts on the site. */
export type AgentAccess = (typeof AGENT_ACCESS)[number];

export interface AgentKey {
  id: string;
  name: string;
  access: AgentAccess;
  createdAt: string;
  lastUsed?: string;
}

interface Stored extends AgentKey {
  hash: string;
}

const PREFIX = "cms_agent_";
const MAX_KEYS = 50;
/** Often enough to tell a key that is in use from a forgotten one. */
const NOTE_EVERY_MS = 60 * 60_000;
export const READ_ONLY: ReadonlySet<Permission> = new Set<Permission>(["design.read"]);
const WORK: ReadonlySet<Permission> = new Set<Permission>([
  "design.read",
  "design.write",
  "content.write",
]);

const digest = (text: string) => createHash("sha256").update(text).digest();

export class AgentKeys {
  private keys: Promise<Stored[]> | undefined;
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  private load(): Promise<Stored[]> {
    this.keys ??= readFile(this.file, "utf8").then(
      (text) => JSON.parse(text) as Stored[],
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    return this.keys;
  }

  private save(keys: Stored[]): Promise<void> {
    this.keys = Promise.resolve(keys);
    this.saving = this.saving
      .catch(() => {})
      .then(() => writeAtomic(this.file, `${JSON.stringify(keys, null, 2)}\n`, 0o600));
    return this.saving;
  }

  async list(): Promise<AgentKey[]> {
    return (await this.load()).map(({ hash: _, ...key }) => key);
  }

  /** Null when there are too many already. */
  async create(
    name: string,
    access: AgentAccess,
  ): Promise<{ key: AgentKey; secret: string } | null> {
    const keys = await this.load();
    if (keys.length >= MAX_KEYS) return null;
    const secret = `${PREFIX}${randomBytes(32).toString("base64url")}`;
    const key: AgentKey = {
      id: randomBytes(6).toString("hex"),
      name,
      access,
      createdAt: new Date().toISOString(),
    };
    await this.save([...keys, { ...key, hash: digest(secret).toString("hex") }]);
    return { key, secret };
  }

  async remove(id: string): Promise<boolean> {
    const keys = await this.load();
    const left = keys.filter((key) => key.id !== id);
    if (left.length === keys.length) return false;
    await this.save(left);
    return true;
  }

  async principal(headers: Headers): Promise<EnginePrincipal | undefined> {
    const token = /^Bearer\s+(\S+)\s*$/i.exec(headers.get("authorization") ?? "")?.[1];
    if (!token?.startsWith(PREFIX)) return undefined;
    const given = digest(token);
    const keys = await this.load();
    const found = keys.find(({ hash }) => timingSafeEqual(Buffer.from(hash, "hex"), given));
    if (!found) return undefined;
    if (!found.lastUsed || Date.now() - Date.parse(found.lastUsed) > NOTE_EVERY_MS) {
      const lastUsed = new Date().toISOString();
      await this.save(keys.map((key) => (key === found ? { ...key, lastUsed } : key)));
    }
    return {
      role: "agent",
      actor: { kind: "agent", id: `agent-${found.id}`, name: found.name },
      permissions: found.access === "read" ? READ_ONLY : WORK,
      ...(found.access === "drafts" ? { draftsOnly: true } : {}),
    };
  }
}
