import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { ComponentsMessage, ComponentsState } from "@pagestead/canvas-protocol";
import { CommandError, type Permission } from "@pagestead/commands";
import {
  classSources,
  FORM_EMAIL,
  FORMS_PATH,
  feedXml,
  formSettings,
  IMAGE_PATH,
  isHiddenSite,
  MEMBER_PATH,
  pageAccess,
  redirectFor,
  STORE_PATH,
  siteFeeds,
  siteRedirects,
  siteUrl,
  tagSources,
  versionFor,
} from "@pagestead/doc";
import { GitError } from "@pagestead/git";
import { createMcpHttpHandler, type McpDraft, type McpHost } from "@pagestead/mcp";
import { pageLang } from "@pagestead/renderer";
import type { Connection } from "@pagestead/sync";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { agentCode, mayWriteCode } from "./agent-code.ts";
import { type AgentKeys, READ_ONLY } from "./agents.ts";
import { AI_BODY_BYTES, registerAiRoutes } from "./ai-routes.ts";
import type { AiSettings } from "./ai-settings.ts";
import { MAX_ARCHIVE_BYTES } from "./archive.ts";
import { type Asset, type AssetSource, folderAssets, mimeOf } from "./assets.ts";
import { type AuditIssue, auditLine, auditSite } from "./audit.ts";
import {
  type Auth,
  type EnginePrincipal,
  hasPermission,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from "./auth.ts";
import type { Automations } from "./automations.ts";
import { encoded } from "./build/redirects.ts";
import { isNoindex, robotsTxt, siteBase, sitemapXml } from "./build/sitemap.ts";
import { registerCodeRoutes } from "./code-routes.ts";
import { registerContentRoutes } from "./content-routes.ts";
import {
  DRAFT_PATH,
  DRAFT_STATUS,
  FRAME_SCRIPT,
  previewPath,
  registerDraftRoutes,
  SITE_SIDE,
  withinDraft,
} from "./draft-routes.ts";
import { type Draft, DraftError, type Drafts } from "./drafts.ts";
import { finish, finishForMember, isPersonal } from "./finish.ts";
import type { Follow } from "./follow.ts";
import { MAX_UPLOAD_BYTES as MAX_FONT_BYTES, registerFontRoutes } from "./fonts.ts";
import type { FormInbox } from "./form-inbox.ts";
import { registerFormRoutes } from "./form-routes.ts";
import type { Functions } from "./functions/index.ts";
import { type Encoded, encodedBody, notModified, respond } from "./http.ts";
import { SiteImages } from "./images.ts";
import { registerImportRoutes } from "./import-routes.ts";
import {
  HIDDEN_SETTING,
  HiddenInput,
  hiddenOf,
  isLibraryId,
  LibraryError,
  LibraryItemInput,
} from "./library.ts";
import { AGENT_MCP_PATH, type LocalAgents } from "./local-agents.ts";
import { findBrowser, look } from "./look.ts";
import type { SendMail } from "./mail.ts";
import { MAX_MEDIA_BYTES, registerMediaRoutes } from "./media.ts";
import {
  MEMBER_COOKIE,
  memberMessage,
  memberOf,
  registerMemberRoutes,
  safePath,
  signInFor,
} from "./member-routes.ts";
import type { Members } from "./members.ts";
import { closeCreatedSites, registerStudioRoutes } from "./new-site.ts";
import type { Newsletter } from "./newsletter.ts";
import { registerOutreachRoutes } from "./newsletter-routes.ts";
import { llmsTxt, pageMarkdown, pageOfMarkdown } from "./page-markdown.ts";
import { PEOPLE_COOKIE, type People, PeopleError } from "./people.ts";
import { PEOPLE_STATUS, registerPeopleRoutes } from "./people-routes.ts";
import {
  publishableRoutes,
  type Route,
  renderedNotFound,
  renderedPage,
  resolveRoute,
  routesOf,
} from "./preview.ts";
import { draftSince, saveVersion } from "./save-version.ts";
import { finishSearch, indexOf, isSearchPage, searchPages } from "./search.ts";
import { SIGN_IN_HEADERS, sentPage } from "./sign-in-pages.ts";
import { type Site, siteTreeProblem } from "./site.ts";
import { publishStatic } from "./static-branch.ts";
import type { Stats } from "./stats.ts";
import type { Store } from "./store.ts";
import { cartMessage, finishStore, isShop } from "./store-page.ts";
import { readCart, registerStoreRoutes } from "./store-routes.ts";
import { registerWebhookRoutes } from "./webhook-routes.ts";
import type { Webhooks } from "./webhooks.ts";

/** Redirects are kept as people read them; a path that cannot be decoded is taken as it is. */
function decodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export interface EngineOptions {
  /** The first site is the default when a request names none. */
  sites: Site[];
  auth: Auth;
  version: string;
  /** Keeps a site in step with its Git remote; its host may call `/_hooks/git`. */
  follow?: Follow;
  /** Waits until what a request changed is kept for good. Fails when this server may not any more. */
  saved?: () => Promise<void>;
  /** Accounts people sign in to the Studio with. Without it only tokens and links work. */
  people?: People;
  /** Where what visitors send with the site's forms is kept. Without it forms go nowhere. */
  inbox?: FormInbox;
  /** Visitors with an account on the default site. Only for a public server. */
  members?: Members;
  newsletter?: Newsletter;
  automations?: Automations;
  store?: Store;
  /** Counts the visits of the default site. Only for a public server. */
  stats?: Stats;
  /** Tells other programs what happens on the default site. */
  webhooks?: Webhooks;
  /** The provider, model and key of the built-in assistant. Without it there is none. */
  ai?: AiSettings;
  /** The default site's own code that runs on the server. */
  functions?: Functions;
  /** Coding agents on this computer, for the Studio's chat. Only for a person's own Engine. */
  localAgents?: LocalAgents;
  /** Copies of the default site to work in. */
  drafts?: Drafts;
  /** Keys for agents that connect from outside. */
  agents?: AgentKeys;
  /** Tells people about it by email. */
  sendMail?: SendMail | undefined;
  /** Serve the Studio and the canvas. Default true. */
  studio?: boolean;
  studioAssets?: AssetSource;
  canvasAssets?: AssetSource;
  /**
   * Serve site pages in a sandbox (an opaque origin). Default true. Pages can hold
   * scripts written by anyone who may edit content; without this, a previewed page would
   * run on the Engine's own origin and could use the Studio's session. Turn it off only
   * where the Engine is the public web server of the site (`pagestead start`). With the Studio
   * on, pages are still sandboxed there for a browser that has a session to protect.
   */
  sandboxPreview?: boolean;
  /**
   * Believe `X-Forwarded-Proto` and `X-Forwarded-For`. Only for an Engine that can be
   * reached through its reverse proxy alone: anyone who can connect directly could
   * otherwise claim any address and scheme they like.
   */
  trustProxy?: boolean;
  /**
   * Public address of the site ("https://example.com") for sitemap.xml and robots.txt.
   * Without it the address each request came to is used.
   */
  siteUrl?: string;
  /** Called with one line of JSON per finished request. */
  requestLog?: (line: string) => void;
}

interface SocketData {
  site: Site;
  principal: EnginePrincipal;
  connection?: Connection;
  /** Ends this socket's subscription to the site's components. */
  unsubscribe?: () => void;
}

interface Upgrader {
  upgrade(request: Request, options: { data: SocketData }): boolean;
}

type Env = {
  Bindings: { server?: Upgrader; ip?: string; url?: string };
  Variables: {
    /** Whoever asks, with what they may do to `site`. */
    principal: EnginePrincipal;
    site: Site;
    /** The same with what they may do anywhere: in drafts, for an agent that is kept to those. */
    caller: EnginePrincipal;
    /** `site` is a draft and not a site of this Engine. */
    inDraft: boolean;
  };
};

/** What somebody may do to the site itself. */
const onSite = (principal: EnginePrincipal): EnginePrincipal =>
  principal.draftsOnly ? { ...principal, permissions: READ_ONLY } : principal;

/** What GitHub says it sends at most. */
const HOOK_BODY_LIMIT = 25 * 1024 * 1024;
/** A ticket asked for over the API is redeemed by the same program a moment later. */
const SHORT_TICKET_MS = 60_000;
const API_BODY_LIMIT = 2 * 1024 * 1024;
const MCP_BODY_LIMIT = 8 * 1024 * 1024;
/**
 * The routes whose body is or carries files, and how large each lets it be. Everything else under
 * /_api is JSON and keeps the small limit; the route's own check gives the exact answer.
 */
const UPLOAD_BODY_LIMITS: Record<string, number> = {
  "/_api/fonts/upload": MAX_FONT_BYTES,
  "/_api/media/upload": MAX_MEDIA_BYTES,
  "/_api/ai/chat": AI_BODY_BYTES,
  "/_api/files": MAX_ARCHIVE_BYTES,
};
const PROTECTED = /^\/_(api|sync|mcp|auth)(\/|$)/;
const NEEDS_LOGIN = /^\/_(api|sync|mcp)(\/|$)/;

const COMMAND_STATUS: Record<CommandError["code"], 400 | 403 | 404 | 409 | 422> = {
  invalid_input: 400,
  forbidden: 403,
  unknown_command: 404,
  rejected: 409,
  invalid_result: 422,
};

const LIBRARY_STATUS: Record<LibraryError["code"], 400 | 409 | 413> = {
  invalid_id: 400,
  too_large: 413,
  too_many: 409,
  name_taken: 409,
};

const GIT_STATUS: Record<GitError["code"], 401 | 409 | 500 | 502 | 503> = {
  not_installed: 503,
  not_a_repo: 409,
  nothing_to_commit: 409,
  conflict: 409,
  rejected: 409,
  // The remote refused our credentials; the caller's own token was fine.
  auth: 502,
  failed: 500,
};

const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/**
 * A remote URL as it may be shown. `https://user:token@host/repo.git` is a common way to
 * store a credential, and the list of remotes is readable with the read-only token.
 */
function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
}

