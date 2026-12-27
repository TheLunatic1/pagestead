import type { Permission } from "@pagestead/commands";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { AGENT_ACCESS, type AgentAccess, type AgentKeys } from "./agents.ts";
import type { EnginePrincipal } from "./auth.ts";
import type { Draft, DraftErrorCode, Drafts } from "./drafts.ts";

/** Drafts and the keys agents connect with: what the Studio's "Drafts" and "Agents" call. */

export const DRAFT_STATUS: Record<DraftErrorCode, 400 | 404 | 409> = {
  invalid_input: 400,
  not_found: 404,
  too_many: 409,
  conflict: 409,
};

interface DraftRoutesContext {
  need(permission: Permission): MiddlewareHandler<any>;
  readJson(c: Context<any>): Promise<unknown>;
  errorBody(code: string, message: string): unknown;
  drafts?: Drafts;
  agents?: AgentKeys;
  /** After a draft was put on the site: a version was saved there. */
  onVersion(): Promise<void>;
}

/** Under a draft's address: the site as it is now, to put beside the draft. */
export const SITE_SIDE = "~site";

/**
 * Two pages side by side scroll as one. Each runs on an opaque origin where the Studio cannot
 * reach it, so it tells how far down it is and is told in turn.
 */
export const FRAME_SCRIPT = `<script>(()=>{let told=0;const room=()=>document.documentElement.scrollHeight-innerHeight;
addEventListener("scroll",()=>{if(Date.now()-told>150)parent.postMessage({cmsScroll:room()>0?scrollY/room():0},"*")},{passive:true});
addEventListener("message",(event)=>{if(event.source===parent&&typeof event.data?.cmsScroll==="number"){told=Date.now();scrollTo({top:event.data.cmsScroll*room(),behavior:"instant"})}})})()</script>`;

/** Where a draft is looked at. The key in it is all it takes, so the address can be sent on. */
export const DRAFT_PATH = "/_draft/";
export const previewPath = (draft: Draft) => `${DRAFT_PATH}${draft.key}`;

const authorOf = ({ person }: EnginePrincipal) =>
  person ? { author: { name: person.name, email: person.email } } : {};

export function registerDraftRoutes(app: Hono<any>, ctx: DraftRoutesContext): void {
  const { need, readJson, errorBody, drafts, agents } = ctx;
  const who = (c: Context<any>): EnginePrincipal => c.get("principal");
  const shown = (draft: Draft) => ({
    id: draft.id,
    name: draft.name,
    by: draft.by,
    createdAt: draft.createdAt,
    review: draft.review ?? null,
    preview: previewPath(draft),
  });

  if (drafts) {
    app.get("/_api/drafts", need("design.read"), async (c) =>
      c.json({ drafts: (await drafts.all()).map(shown).reverse() }),
    );
    app.post("/_api/drafts", need("content.write"), async (c) => {
      const body = (await readJson(c)) as { name?: unknown } | undefined;
      const { actor } = who(c);
      const draft = await drafts.create({
        name: typeof body?.name === "string" ? body.name : "",
        by: actor.name ?? actor.id,
      });
      return c.json({ draft: shown(draft) });
    });
    app.post("/_api/drafts/undo", need("publish"), async (c) => {
      await drafts.undoMerge({ actor: who(c).actor, ...authorOf(who(c)) });
      await ctx.onVersion();
      return c.json({ undone: true });
    });
    app.get("/_api/drafts/:id", need("design.read"), async (c) => {
      const draft = await drafts.get(c.req.param("id"));
      return c.json({ draft: shown(draft), changes: await drafts.changes(draft.id) });
    });
    app.put("/_api/drafts/:id/review", need("content.write"), async (c) => {
      const body = (await readJson(c)) as { note?: unknown } | undefined;
      const note = typeof body?.note === "string" ? body.note.trim() : null;
      return c.json({ draft: shown(await drafts.setReview(c.req.param("id"), note)) });
    });
    app.post("/_api/drafts/:id/merge", need("publish"), async (c) => {
      const keep = ((await readJson(c)) as { keep?: unknown } | undefined)?.keep;
      if (keep !== undefined && keep !== "draft" && keep !== "site")
        return c.json(errorBody("invalid_input", 'keep must be "draft" or "site"'), 400);
      const principal = who(c);
      const done = await drafts.merge(c.req.param("id"), {
        actor: principal.actor,
        ...authorOf(principal),
        ...(keep ? { keep } : {}),
      });
      if (done.merged) await ctx.onVersion();
      return c.json(done);
    });
    app.post("/_api/drafts/:id/share", need("publish"), async (c) =>
      c.json(await drafts.share(c.req.param("id"))),
    );
    app.delete("/_api/drafts/:id", need("publish"), async (c) => {
      await drafts.remove(c.req.param("id"));
      return c.json({ removed: true });
    });
  }

  if (agents) {
    app.get("/_api/agents", need("admin"), async (c) => c.json({ agents: await agents.list() }));
    app.post("/_api/agents", need("admin"), async (c) => {
      const body = (await readJson(c)) as { name?: unknown; access?: unknown } | undefined;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const access = body?.access ?? "drafts";
      if (name === "" || name.length > 60 || !AGENT_ACCESS.includes(access as AgentAccess))
        return c.json(
          errorBody("invalid_input", `give a name and access: ${AGENT_ACCESS.join(", ")}`),
          400,
        );
      const made = await agents.create(name, access as AgentAccess);
      if (!made) return c.json(errorBody("too_many", "there are too many agents already"), 409);
      return c.json({ agent: made.key, secret: made.secret });
    });
    app.delete("/_api/agents/:id", need("admin"), async (c) => {
      if (!(await agents.remove(c.req.param("id"))))
        return c.json(errorBody("not_found", "no such agent"), 404);
      return c.json({ removed: true });
    });
  }
}

/**
 * The page of a draft with its addresses inside the draft: links, pictures and files of the
 * site start with "/", which in a preview is the site itself.
 */
export async function withinDraft(html: string, base: string): Promise<string> {
  const move = (value: string) =>
    value.startsWith("/") && !value.startsWith("//") && !/^\/_(code|draft)\//.test(value)
      ? `${base}${value}`
      : value;
  const inCss = (css: string) =>
    css.replace(/url\(\s*(["']?)(\/(?!\/)[^"')]*)\1\s*\)/g, (_, quote: string, path: string) => {
      return `url(${quote}${move(path)}${quote})`;
    });
  const rewriter = new HTMLRewriter().on("*", {
    element(element) {
      for (const name of ["href", "src", "poster"]) {
        const value = element.getAttribute(name);
        if (value) element.setAttribute(name, move(value));
      }
      for (const name of ["srcset", "imagesrcset"]) {
        const value = element.getAttribute(name);
        if (value)
          element.setAttribute(
            name,
            value.replace(/(^|,\s*)(\/[^\s,]*)/g, (_, before: string, path: string) => {
              return `${before}${move(path)}`;
            }),
          );
      }
      const style = element.getAttribute("style");
      if (style?.includes("url(")) element.setAttribute("style", inCss(style));
    },
  });
  // The rewriter hands text over in pieces; a rule may be cut anywhere, so it is gathered.
  let css = "";
  rewriter.on("style", {
    text(chunk) {
      css += chunk.text;
      if (chunk.lastInTextNode) {
        chunk.replace(inCss(css), { html: true });
        css = "";
      } else chunk.remove();
    },
  });
  return rewriter.transform(new Response(html)).text();
}
