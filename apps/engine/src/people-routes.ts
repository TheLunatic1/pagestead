import type { Permission } from "@pagestead/commands";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { type Auth, clearedCookie, type EnginePrincipal, SESSION_COOKIE } from "./auth.ts";
import { type People, PeopleError, type PeopleErrorCode } from "./people.ts";
import { deadLinkPage, joinPage, SIGN_IN_HEADERS, setupPage, signInPage } from "./sign-in-pages.ts";

/** Signing in with an account, and managing who has one. */

export const PEOPLE_STATUS: Record<PeopleErrorCode, 400 | 403 | 404 | 409 | 410 | 429> = {
  invalid_input: 400,
  forbidden: 403,
  not_found: 404,
  taken: 409,
  // Not 401: that would say the session is not valid, and the Studio would sign out.
  wrong_password: 403,
  too_many_tries: 429,
  expired: 410,
};

interface PeopleRoutesContext {
  auth: Auth;
  people: People;
  siteName(): string;
  need(permission: Permission): MiddlewareHandler<any>;
  readJson(c: Context): Promise<unknown>;
  errorBody(code: string, message: string): unknown;
  /** Who this request is from, or undefined. */
  whoIs(headers: Headers): Promise<EnginePrincipal | undefined>;
  secure(c: Context): boolean;
  /** The network address a request came from, for counting wrong passwords. */
  address(c: Context): string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const whoAsks = (c: Context<any>): EnginePrincipal => c.get("principal");

// The Engine's own Env type is private to app.ts; these routes use only `principal` from it.
export function registerPeopleRoutes(app: Hono<any>, ctx: PeopleRoutesContext): void {
  const { auth, people, need } = ctx;
  const page = (c: Context, html: string, status = 200) => {
    for (const [name, value] of Object.entries(SIGN_IN_HEADERS)) c.header(name, value);
    return c.body(html, status as 200);
  };
  const enter = async (c: Context, email: string, password: unknown) => {
    const cookies = await people.signIn({ email, password }, ctx.address(c), ctx.secure(c));
    for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
    // Whoever was signed in here with a link or a token is not any more.
    c.header("Set-Cookie", clearedCookie(SESSION_COOKIE), { append: true });
    c.header("Cache-Control", "no-store");
    return c.redirect("/_studio/", 303);
  };
  /** Run a form's action; what went wrong is said on the form. */
  const attempt = async (
    c: Context,
    action: () => Promise<Response>,
    form: (error: string) => string,
  ) => {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof PeopleError)) throw error;
      const status = error.code === "wrong_password" ? 401 : PEOPLE_STATUS[error.code];
      return page(c, form(error.message), status);
    }
  };

  // --- Pages ------------------------------------------------------------------------

  app.get("/_auth/login", async (c) => {
    if (await ctx.whoIs(c.req.raw.headers)) return c.redirect("/_studio/", 303);
    return page(c, (await people.any()) ? signInPage(ctx.siteName()) : setupPage(ctx.siteName()));
  });

  app.post("/_auth/login", async (c) => {
    const form = await c.req.parseBody();
    const email = text(form.email);
    return attempt(
      c,
      () => enter(c, email, form.password),
      (error) => signInPage(ctx.siteName(), { email, error }),
    );
  });

  app.post("/_auth/setup", async (c) => {
    const form = await c.req.parseBody();
    const [name, email] = [text(form.name), text(form.email)];
    return attempt(
      c,
      async () => {
        if (await people.any()) return c.redirect("/_auth/login", 303);
        if (auth.forToken(text(form.token).trim())?.role !== "owner")
          throw new PeopleError("forbidden", "That is not the owner token.");
        const person = await people.createOwner({ name, email, password: form.password });
        return enter(c, person.email, form.password);
      },
      (error) => setupPage(ctx.siteName(), { name, email, error }),
    );
  });

  app.get("/_auth/join", async (c) => {
    const code = c.req.query("code") ?? "";
    const invitation = await people.invitation(code);
    if (!invitation) return page(c, deadLinkPage(), 410);
    return page(c, joinPage(ctx.siteName(), invitation, code));
  });

  app.post("/_auth/join", async (c) => {
    const form = await c.req.parseBody();
    const [code, name] = [text(form.code), text(form.name)];
    const invitation = await people.invitation(code);
    if (!invitation) return page(c, deadLinkPage(), 410);
    return attempt(
      c,
      async () => {
        const person = await people.accept(code, { name, password: form.password });
        return enter(c, person.email, form.password);
      },
      (error) => joinPage(ctx.siteName(), invitation, code, { name, error }),
    );
  });

  app.post("/_auth/logout", async (c) => {
    const headers = c.req.raw.headers;
    for (const cookie of await people.signOut(headers))
      c.header("Set-Cookie", cookie, { append: true });
    auth.endSession(headers);
    c.header("Set-Cookie", clearedCookie(SESSION_COOKIE), { append: true });
    c.header("Cache-Control", "no-store");
    return c.json({ signedOut: true });
  });

  // --- API --------------------------------------------------------------------------

  app.post("/_api/me/password", async (c) => {
    const principal = whoAsks(c);
    if (!principal.person)
      return c.json(ctx.errorBody("invalid_input", "you are not signed in with an account"), 400);
    const body = object(await ctx.readJson(c));
    const { id, email } = principal.person;
    await people.changePassword(id, body.current, body.next, ctx.address(c));
    // Every session is over, this one too: carry on here with a new one.
    const cookies = await people.signIn(
      { email, password: body.next },
      ctx.address(c),
      ctx.secure(c),
    );
    for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
    return c.json({ changed: true });
  });

  app.get("/_api/people", need("admin"), async (c) =>
    c.json({ people: await people.list(), invitations: await people.invitations() }),
  );

  // The first account, made from inside the Studio by whoever opened it as the owner.
  app.post("/_api/people/owner", need("admin"), async (c) => {
    const principal = whoAsks(c);
    if (principal.role !== "owner" || principal.person || (await people.any()))
      return c.json(ctx.errorBody("forbidden", "this site already has an owner's account"), 403);
    const body = object(await ctx.readJson(c));
    const { name, email, password } = body;
    return c.json({ person: await people.createOwner({ name, email, password }) }, 201);
  });

  const link = (code: string) => `/_auth/join?code=${code}`;

  app.post("/_api/people/invitations", need("admin"), async (c) => {
    const { email, role } = object(await ctx.readJson(c));
    const made = await people.invite(whoAsks(c), { email, role });
    // The only time the link can be read: what is kept cannot be turned back into it.
    return c.json({ invitation: made.invitation, link: link(made.code) }, 201);
  });

  app.delete("/_api/people/invitations/:id", need("admin"), async (c) => {
    await people.revoke(whoAsks(c), c.req.param("id") ?? "");
    return c.json({ revoked: true });
  });

  app.post("/_api/people/:id/reset", need("admin"), async (c) => {
    const made = await people.resetLink(whoAsks(c), c.req.param("id") ?? "");
    return c.json({ invitation: made.invitation, link: link(made.code) }, 201);
  });

  app.patch("/_api/people/:id", need("admin"), async (c) => {
    const { role } = object(await ctx.readJson(c));
    return c.json({
      person: await people.setRole(whoAsks(c), c.req.param("id") ?? "", role),
    });
  });

  app.delete("/_api/people/:id", need("admin"), async (c) => {
    await people.remove(whoAsks(c), c.req.param("id") ?? "");
    return c.json({ removed: true });
  });
}