/** What an agent gets beside the document: drafts, and eyes when the Engine can be opened at `url`. */
export interface AgentWorkplace {
  drafts?: Drafts | undefined;
  /** Address this Engine answers at on this machine, from the machine itself. */
  url?: string | undefined;
  /** The draft that is worked in, when it is one. */
  draft?: Draft | undefined;
  /** The server functions, when it is their site that is worked on. */
  functions?: Functions | undefined;
}

/** The check-up of a site: of what it would publish now. */
export async function auditOf(site: Site, functions?: Functions): Promise<AuditIssue[]> {
  const { doc } = site;
  const kit = site.components.publish;
  const files = await listPublic(site.dir);
  return auditSite(
    doc,
    (route) => renderedPage(route.doc, route.page.id, kit, route.entry?.id).html,
    (pathname) => files.has(decodedPath(pathname)) || (functions?.has(pathname) ?? false),
  );
}

async function listPublic(dir: string): Promise<Set<string>> {
  const root = join(dir, "public");
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return new Set(
    entries
      .filter((entry) => entry.isFile())
      .map(
        (entry) => `/${relative(root, join(entry.parentPath, entry.name)).replaceAll(sep, "/")}`,
      ),
  );
}

export function mcpHostFor(
  site: Site,
  principal: EnginePrincipal,
  place: AgentWorkplace = {},
): McpHost {
  const { drafts, url, draft } = place;
  // Whoever holds the token, what arrives over MCP was done by an agent, and the change
  // log (and later the commit's co-author line) should say so.
  const actor =
    principal.actor.kind === "agent"
      ? principal.actor
      : { kind: "agent" as const, id: "mcp", name: "MCP agent" };
  const { permissions } = draft ? principal : onSite(principal);
  const caller = { actor, permissions };
  return {
    getDoc: () => site.server.doc,
    execute: (name, input) => site.server.execute(caller, name, input),
    executeBatch: (steps, ids) => site.server.executeBatch(caller, steps, ids),
    registry: site.registry,
    site: { name: site.name },
    components: () => site.components.state.components,
    permissions,
    code: agentCode(
      site,
      {
        name: actor.name ?? actor.id,
        may: mayWriteCode({ ...principal, permissions }),
      },
      { functions: draft ? undefined : place.functions },
    ),
    audit: async () => (await auditOf(site, place.functions)).map(auditLine),
    ...lookFor(site, place),
    ...(drafts && !draft ? { drafts: agentDrafts(drafts, principal, url) } : {}),
    ...(principal.draftsOnly && !draft ? { draftsOnly: true } : {}),
  };
}

/** Pages are opened over the Engine's own address, as a visitor's browser would. */
export function lookFor(site: Site, { url, draft }: AgentWorkplace): Pick<McpHost, "look"> {
  if (url === undefined || !findBrowser()) return {};
  return {
    look: async (path, widths) => {
      await site.flush();
      const at = draft
        ? `${url}${previewPath(draft)}${path}`
        : `${url}${path}${path.includes("?") ? "&" : "?"}site=${encodeURIComponent(site.id)}`;
      return look(at, widths);
    },
  };
}

function agentDrafts(
  drafts: Drafts,
  principal: EnginePrincipal,
  url: string | undefined,
): NonNullable<McpHost["drafts"]> {
  const shown = (draft: Draft): McpDraft => ({
    id: draft.id,
    name: draft.name,
    by: draft.by,
    createdAt: draft.createdAt,
    ready: draft.review !== undefined,
    preview: `${url ?? ""}${previewPath(draft)}/`,
  });
  const writes = hasPermission(principal, "content.write");
  return {
    list: async () => (await drafts.all()).map(shown),
    compare: (id) => drafts.changes(id),
    async host(id) {
      const draft = await drafts.get(id);
      const site = await drafts.siteOf(id);
      if (!site) throw new DraftError("not_found", `there is no draft ${id}`);
      return mcpHostFor(site, principal, { url, draft });
    },
    ...(writes
      ? {
          create: async (name) =>
            shown(await drafts.create({ name, by: principal.actor.name ?? "MCP agent" })),
          submit: async (id, note) => shown(await drafts.setReview(id, note)),
        }
      : {}),
  };
}

function fileResponse(asset: Asset, headers: Record<string, string>): Response {
  return new Response(Bun.file(asset.file), {
    headers: { "Content-Type": asset.type, ...headers },
  });
}

/** A file that can change on disk: validated by its time and size, which is what changes. */
async function revalidatedFile(
  request: Request,
  asset: Asset,
  headers: Record<string, string>,
): Promise<Response> {
  const info = await stat(asset.file).catch(() => undefined);
  if (!info) return fileResponse(asset, headers);
  const etag = `W/"${info.size.toString(36)}-${Math.trunc(info.mtimeMs).toString(36)}"`;
  return notModified(request, etag, headers) ?? fileResponse(asset, { ...headers, ETag: etag });
}

// Component files are immutable byte arrays that live as long as their build does.
const encodedCode = new WeakMap<object, Encoded>();

