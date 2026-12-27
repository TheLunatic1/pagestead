import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Permission } from "@pagestead/commands";
import type { Actor } from "@pagestead/schema";

/**
 * Who may talk to the Engine, and how they prove it.
 *
 * Tokens. The owner token is made fresh at every launch and printed, or supplied as
 * CMS_TOKEN. Two optional scoped tokens come from the environment: CMS_READONLY_TOKEN
 * (may read, may not change anything) and CMS_AGENT_TOKEN (acts as an agent: design and
 * content, no publishing or administration). API and MCP clients send
 * `Authorization: Bearer <token>`.
 *
 * The Studio runs in a browser, where a script-readable token is one XSS away from
 * theft, so it holds a session cookie instead (HttpOnly, SameSite=Strict, Path=/):
 *
 * - `pagestead dev` prints `http://host/_auth/open?ticket=<ticket>`. A ticket works once: the
 *   Engine swaps it for the cookie and redirects to `/_studio/`, so the secret that passed
 *   through the address bar and the history is dead by the time the page shows.
 * - A shell that knows the token (the desktop app) asks `POST /_auth/ticket` with it as
 *   a bearer token and opens the same link with the ticket it gets back, so the token
 *   never appears in an address. A page that is handed the token directly can post it
 *   once to `POST /_auth/session` and gets the cookie.
 *
 * - A person with an account signs in at `/_auth/login` and has a session of their own
 *   (`people.ts`); this file knows nothing of accounts.
 *
 * WebSockets from a browser cannot set headers; `/_sync` accepts the cookie.
 *
 * Around that: the Host header must name this machine or a configured host (stops DNS
 * rebinding, where a hostile page points its own domain at 127.0.0.1), and a request
 * that carries an Origin header must come from the Engine's own origin.
 */
export interface EnginePrincipal {
  /** For logs and the API: "owner", "readonly", "agent", or the role of a person. */
  role: string;
  actor: Actor;
  permissions: ReadonlySet<Permission> | "*";
  /** Set for somebody signed in with an account (`people.ts`), not for a token. */
  person?: { id: string; name: string; email: string };
  /** What it may change, it may change in drafts only. The site itself it can read. */
  draftsOnly?: boolean;
}

export interface AuthOptions {
  ownerToken?: string;
  readonlyToken?: string;
  agentToken?: string;
  /** Host names (without port) accepted besides loopback. "*" accepts any. */
  allowedHosts?: string[];
  /** Extra origins ("https://studio.example.com") accepted besides the Engine's own. */
  allowedOrigins?: string[];
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SESSION_TTL_MS = 12 * 60 * 60_000;
const TICKET_TTL_MS = 10 * 60_000;
const MAX_SESSIONS = 1000;
export const SESSION_COOKIE = "cms_session";

export function hasPermission(principal: EnginePrincipal, permission: Permission): boolean {
  return principal.permissions === "*" || principal.permissions.has(permission);
}

function secret(): string {
  return randomBytes(32).toString("base64url");
}

function digest(text: string): Buffer {
  return createHash("sha256").update(text).digest();
}

export class Auth {
  readonly ownerToken: string;
  private readonly tokens: { digest: Buffer; principal: EnginePrincipal }[] = [];
  private readonly sessions = new Map<string, { principal: EnginePrincipal; expires: number }>();
  private readonly tickets = new Map<string, number>();
  private readonly hosts: Set<string>;
  private readonly origins: Set<string>;
  private readonly owner: EnginePrincipal = {
    role: "owner",
    actor: { kind: "user", id: "owner", name: "Owner" },
    permissions: "*",
  };

  constructor(options: AuthOptions = {}) {
    this.ownerToken = options.ownerToken || secret();
    this.tokens.push({ digest: digest(this.ownerToken), principal: this.owner });
    if (options.readonlyToken)
      this.tokens.push({
        digest: digest(options.readonlyToken),
        principal: {
          role: "readonly",
          actor: { kind: "user", id: "viewer", name: "Viewer" },
          permissions: new Set<Permission>(["design.read"]),
        },
      });
    if (options.agentToken)
      this.tokens.push({
        digest: digest(options.agentToken),
        principal: {
          role: "agent",
          actor: { kind: "agent", id: "agent", name: "Agent" },
          permissions: new Set<Permission>(["design.read", "design.write", "content.write"]),
        },
      });
    this.hosts = new Set((options.allowedHosts ?? []).map(bareHost));
    this.origins = new Set((options.allowedOrigins ?? []).map((origin) => origin.toLowerCase()));
  }