export function createApp(options: EngineOptions): Hono<Env> {
  const { auth, people, follow, drafts, agents } = options;
  const sites = new Map(options.sites.map((site) => [site.id, site]));
  const defaultSite = options.sites[0];
  const studioOn = options.studio ?? true;
  const sandboxPreview = options.sandboxPreview ?? true;
  const publicAssets = new Map<string, AssetSource>();
  const siteImages = new Map<string, SiteImages>();
  const imagesOf = (site: { id: string; dir: string }): SiteImages => {
    let images = siteImages.get(site.id);
    if (!images) {
      images = new SiteImages(site.dir);
      siteImages.set(site.id, images);
    }
    return images;
  };
  const app = new Hono<Env>();

  app.onError((error, c) => {
    if (error instanceof CommandError)
      return c.json(
        errorBody(error.code, error.message, error.details),
        COMMAND_STATUS[error.code] ?? 400,
      );
    if (error instanceof GitError)
      return c.json(errorBody(`git_${error.code}`, error.message), GIT_STATUS[error.code] ?? 500);
    if (error instanceof LibraryError)
      return c.json(errorBody(error.code, error.message), LIBRARY_STATUS[error.code] ?? 400);
    if (error instanceof DraftError)
      return c.json(errorBody(error.code, error.message), DRAFT_STATUS[error.code]);
    if (error instanceof PeopleError)
      return c.json(errorBody(error.code, error.message), PEOPLE_STATUS[error.code]);
    console.error(error);
    return c.json(errorBody("internal_error", "the Engine hit an unexpected error"), 500);
  });

  const trustProxy = options.trustProxy ?? false;
  const requestLog = options.requestLog;
  const address = (c: Context<Env>) =>
    // The nearest proxy appends the address it saw, so the last entry is the one that
    // proxy vouches for; anything before it was supplied by the client.
    (trustProxy ? c.req.header("x-forwarded-for") : undefined)?.split(",").at(-1)?.trim() ||
    c.env?.ip ||
    null;
  const whoIs = async (headers: Headers) =>
    auth.authenticate(headers) ??
    (await agents?.principal(headers)) ??
    // A bad token is refused, whatever cookie came with it.
    (headers.has("authorization") ? undefined : await people?.principal(headers));
  if (requestLog)
    app.use(async (c, next) => {
      const started = performance.now();
      await next();
      requestLog(
        JSON.stringify({
          time: new Date().toISOString(),
          method: c.req.method,
          // The path only: a query string can hold a sign-in ticket.
          path: new URL(c.req.url).pathname,
          status: c.res.status,
          ms: Math.round((performance.now() - started) * 10) / 10,
          ip: address(c),
        }),
      );
    });

  // For a container's health check or a load balancer's probe, which know neither a
  // token nor the site's host name. It says that the process answers and nothing more.
  app.get("/_health", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ status: "ok" });
  });

  // The Git host tells of a push. Its call is signed; it can ask for nothing but a look.
  if (follow?.acceptsCalls)
    app.post("/_hooks/git", bodyLimit({ maxSize: HOOK_BODY_LIMIT }), async (c) => {
      if (!follow.verify(c.req.raw.headers, await c.req.text()))
        return c.json(errorBody("unauthorized", "the signature of this call is not right"), 401);
      void follow.check(true);
      return c.json({ accepted: true }, 202);
    });

  // Headers every response carries unless its route chose stricter ones.
  app.use(async (c, next) => {
    await next();
    const headers = c.res.headers;
    headers.set("X-Content-Type-Options", "nosniff");
    if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "no-referrer");
    if (!headers.has("Content-Security-Policy"))
      headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    if (!headers.has("X-Frame-Options")) headers.set("X-Frame-Options", "SAMEORIGIN");
  });

  // An answer says that something was done, so it waits until that is kept.
  const { saved } = options;
  if (saved)
    app.use(async (c, next) => {
      await next();
      const reads = c.req.method === "GET" || c.req.method === "HEAD";
      // Links in emails change something too, and they are all the Engine's own addresses.
      if (reads && !c.req.path.startsWith("/_")) return;
      try {
        await saved();
      } catch {
        if (reads) return;
        c.res = undefined;
        c.res = c.json(errorBody("moved", "another server has this site now; try again"), 503);
      }
    });

  // DNS rebinding: a hostile page can make its own domain resolve to 127.0.0.1, and the
  // browser then treats this server as that domain. The Host header gives it away.
  app.use(async (c, next) => {
    const host = c.req.header("host");
    if (!auth.hostAllowed(host))
      return c.json(
        errorBody("bad_host", "this host name is not allowed to reach the Engine"),
        403,
      );
    const origin = c.req.header("origin");
    const method = c.req.method;
    const guarded = PROTECTED.test(c.req.path) || (method !== "GET" && method !== "HEAD");
    // A visitor's form comes from the site, wherever a copy of it is; it needs no session.
    // The site's own functions answer whoever they like, and never see a session either.
    const form =
      c.req.path.startsWith(FORMS_PATH) || options.functions?.has(new URL(c.req.url).pathname);
    // A page in a sandbox: it is told how to try what it asks for.
    const inSandbox =
      origin === "null" && [MEMBER_PATH, STORE_PATH].some((path) => c.req.path.startsWith(path));
    if (
      origin !== undefined &&
      guarded &&
      !form &&
      !inSandbox &&
      !auth.originAllowed(origin, host ?? "")
    )
      return c.json(errorBody("bad_origin", "requests from this origin are not allowed"), 403);
    await next();
  });

  app.use(async (c, next) => {
    if (!NEEDS_LOGIN.test(c.req.path)) return next();
    const principal = await whoIs(c.req.raw.headers);
    if (!principal) {
      c.header("WWW-Authenticate", 'Bearer realm="cms"');
      return c.json(errorBody("unauthorized", "a valid token or Studio session is required"), 401);
    }
    const id = c.req.query("site") ?? c.req.header("x-cms-site");
    const own = id === undefined ? defaultSite : sites.get(id);
    const site = own ?? (await drafts?.siteOf(id ?? ""));
    c.set("caller", principal);
    c.set("inDraft", own === undefined);
    c.set("principal", own === undefined ? principal : onSite(principal));
    if (!site) return c.json(errorBody("unknown_site", `no site named ${id ?? "(default)"}`), 404);
    c.set("site", site);
    await next();
  });

  const shownRemotes = async (repo: Site["repo"]) =>
    (await repo.remotes()).map((remote) => ({ ...remote, url: withoutCredentials(remote.url) }));

  const tooLarge = (c: Context) =>
    c.json(errorBody("too_large", "the request body is too large"), 413);
  const apiLimit = bodyLimit({ maxSize: API_BODY_LIMIT, onError: tooLarge });
  const uploadLimits = new Map(
    Object.entries(UPLOAD_BODY_LIMITS).map(([path, maxSize]) => [
      path,
      bodyLimit({ maxSize, onError: tooLarge }),
    ]),
  );
  app.use("/_api/*", (c, next) =>
    ((c.req.method === "POST" && uploadLimits.get(c.req.path)) || apiLimit)(c, next),
  );
  app.use("/_auth/*", bodyLimit({ maxSize: 4096, onError: tooLarge }));
  app.use("/_mcp", bodyLimit({ maxSize: MCP_BODY_LIMIT, onError: tooLarge }));
  app.use("/_api/*", async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  const need =
    (permission: Permission): MiddlewareHandler<Env> =>
    async (c, next) => {
      if (!hasPermission(c.var.principal, permission))
        return c.json(errorBody("forbidden", `this requires the ${permission} permission`), 403);
      await next();
    };

  /** The JSON body of a request, `{}` when there is none; undefined when it is not JSON. */
  async function readJson(c: Context<Env>): Promise<unknown> {
    const text = await c.req.text();
    if (text.trim() === "") return {};
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  // --- Studio session -------------------------------------------------------------

  const secure = (c: Context<Env>) =>
    new URL(c.req.url).protocol === "https:" ||
    (trustProxy && c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() === "https");

  app.get("/_auth/open", (c) => {
    const principal = auth.redeemTicket(c.req.query("ticket") ?? "");
    if (!principal)
      return c.text(
        "This sign-in link has been used or has expired. Run `pagestead dev` again for a new one.",
        401,
      );
    c.header("Set-Cookie", sessionCookie(auth.createSession(principal), secure(c)));
    c.header("Cache-Control", "no-store");
    return c.redirect("/_studio/", 303);
  });

  app.post("/_auth/session", (c) => {
    // Bearer only: a cookie must not be able to mint further sessions.
    const principal = c.req.header("authorization")
      ? auth.authenticate(c.req.raw.headers)
      : undefined;
    if (!principal)
      return c.json(errorBody("unauthorized", "a valid bearer token is required"), 401);
    c.header("Set-Cookie", sessionCookie(auth.createSession(principal), secure(c)));
    c.header("Cache-Control", "no-store");
    return c.json({ role: principal.role });
  });

  // For a program that already holds the owner token and has to sign a browser window
  // in (the desktop shell): it asks for a ticket here and opens `/_auth/open?ticket=…`,
  // so the token itself never appears in an address. Bearer only, owner only: a Studio
  // session must not be able to mint sign-in links, and neither may a scoped token.
  app.post("/_auth/ticket", (c) => {
    const principal = c.req.header("authorization")
      ? auth.authenticate(c.req.raw.headers)
      : undefined;
    c.header("Cache-Control", "no-store");
    if (!principal)
      return c.json(errorBody("unauthorized", "a valid bearer token is required"), 401);
    if (principal.role !== "owner")
      return c.json(errorBody("forbidden", "only the owner token can ask for a ticket"), 403);
    return c.json({ ticket: auth.createTicket(SHORT_TICKET_MS) });
  });

  if (people && studioOn)
    registerPeopleRoutes(app, {
      auth,
      people,
      need,
      readJson,
      errorBody,
      whoIs,
      secure,
      siteName: () => defaultSite?.name ?? "the site",
      address: (c) => address(c) ?? "",
    });

  app.get("/_api/me", (c) => {
    const { role, person, permissions } = c.var.principal;
    return c.json({
      role,
      person: person ?? null,
      permissions: permissions === "*" ? "*" : [...permissions],
      // Whether there are accounts to manage here at all.
      accounts: people !== undefined && studioOn,
    });
  });

  // --- Sync -------------------------------------------------------------------------

  app.get("/_sync", (c) => {
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket")
      return c.json(errorBody("upgrade_required", "connect to /_sync with a WebSocket"), 426);
    const data: SocketData = { site: c.var.site, principal: c.var.principal };
    if (!c.env.server?.upgrade(c.req.raw, { data }))
      return c.json(errorBody("upgrade_failed", "the WebSocket handshake failed"), 400);
    // Bun has taken the connection over; this response is never sent.
    return new Response(null);
  });

  // --- REST -------------------------------------------------------------------------

  app.get("/_api/sites", (c) =>
    c.json({
      sites: options.sites.map((site) => ({
        id: site.id,
        name: site.name,
        pages: Object.keys(site.doc.pages).length,
        problems: site.problems.length,
      })),
    }),
  );

  app.get("/_api/site", (c) => {
    const site = c.var.site;
    const doc = site.doc;
    return c.json({
      id: site.id,
      name: site.name,
      version: options.version,
      role: c.var.principal.role,
      seq: site.server.seq,
      pages: Object.values(doc.pages)
        .map((page) => ({ id: page.id, path: page.path, title: page.title }))
        .sort((a, b) => (a.path < b.path ? -1 : 1)),
      breakpoints: Object.values(doc.breakpoints),
      counts: {
        nodes: Object.keys(doc.nodes).length,
        classes: classSources(doc).length,
        baseStyles: tagSources(doc).length,
        tokens: Object.keys(doc.tokens).length,
      },
      problems: site.problems,
    });
  });

  app.get("/_api/commands", (c) =>
    c.json({
      commands: c.var.site.registry.list().map((def) => ({
        name: def.name,
        description: def.description,
        permission: def.permission,
        destructive: def.destructive,
        inputSchema: z.toJSONSchema(def.input, { io: "input", unrepresentable: "any" }),
      })),
    }),
  );

  app.post("/_api/commands/:name", async (c) => {
    const input = await readJson(c);
    if (input === undefined)
      return c.json(errorBody("invalid_input", "the request body is not valid JSON"), 400);
    const { site, principal } = c.var;
    const done = site.server.execute(principal, c.req.param("name"), input);
    return c.json({ seq: done.seq, transactionId: done.tx.id, result: done.result ?? null });
  });

  app.get("/_api/history", async (c) => {
    const site = c.var.site;
    await site.flush();
    const number = (name: string) => {
      const value = Number(c.req.query(name));
      return c.req.query(name) !== undefined && Number.isFinite(value) ? value : undefined;
    };
    const kind = c.req.query("actorKind");
    const entries = await site.store.history({
      limit: number("limit"),
      beforeSeq: number("beforeSeq"),
      since: number("since"),
      until: number("until"),
      actorId: c.req.query("actorId"),
      actorKind: kind === "user" || kind === "agent" || kind === "system" ? kind : undefined,
      command: c.req.query("command"),
    });
    return c.json({ entries });
  });

  // --- Git --------------------------------------------------------------------------

  app.get("/_api/git/status", async (c) => {
    const repo = c.var.site.repo;
    if (!(await repo.isRepo())) return c.json({ isRepo: false });
    return c.json({
      isRepo: true,
      ...(await repo.status()),
      remotes: await shownRemotes(repo),
      // Versions saved here are pushed, and what is pushed comes in, without anybody asking.
      follows: follow?.site === c.var.site,
    });
  });

  // What "Save version" would write if no message is given, for the Studio to show first.
  app.get("/_api/git/draft", async (c) => {
    const site = c.var.site;
    await site.flush();
    const draft = await draftSince(site);
    return c.json({ subject: draft.subject, body: draft.body });
  });

  app.get("/_api/git/remotes", async (c) => {
    const repo = c.var.site.repo;
    return c.json({ remotes: (await repo.isRepo()) ? await shownRemotes(repo) : [] });
  });

  // Where "Publish" pushes to. Only `origin`: the one remote the Studio knows about.
  app.put("/_api/git/remote", need("publish"), async (c) => {
    const body = await readJson(c);
    const url = (body as { url?: unknown } | undefined)?.url;
    if (typeof url !== "string" || url.trim() === "")
      return c.json(errorBody("invalid_input", 'the body must be {"url": "…"}'), 400);
    const repo = c.var.site.repo;
    if (!(await repo.isRepo())) await repo.init();
    // Validated by @pagestead/git: transports that can run a program are refused there.
    await repo.setRemote("origin", url.trim());
    return c.json({ remotes: await shownRemotes(repo) });
  });

  app.get("/_api/git/log", async (c) => {
    const repo = c.var.site.repo;
    if (!(await repo.isRepo())) return c.json({ commits: [] });
    const limit = Math.min(500, Math.max(1, Math.trunc(Number(c.req.query("limit")) || 50)));
    return c.json({ commits: await repo.log({ limit }) });
  });

  // "Save version". Anyone who can change something can save it.
  app.post("/_api/git/commit", need("content.write"), async (c) => {
    const body = await readJson(c);
    const given = (body as { message?: unknown } | undefined)?.message;
    const { site } = c.var;
    const { person } = c.var.principal;
    const commit = await saveVersion(site, {
      ...(typeof given === "string" ? { message: given } : {}),
      ...(person ? { author: { name: person.name, email: person.email } } : {}),
    });
    if (!commit)
      return c.json({
        committed: false,
        reason: "nothing_to_commit",
        message: "there is nothing to save",
      });
    if (follow?.site === site) void follow.check(true);
    if (site === defaultSite)
      options.webhooks?.send("version", {
        version: { hash: commit.hash, message: commit.message.split("\n", 1)[0] },
      });
    return c.json({ committed: true, commit });
  });

  app.post("/_api/git/push", need("publish"), async (c) => {
    if (c.var.inDraft)
      return c.json(
        errorBody("is_draft", "this is a draft; put it on the site first, then publish"),
        409,
      );
    const body = ((await readJson(c)) ?? {}) as { remote?: string; branch?: string };
    await c.var.site.repo.push({ remote: body.remote, branch: body.branch });
    if (c.var.site === defaultSite) options.webhooks?.send("publish", {});
    // The site is published by now; what a static host gets is told apart, also when it fails.
    try {
      return c.json({ pushed: true, static: (await publishStatic(c.var.site)) ?? null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ pushed: true, static: { error: message } });
    }
  });

  // A pull that would conflict changes nothing: `conflicts` names the files and `theirs`
  // the version that clashes, to hand to /_api/git/pull/resolve.
  app.post("/_api/git/pull", need("publish"), async (c) => {
    const body = ((await readJson(c)) ?? {}) as { remote?: string; branch?: string };
    const site = c.var.site;
    // The files are read once, when Git is done with them, not while it works: the
    // caller sees the pulled content at once and no half-merged state is ever read.
    const result = await site.whileFilesMove(() =>
      site.repo.pull({ remote: body.remote, branch: body.branch }),
    );
    return c.json({ ...result, problems: site.problems });
  });

  // Settle a conflicting pull for one side, as one merge commit.
  app.post("/_api/git/pull/resolve", need("publish"), async (c) => {
    const body = ((await readJson(c)) ?? {}) as {
      keep?: unknown;
      expect?: unknown;
      remote?: string;
      branch?: string;
    };
    const { keep, expect } = body;
    if (
      (keep !== "mine" && keep !== "theirs") ||
      (expect !== undefined && typeof expect !== "string")
    )
      return c.json(
        errorBody(
          "invalid_input",
          'the body must be {"keep": "mine" | "theirs", "expect"?: "<commit>"}',
        ),
        400,
      );
    const site = c.var.site;
    const result = await site.whileFilesMove(() =>
      site.repo.resolvePull({
        keep,
        expect,
        remote: body.remote,
        branch: body.branch,
        // Decided before any file moves: a combination that is not a site is not used.
        check: siteTreeProblem,
      }),
    );
    const [commit] = await site.repo.log({ limit: 1 });
    return c.json({ ...result, commit: commit ?? null, problems: site.problems });
  });

  // --- Library ------------------------------------------------------------------------

  // Reading is open to whoever may read the site; the built-in items are the Studio's own.
  app.get("/_api/library", async (c) => {
    const site = c.var.site;
    const { items, unreadable } = await site.library.list();
    site.noteLibrary(unreadable);
    return c.json({ items, hidden: hiddenOf(site.doc.site.site?.settings ?? {}) });
  });

  app.put("/_api/library/items/:id", need("design.write"), async (c) => {
    const id = c.req.param("id");
    if (!isLibraryId(id))
      return c.json(errorBody("invalid_id", "this is not a valid library item id"), 400);
    const parsed = LibraryItemInput.safeParse(await readJson(c));
    if (!parsed.success)
      return c.json(
        errorBody(
          "invalid_input",
          "the body must be {name, category, node}",
          parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        ),
        400,
      );
    return c.json({ item: await c.var.site.library.put(id, parsed.data) });
  });

  app.delete("/_api/library/items/:id", need("design.write"), async (c) => {
    const id = c.req.param("id");
    if (!isLibraryId(id))
      return c.json(errorBody("invalid_id", "this is not a valid library item id"), 400);
    if (!(await c.var.site.library.remove(id)))
      return c.json(errorBody("not_found", "no such library item"), 404);
    return c.json({ removed: true });
  });

  app.put("/_api/library/hidden", need("design.write"), async (c) => {
    const parsed = HiddenInput.safeParse(await readJson(c));
    if (!parsed.success)
      return c.json(errorBody("invalid_input", "the body must be {hidden: string[]}"), 400);
    const { site, principal } = c.var;
    const hidden = [...new Set(parsed.data.hidden)].sort();
    if (JSON.stringify(hidden) !== JSON.stringify(hiddenOf(site.doc.site.site?.settings ?? {})))
      // `site.update` is an admin command because it can change anything about the site.
      // This route can change one key and nothing else, which is a design decision like
      // saving an item is, so `design.write` (checked above) is what it asks for; the
      // change is still made by the caller, as a command, and is theirs to undo.
      site.server.execute(
        { actor: principal.actor, permissions: "*" },
        "site.update",
        hidden.length > 0 ? { set: { [HIDDEN_SETTING]: hidden } } : { unset: [HIDDEN_SETTING] },
      );
    return c.json({ hidden });
  });

  // Library categories, the template list and "New site" (new-site.ts).
  const given = registerImportRoutes(app, {
    need,
    readJson,
    errorBody,
    codeChanged: async (site) => {
      await site.components.refresh();
      if (site === defaultSite) await options.functions?.refresh();
    },
  });
  registerStudioRoutes(app, { need, readJson, errorBody, sites, list: options.sites, given });

  // The site's code components: tag, name, file, the props the Inspector may edit, and
  // the module the canvas loads them from. The Studio gets the same over its socket.
  app.get("/_api/components", (c) => c.json(c.var.site.components.state));

  registerFontRoutes(app, { need, errorBody, readJson });
  registerMediaRoutes(app, { need, errorBody });
  const { stats } = options;
  app.get("/_api/audit", need("design.read"), async (c) => {
    const { site } = c.var;
    return c.json({
      issues: await auditOf(site, site === defaultSite ? options.functions : undefined),
    });
  });
  app.get("/_api/stats", need("design.read"), (c) => {
    const days = Number(c.req.query("days") ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 400)
      return c.json(errorBody("invalid_input", "days is a number from 1 to 400"), 400);
    return c.json(stats ? { on: true, ...stats.view(days) } : { on: false });
  });

  if (options.inbox && defaultSite)
    registerFormRoutes(app, {
      need,
      errorBody,
      readJson,
      site: defaultSite,
      inbox: options.inbox,
      sendMail: options.sendMail,
      onMessage: (message) => {
        stats?.form(message.formName);
        const email = message.values.find(({ value }) => FORM_EMAIL.test(value))?.value;
        const { newsletter } = options;
        if (email && newsletter && formSettings(defaultSite.doc, message.formId).newsletter)
          newsletter
            .ask(email, message.values.find(({ name }) => name === "name")?.value)
            .catch((error: unknown) =>
              console.error(
                `the newsletter did not ask: ${error instanceof Error ? error.message : error}`,
              ),
            );
        options.webhooks?.send("form", {
          form: { id: message.formId, name: message.formName },
          page: message.page,
          values: message.values,
        });
      },
      address,
      originOf: (c) => originOf(c),
    });

  if (defaultSite)
    registerOutreachRoutes(app, {
      need,
      errorBody,
      readJson,
      site: defaultSite,
      newsletter: options.newsletter,
      automations: options.automations,
    });
  /** Where the site is, for links in emails and for coming back from a payment. */
  const homeOf = (c: Context<Env>): string | undefined =>
    siteBase(options.siteUrl) ??
    siteUrl(defaultSite!.doc) ??
    // Whoever asks says what the host is called. With any name allowed, a link in an
    // email could be made to lead anywhere.
    (auth.anyHost ? undefined : originOf(c));
  if (defaultSite)
    registerMemberRoutes(app, {
      need,
      errorBody,
      readJson,
      site: defaultSite,
      members: options.members,
      sendMail: options.sendMail,
      onMember: (event) => options.webhooks?.send("member", { member: event }),
      address,
      secure: (c) => secure(c),
      homeOf,
    });
  if (defaultSite)
    registerStoreRoutes(app, {
      need,
      errorBody,
      readJson,
      site: defaultSite,
      store: options.store,
      address,
      secure: (c) => secure(c),
      homeOf,
    });

  registerCodeRoutes(app, {
    need,
    errorBody,
    readJson,
    functions: options.functions,
    defaultSite,
  });
  if (options.webhooks)
    registerWebhookRoutes(app, { need, errorBody, readJson, webhooks: options.webhooks });
  if (options.ai)
    registerAiRoutes(app, {
      need,
      errorBody,
      readJson,
      settings: options.ai,
      localAgents: options.localAgents,
      functionsOf: (site) => (site === defaultSite ? options.functions : undefined),
      urlOf: (c) => (c as unknown as Context<Env>).env?.url,
      look: async (c) => {
        const { site, inDraft } = (c as unknown as Context<Env>).var;
        const url = (c as unknown as Context<Env>).env?.url;
        return {
          audit: async () => (await auditOf(site)).map(auditLine),
          ...lookFor(site, { url, draft: inDraft ? await drafts?.get(site.id) : undefined }),
        };
      },
    });
  registerDraftRoutes(app, {
    need,
    errorBody,
    readJson,
    drafts,
    agents,
    onVersion: async () => {
      if (follow && follow.site === defaultSite) void follow.check(true);
      const [commit] = (await defaultSite?.repo.log({ limit: 1 })) ?? [];
      if (commit)
        options.webhooks?.send("version", {
          version: { hash: commit.hash, message: commit.message.split("\n", 1)[0] },
        });
    },
  });
  registerContentRoutes(app, {
    need,
    errorBody,
    siteOf: (c) => {
      const id = c.req.query("site") ?? c.req.header("x-cms-site");
      return id === undefined ? defaultSite : sites.get(id);
    },
  });

  app.all("/_api/*", (c) => c.json(errorBody("not_found", "no such API route"), 404));

  // --- MCP --------------------------------------------------------------------------

  // An agent that was started for a chat has a token for that chat and nothing else.
  if (options.localAgents) {
    const { localAgents } = options;
    app.use(AGENT_MCP_PATH, bodyLimit({ maxSize: MCP_BODY_LIMIT, onError: tooLarge }));
    app.all(AGENT_MCP_PATH, (c) => localAgents.handle(c.req.raw));
  }

  app.all("/_mcp", async (c) => {
    const { site, caller, inDraft } = c.var;
    const place: AgentWorkplace = {
      url: c.env?.url,
      draft: inDraft ? await drafts?.get(site.id) : undefined,
      drafts: site === defaultSite ? drafts : undefined,
      functions: site === defaultSite ? options.functions : undefined,
    };
    const host = mcpHostFor(site, caller, place);
    return createMcpHttpHandler(() => host)(c.req.raw);
  });

  // --- Studio and canvas --------------------------------------------------------------

  const missingBuild = (c: Context<Env>, what: string, app_: string) =>
    c.text(
      `The ${what} has not been built, so there is nothing to serve here yet.\n` +
        `Build it with:  bun run --cwd apps/${app_} build\n` +
        "then reload this page. The site itself and the API work without it.\n",
      503,
    );

  /** `self` in a policy does not always cover a sandboxed document, so name the origin too. */
  const draftFile = (site: Site, pathname: string) =>
    folderAssets(join(site.dir, "public")).find(pathname);

  const originOf = (c: Context<Env>) => {
    const url = new URL(c.req.url);
    return `${secure(c) ? "https" : url.protocol.replace(":", "")}://${c.req.header("host") ?? url.host}`;
  };

  const immutable = (path: string) =>
    /(^|\/)assets\//.test(path) ? "public, max-age=31536000, immutable" : "no-cache";

  app.get("/_studio", (c) => c.redirect("/_studio/", 308));
  app.get("/_studio/*", async (c) => {
    if (!studioOn) return c.notFound();
    const assets = options.studioAssets;
    if (!assets) return missingBuild(c, "Studio", "editor");
    const rest = c.req.path.slice("/_studio/".length);
    let asset = rest === "" ? undefined : await assets.find(rest);
    // The Studio routes in the browser: any address that is not a file is the app.
    if (!asset && !/\.[A-Za-z0-9]+$/.test(rest)) asset = await assets.find("index.html");
    if (!asset) return c.notFound();
    if (!asset.type.startsWith("text/html"))
      return fileResponse(asset, { "Cache-Control": immutable(rest) });
    if (people && !(await whoIs(c.req.raw.headers))) {
      c.header("Cache-Control", "no-store");
      return c.redirect("/_auth/login", 303);
    }
    const origin = originOf(c);
    const ws = origin.replace(/^http/, "ws");
    return fileResponse(asset, {
      "Cache-Control": "no-cache",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https: http:",
        "font-src 'self' data:",
        "media-src 'self' data: blob: https:",
        `connect-src 'self' ${ws}`,
        "frame-src 'self'",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
    });
  });

  app.get("/_canvas", (c) => c.redirect("/_canvas/", 308));
  app.get("/_canvas/*", async (c) => {
    if (!studioOn) return c.notFound();
    const assets = options.canvasAssets;
    if (!assets) return missingBuild(c, "canvas", "canvas");
    const rest = c.req.path.slice("/_canvas/".length);
    const asset = await assets.find(rest === "" ? "index.html" : rest);
    if (!asset) return c.notFound();
    // The canvas document has an opaque origin, so its scripts and fonts are
    // cross-origin fetches and need this. These files are public and carry no secrets.
    //
    // The policy below needed no change for code components. `script-src` already names
    // this origin, which is where `/_code/` lives, and a dynamic `import()` is governed
    // by `script-src`, so the canvas can load component modules and nothing else new:
    // still no inline script, no `eval`, no other host. It stays safe to run code a site
    // author wrote because of where it runs, not because of what it is: `sandbox
    // allow-scripts` gives this document an opaque origin, so that code has no cookies,
    // no storage, and (`connect-src 'none'`) no way to call the API or anything else.
    // It is never loaded by the Studio, whose own policy allows scripts from 'self'
    // only and whose code never imports from `/_code/`.
    const cors = { "Access-Control-Allow-Origin": "*" };
    if (!asset.type.startsWith("text/html"))
      return fileResponse(asset, { ...cors, "Cache-Control": immutable(rest) });
    const origin = originOf(c);
    return fileResponse(asset, {
      ...cors,
      "Cache-Control": "no-cache",
      // `sandbox` here, not only on the Studio's <iframe>: even opened directly in a
      // tab, the canvas (which runs site and component code) gets an opaque origin, with
      // no cookies, no storage and no way to call the API.
      "Content-Security-Policy": [
        "sandbox allow-scripts",
        "default-src 'none'",
        `script-src 'self' ${origin}`,
        `style-src 'self' ${origin} 'unsafe-inline'`,
        "img-src * data: blob:",
        "font-src * data:",
        "media-src * data: blob:",
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        `frame-ancestors 'self' ${origin}`,
      ].join("; "),
    });
  });

  // --- Component code ---------------------------------------------------------------

  // The browser half of the site's code components: what the canvas imports and what a
  // published page's islands script loads. Public, like the pages it belongs to (it is
  // the code a visitor's browser runs), and readable from the opaque origins of the
  // canvas and the sandboxed preview, hence the CORS header. Every name carries a hash
  // of its content, so a name alone identifies a file, whichever site it belongs to,
  // and a response never goes stale.
  app.get("/_code/:file", (c) => {
    const name = c.req.param("file");
    for (const site of [...options.sites, ...(drafts?.opened() ?? [])]) {
      const bytes = site.components.file(name);
      if (!bytes) continue;
      let encoded = encodedCode.get(bytes);
      if (!encoded) {
        encoded = encodedBody(bytes);
        encodedCode.set(bytes, encoded);
      }
      return respond(c.req.raw, encoded, {
        type: mimeOf(name),
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }
    return c.json(errorBody("not_found", "no such component file"), 404);
  });

  // The smaller copies of the site's photos that its pages name. Public, as the photos are.
  app.get(`${IMAGE_PATH}*`, async (c) => {
    const id = c.req.query("site") ?? c.req.header("x-cms-site");
    const site = id === undefined ? defaultSite : sites.get(id);
    const bytes = site ? await imagesOf(site).copy(c.req.path) : undefined;
    if (!bytes) return c.json(errorBody("not_found", "no such image"), 404);
    return respond(c.req.raw, encodedBody(bytes), {
      type: "image/webp",
      headers: { "Cache-Control": sandboxPreview ? "no-cache" : "public, max-age=86400" },
    });
  });

  // --- Drafts, as visitors would see them ---------------------------------------------

  // Whoever has the address may look: its key cannot be guessed, and it ends with the draft.
  if (drafts)
    app.get(`${DRAFT_PATH}*`, async (c) => {
      const url = new URL(c.req.url);
      const [key = "", ...rest] = url.pathname.slice(DRAFT_PATH.length).split("/");
      const draft = await drafts.byKey(key);
      const before = rest[0] === SITE_SIDE;
      if (before) rest.shift();
      const site = draft && (before ? drafts.site : await drafts.siteOf(draft.id));
      if (!site) return c.text("This draft does not exist any more.\n", 404);
      const base = `${DRAFT_PATH}${key}${before ? `/${SITE_SIDE}` : ""}`;
      if (rest.length === 0) return c.redirect(`${base}/`, 308);
      const pathname = `/${rest.join("/")}`;
      const headers = {
        "Cache-Control": "no-store",
        "Content-Security-Policy": `${SANDBOX}; frame-ancestors 'self'`,
        "X-Robots-Tag": "noindex",
      };
      if (pathname.startsWith(IMAGE_PATH)) {
        const bytes = await imagesOf(site).copy(pathname);
        if (!bytes) return c.json(errorBody("not_found", "no such image"), 404);
        return new Response(new Uint8Array(bytes), {
          headers: { ...headers, "Content-Type": "image/webp" },
        });
      }
      const route = resolveRoute(site.doc, pathname);
      if (route.kind === "redirect") return c.redirect(`${base}${route.location}`, 307);
      const asset = route.kind === "page" ? undefined : await draftFile(site, pathname);
      if (asset) return fileResponse(asset, { ...headers, "Access-Control-Allow-Origin": "*" });
      const images = await imagesOf(site).current();
      const kit = site.components.publish;
      const page =
        route.kind === "page"
          ? renderedPage(route.doc, route.page.id, kit, route.entry?.id, images)
          : renderedNotFound(versionFor(site.doc, pathname), kit, images);
      const inFrame = url.searchParams.has("frame") ? FRAME_SCRIPT : "";
      return new Response((await withinDraft(page.html, base)) + inFrame, {
        status: route.kind === "page" ? 200 : 404,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    });

  // --- The site itself ----------------------------------------------------------------

  if (studioOn && !sandboxPreview)
    app.use(async (c, next) => {
      await next();
      if (!c.req.path.startsWith("/_")) c.res.headers.append("Vary", "Cookie");
    });

  /** What belongs to the Engine is kept from the site's code, and its answers from the Studio. */
  const callFunction = async (c: Context<Env>, functions: Functions): Promise<Response> => {
    const cookie = c.req.header("cookie");
    const own = [SESSION_COOKIE, PEOPLE_COOKIE, MEMBER_COOKIE];
    const nameOf = (part: string) =>
      part
        .split("=", 1)[0]!
        .trim()
        .replace(/^__(?:Secure|Host)-/, "");
    const request = new Request(c.req.raw);
    const left = (cookie ?? "")
      .split(";")
      .filter((part) => part.trim() && !own.includes(nameOf(part)));
    if (left.length > 0) request.headers.set("cookie", left.join(";").trim());
    else request.headers.delete("cookie");
    const token = request.headers.get("authorization");
    if (token && (await whoIs(new Headers({ authorization: token }))))
      request.headers.delete("authorization");

    const { pathname, search } = new URL(c.req.url);
    // A sandboxed page has no origin of its own, so its calls look like another site's.
    const fromPreview = sandboxPreview && c.req.header("origin") === "null";
    const member = memberOf(c.req.raw.headers, options.members);
    const answer =
      fromPreview && c.req.method === "OPTIONS"
        ? new Response(null, { status: 204 })
        : await functions.fetch(
            request,
            `${originOf(c)}${pathname}${search}`,
            address(c),
            member && {
              id: member.id,
              name: member.name,
              email: member.email,
              groups: member.groups,
            },
          );
    const headers = new Headers(answer.headers);
    headers.delete("set-cookie");
    for (const value of answer.headers.getSetCookie())
      if (!own.includes(nameOf(value))) headers.append("Set-Cookie", value);
    if (fromPreview) {
      headers.set("Access-Control-Allow-Origin", "null");
      headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE");
      const wanted = c.req.header("access-control-request-headers");
      if (wanted) headers.set("Access-Control-Allow-Headers", wanted);
    }
    if (studioOn) headers.set("Content-Security-Policy", `${SANDBOX}; frame-ancestors 'self'`);
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
    return new Response(answer.body, { status: answer.status, headers });
  };

  app.all("*", async (c) => {
    // Everything under "/_" belongs to the Engine; a site page can never shadow it.
    if (c.req.path.startsWith("/_")) return c.json(errorBody("not_found", "no such route"), 404);
    const { functions } = options;
    if (functions?.has(new URL(c.req.url).pathname)) return callFunction(c, functions);
    if (c.req.method !== "GET" && c.req.method !== "HEAD")
      return c.json(errorBody("method_not_allowed", "site pages are read-only"), 405);
    const id = c.req.query("site") ?? c.req.header("x-cms-site");
    const site = id === undefined ? defaultSite : sites.get(id);
    if (!site) return c.text("No such site.\n", 404);
    const url = new URL(c.req.url);
    // Where the Engine is the public server and has the Studio too, visitors get the page
    // as it is, and a browser with a session to protect gets it sandboxed. The two are
    // the same address, so caches are told what makes the difference.
    const cookies = c.req.header("cookie") ?? null;
    const sandboxed =
      sandboxPreview ||
      (studioOn &&
        (readCookie(cookies, SESSION_COOKIE) ?? readCookie(cookies, PEOPLE_COOKIE)) !== undefined);
    // A page is rendered from the document on request and kept until the document or
    // the components change, so it is never stale; a browser or a proxy may keep its
    // copy but has to ask (`ETag`, answered with 304) before using it. `no-cache` in the
    // preview says the same thing and also keeps shared caches out of a dev server.
    const pageHeaders: Record<string, string> = {
      "Cache-Control": sandboxed ? "no-cache" : "public, max-age=0, must-revalidate",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    };
    const html = "text/html; charset=utf-8";
    // Not who works on the site, nor a browser that only gets ready for a page.
    const counted =
      stats &&
      site === defaultSite &&
      !sandboxed &&
      c.req.method === "GET" &&
      site.doc.site.site?.settings.analytics !== false &&
      !/prefetch|prerender|preview/.test(
        `${c.req.header("sec-purpose") ?? ""}${c.req.header("purpose") ?? ""}`,
      );
    const count = (missing: boolean) => {
      if (counted)
        stats.count({
          path: decodedPath(url.pathname),
          ip: address(c),
          userAgent: c.req.header("user-agent") ?? "",
          referer: c.req.header("referer"),
          host: c.req.header("host") ?? url.host,
          campaign: url.searchParams.get("utm_source") ?? undefined,
          missing,
        });
    };
    if (sandboxed) pageHeaders["Content-Security-Policy"] = `${SANDBOX}; frame-ancestors 'self'`;

    const doc = site.doc;
    const kit = site.components.publish;
    // The raw path: Hono's `c.req.path` is already decoded once.
    const pathname = url.pathname;
    const route = resolveRoute(doc, pathname);
    if (route.kind === "redirect") return c.redirect(`${route.location}${url.search}`, 308);
    const images = await imagesOf(site).current();
    if (route.kind === "page") {
      const access = pageAccess(route.page);
      const { members } = options;
      const member = site === defaultSite ? memberOf(c.req.raw.headers, members) : undefined;
      const private_ = { ...pageHeaders, "Cache-Control": "private, no-store" };
      // Who builds the site sees all of it. A cookie alone proves nothing: anybody can send one.
      const insider =
        access !== undefined &&
        (sandboxPreview || (sandboxed && (await whoIs(c.req.raw.headers)) !== undefined));
      const closed = access !== undefined && !insider;
      if (closed && !member) {
        c.header("Cache-Control", "private, no-store");
        return c.redirect(signInFor(route.doc, `${pathname}${url.search}`), 302);
      }
      if (closed && access?.group !== undefined && !member?.groups.includes(access.group))
        return c.body(
          sentPage({
            title: "Not for this account",
            text: `This page is for “${access.group}”.`,
            siteName: site.name,
            back: "/",
          }),
          403,
          SIGN_IN_HEADERS,
        );
      count(false);
      const rendered = renderedPage(route.doc, route.page.id, kit, route.entry?.id, images);
      const personal = isPersonal(rendered.html);
      const searches = isSearchPage(rendered.html);
      const shop = isShop(rendered.html);
      if (access || personal || searches || shop)
        return respond(
          c.req.raw,
          encodedBody(
            personal || searches || shop
              ? finish(rendered.html, (page) => {
                  if (searches)
                    finishSearch(page, url.searchParams.get("q") ?? "", (query) =>
                      searchPages(
                        indexOf(
                          route.doc,
                          (route) =>
                            renderedPage(route.doc, route.page.id, kit, route.entry?.id, images)
                              .html,
                        ),
                        query,
                      ),
                    );
                  if (shop)
                    finishStore(page, {
                      doc: route.doc,
                      store: options.store,
                      cart: options.store?.cart(readCart(c.req.raw.headers), route.doc) ?? [],
                      message: cartMessage(url.searchParams.get("cart")),
                      lang: pageLang(route.page, route.doc),
                    });
                  if (personal)
                    finishForMember(page, {
                      member,
                      message: memberMessage(url.searchParams.get("member")),
                      to: safePath(url.searchParams.get("to")),
                    });
                })
              : rendered.html,
          ),
          { type: html, headers: access || personal || shop ? private_ : pageHeaders },
        );
      return respond(
        c.req.raw,
        renderedPage(route.doc, route.page.id, kit, route.entry?.id, images),
        {
          type: html,
          headers: pageHeaders,
        },
      );
    }

    let assets = publicAssets.get(site.id);
    if (!assets) {
      assets = folderAssets(join(site.dir, "public"));
      publicAssets.set(site.id, assets);
    }
    let asset = await assets.find(pathname);
    // A folder with a page of its own in it. Its files are named from inside the folder.
    if (!asset && (await assets.find(`${pathname}/index.html`)))
      return c.redirect(`${pathname}/index.html${url.search}`, 302);
    // The Studio draws a draft with the addresses its pages will have. What was added there
    // is not on the site yet; its name was made by the Engine and is not known to anybody else.
    if (!asset && drafts && /^\/(uploads|fonts)\//.test(pathname))
      asset = await drafts.publicFile(pathname);
    // What a static build writes next to the pages, made on request here. A file of the
    // same name in public/ comes first, as it does in a build.
    const base = siteBase(options.siteUrl) ?? siteUrl(doc) ?? originOf(c);
    const headers = { "Cache-Control": sandboxPreview ? "no-cache" : "public, max-age=3600" };
    if (!asset && (pathname === "/sitemap.xml" || pathname === "/robots.txt")) {
      const paths = publishableRoutes(doc)
        .filter(({ page }) => !isNoindex(page) && !isHiddenSite(doc))
        .map(({ path }) => path);
      const sitemap = pathname === "/sitemap.xml";
      return respond(c.req.raw, encodedBody(sitemap ? sitemapXml(paths, base) : robotsTxt(base)), {
        type: mimeOf(pathname),
        headers,
      });
    }
    if (!asset && !isHiddenSite(doc)) {
      const html = (route: Omit<Route, "path">) =>
        renderedPage(route.doc, route.page.id, kit, route.entry?.id, images).html;
      const of = pageOfMarkdown(pathname);
      const page = of === undefined ? undefined : resolveRoute(doc, of);
      const text =
        pathname === "/llms.txt"
          ? llmsTxt(doc, routesOf(doc), html, base)
          : page?.kind === "page" && !isNoindex(page.page)
            ? pageMarkdown(html(page), base)
            : undefined;
      if (text !== undefined)
        return respond(c.req.raw, encodedBody(text), {
          type: pathname.endsWith(".md")
            ? "text/markdown; charset=utf-8"
            : "text/plain; charset=utf-8",
          headers,
        });
    }
    // An HTML file in the site's folder is a page of the site and is served like one.
    if (asset?.type.startsWith("text/html") && !/[\\/]uploads[\\/]/i.test(decodedPath(pathname)))
      return revalidatedFile(c.req.raw, asset, pageHeaders);
    if (asset)
      return revalidatedFile(c.req.raw, asset, {
        "Cache-Control": sandboxPreview ? "no-cache" : "public, max-age=3600",
        // Anybody may read these files, a page in a sandbox too.
        "Access-Control-Allow-Origin": "*",
        // A file a person uploaded must never run as a page of this origin.
        ...(asset.type.startsWith("text/html") || asset.type === "image/svg+xml"
          ? { "Content-Security-Policy": `${SANDBOX}; frame-ancestors 'self'` }
          : {}),
      });
    const feed = pathname.endsWith("/rss.xml")
      ? siteFeeds(doc).find(({ path }) => encodeURI(path) === pathname)
      : undefined;
    if (feed)
      return respond(c.req.raw, encodedBody(feedXml(doc, feed, base)), {
        type: "application/rss+xml; charset=utf-8",
        headers,
      });
    const moved = redirectFor(siteRedirects(doc), decodedPath(pathname));
    if (moved) {
      const to = encoded(moved.to);
      // A redirect somebody just set, and may set again, is not one for browsers to keep.
      c.header("Cache-Control", sandboxed ? "no-store" : "public, max-age=3600");
      return c.redirect(
        to.includes("?") || to.includes("#") ? to : `${to}${url.search}`,
        moved.temporary ? 302 : 301,
      );
    }
    count(true);
    return respond(c.req.raw, renderedNotFound(versionFor(doc, pathname), kit, images), {
      status: 404,
      type: html,
      headers: { ...pageHeaders, "Cache-Control": "no-cache" },
    });
  });

  return app;
}

export interface ServeOptions extends EngineOptions {
  /** Default 127.0.0.1: reachable from this machine only. */
  hostname?: string;
  /** Default 4321; 0 picks a free port. */
  port?: number;
}

export interface RunningEngine {
  readonly url: string;
  readonly port: number;
  readonly hostname: string;
  /** Close every connection and stop listening. Sites are not closed. */
  stop(): Promise<void>;
}

/** Listen. One socket per Studio window, each with its own `DocServer` connection. */
export function serveEngine(options: ServeOptions): RunningEngine {
  const app = createApp(options);
  const hostname = options.hostname ?? "127.0.0.1";
  const sockets = new Set<Bun.ServerWebSocket<SocketData>>();

  // What somebody may do is settled when they connect. When it changes they have to
  // connect again: with what they may do now, or not at all.
  const unfollow = options.people?.onChange((personId) => {
    for (const ws of sockets)
      if (ws.data.principal.person?.id === personId) ws.close(4001, "your access has changed");
  });

  const server: Bun.Server<SocketData> = Bun.serve({
    hostname,
    port: options.port ?? 4321,
    maxRequestBodySize: 16 * 1024 * 1024,
    fetch: (request, bun) =>
      app.fetch(request, {
        server: bun as unknown as Upgrader,
        ip: bun.requestIP(request)?.address,
        url: selfUrl,
      }),
    websocket: {
      data: {} as SocketData,
      // Bun pings idle sockets itself and closes one that stays silent this long, which
      // is the heartbeat: a dead peer is noticed and its connection released.
      idleTimeout: 60,
      sendPings: true,
      maxPayloadLength: 4 * 1024 * 1024,
      // A client that reads slower than the document changes must not grow the Engine's
      // memory without bound. Past this much buffered data the socket is closed; the
      // client reconnects and starts again from a fresh `welcome`.
      backpressureLimit: 64 * 1024 * 1024,
      closeOnBackpressureLimit: true,
      open(ws) {
        sockets.add(ws);
        const { site, principal } = ws.data;
        ws.data.connection = site.server.connect(principal, (message) => {
          // 0 means the frame was dropped. A client that misses one transaction can no
          // longer follow the rest, so end the connection instead of continuing.
          if (ws.send(JSON.stringify(message)) === 0 && ws.readyState === 1)
            ws.close(1013, "too slow");
        });
        // After `welcome`, and again whenever a component file changes. Not part of the
        // document protocol: a client that does not know the type ignores it.
        const components = (state: ComponentsState) => {
          const message: ComponentsMessage = { type: "components", ...state };
          ws.send(JSON.stringify(message));
        };
        components(site.components.state);
        ws.data.unsubscribe = site.components.subscribe(components);
      },
      message(ws, raw) {
        if (typeof raw !== "string") {
          ws.close(1003, "text frames only");
          return;
        }
        let message: unknown;
        try {
          message = JSON.parse(raw);
        } catch {
          message = undefined;
        }
        try {
          ws.data.connection?.receive(message);
        } catch (error) {
          console.error(error);
          ws.close(1011, "internal error");
        }
      },
      close(ws) {
        sockets.delete(ws);
        ws.data.unsubscribe?.();
        ws.data.connection?.close();
      },
    },
    error(error) {
      console.error(error);
      return new Response("Internal error\n", { status: 500 });
    },
  });

  const port = server.port ?? 0;
  const shown = hostname.includes(":") ? `[${hostname}]` : hostname;
  const selfUrl: string = `http://${hostname === "0.0.0.0" ? "127.0.0.1" : shown}:${port}`;
  return {
    url: selfUrl,
    port,
    hostname,
    async stop() {
      for (const ws of sockets) ws.close(1001, "the Engine is stopping");
      await server.stop(true);
      unfollow?.();
      options.people?.close();
      options.localAgents?.close();
      await options.functions?.close();
      await options.drafts?.close();
      await closeCreatedSites(options.sites);
    },
  };
}