  /**
   * Every configured token is compared, each in constant time and over digests of equal
   * length, so the time taken says nothing about which token or how much of it matched.
   */
  forToken(token: string): EnginePrincipal | undefined {
    const given = digest(token);
    let found: EnginePrincipal | undefined;
    for (const entry of this.tokens)
      if (timingSafeEqual(entry.digest, given)) found ??= entry.principal;
    return found;
  }

  createSession(principal: EnginePrincipal): string {
    const now = Date.now();
    for (const [id, session] of this.sessions) if (session.expires <= now) this.sessions.delete(id);
    // Oldest first out: a Map iterates in insertion order.
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
    const id = secret();
    this.sessions.set(id, { principal, expires: now + SESSION_TTL_MS });
    return id;
  }

  forSession(id: string): EnginePrincipal | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    if (session.expires <= Date.now()) {
      this.sessions.delete(id);
      return undefined;
    }
    return session.principal;
  }

  /** Forget the session a request carries. */
  endSession(headers: Headers): void {
    const cookie = readCookie(headers.get("cookie"), SESSION_COOKIE);
    if (cookie) this.sessions.delete(cookie);
  }

  /**
   * A one-time ticket for the owner: for the link `pagestead dev` prints, and for a shell that
   * asks over `POST /_auth/ticket` and redeems it at once (hence the shorter `ttlMs`).
   */
  createTicket(ttlMs = TICKET_TTL_MS): string {
    const now = Date.now();
    // A ticket nobody redeemed would otherwise stay for as long as the Engine runs.
    for (const [id, expires] of this.tickets) if (expires <= now) this.tickets.delete(id);
    const ticket = secret();
    this.tickets.set(ticket, now + ttlMs);
    return ticket;
  }

  redeemTicket(ticket: string): EnginePrincipal | undefined {
    const expires = this.tickets.get(ticket);
    if (expires === undefined) return undefined;
    this.tickets.delete(ticket);
    return expires > Date.now() ? this.owner : undefined;
  }

  /** The principal a request authenticates as: bearer token first, then session cookie. */
  authenticate(headers: Headers): EnginePrincipal | undefined {
    const authorization = headers.get("authorization");
    if (authorization) {
      const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
      return match?.[1] ? this.forToken(match[1]) : undefined;
    }
    const cookie = readCookie(headers.get("cookie"), SESSION_COOKIE);
    return cookie ? this.forSession(cookie) : undefined;
  }

  /** Whether any host name besides loopback was configured ("*" counts). */
  get hasAllowedHosts(): boolean {
    return this.hosts.size > 0;
  }

  /** Whether requests may call this server by any name. */
  get anyHost(): boolean {
    return this.hosts.has("*");
  }

  hostAllowed(host: string | null | undefined): boolean {
    if (!host) return false;
    if (this.hosts.has("*")) return true;
    const name = hostName(host);
    return name !== undefined && (LOOPBACK.has(name) || this.hosts.has(name));
  }

  /** `origin` is the Origin header; `host` the (already checked) Host header. */
  originAllowed(origin: string, host: string): boolean {
    const value = origin.toLowerCase();
    if (this.origins.has(value)) return true;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      // Includes "null", the origin of sandboxed frames and file: pages.
      return false;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.host === host.toLowerCase();
  }
}

/** Host header -> lower-case name without the port; undefined when malformed. */
/** What somebody gave as a host name, which is often its whole address. */
function bareHost(given: string): string {
  const host = given
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  return host === "*" ? host : (hostName(host) ?? host);
}

function hostName(host: string): string | undefined {
  const value = host.trim().toLowerCase();
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/.exec(value);
  return match?.[1];
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export function sessionCookie(id: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

/** The `Set-Cookie` value that takes a cookie away. */
export function clearedCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

export function authFromEnv(
  env: Record<string, string | undefined>,
  extra: Pick<AuthOptions, "allowedHosts" | "allowedOrigins"> = {},
): Auth {
  const list = (value: string | undefined) =>
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  return new Auth({
    ownerToken: env.CMS_TOKEN,
    readonlyToken: env.CMS_READONLY_TOKEN,
    agentToken: env.CMS_AGENT_TOKEN,
    allowedHosts: [...list(env.CMS_ALLOWED_HOSTS), ...(extra.allowedHosts ?? [])],
    allowedOrigins: [...list(env.CMS_ALLOWED_ORIGINS), ...(extra.allowedOrigins ?? [])],
  });
}
