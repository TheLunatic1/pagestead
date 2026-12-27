import type { Permission } from "@pagestead/commands";
import {
  FORM_EMAIL,
  GROUP_NAME,
  isHiddenSite,
  MEMBER_PATH,
  memberPage,
  memberSettings,
  TRAP_FIELD,
} from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readCookie } from "./auth.ts";
import { cells } from "./form-inbox.ts";
import { Limits } from "./limits.ts";
import type { SendMail } from "./mail.ts";
import { isMemberStatus, type Member, type Members, MIN_MEMBER_PASSWORD } from "./members.ts";
import { formPage, SIGN_IN_HEADERS, sentPage } from "./sign-in-pages.ts";

/**
 * Joining a site, signing in to it and what its people may do with the members.
 *
 * Everything a visitor does is a plain form that posts here and is sent on to a page. The
 * page is the site's own when it has one with such a form, else one of the Engine's.
 */

export const MEMBER_COOKIE = "cms_member";

const TRY_WINDOW = 15 * 60_000;
const TRIES_PER_ACCOUNT = 8;
const TRIES_PER_ADDRESS = 40;
const MAILS_PER_ACCOUNT = 3;
const JOINS_PER_ADDRESS = 10;
const MAX_NAME = 80;
const MAX_PASSWORD = 200;

const MESSAGES = {
  wrong: "The email address or the password is not right.",
  many: "Too many tries. Please wait a few minutes.",
  waiting: "Your account has to be approved first. You will be able to sign in after that.",
  unconfirmed: "Please open the link in the email we sent you first.",
  taken: "There is an account with this email address already. You can sign in.",
  email: "That is not an email address.",
  password: `A password has at least ${MIN_MEMBER_PASSWORD} characters.`,
  name: "Please fill in your name.",
  closed: "New members cannot join at the moment.",
  mail: "Almost done: open the link in the email we just sent you.",
  forgot: "If there is an account with this address, we sent it a link for a new password.",
  nomail: "This site cannot send email. Please ask its owner for a new password.",
  confirmed: "Your email address is confirmed. You can sign in now.",
  asked: "Thank you. Your account has to be approved before you can sign in.",
  changed: "Your new password is saved. You can sign in now.",
  saved: "Saved.",
  out: "You are signed out.",
  only: "This page is for members. Please sign in.",
} as const;
type MessageCode = keyof typeof MESSAGES;

export const memberMessage = (code: string | null | undefined): string | undefined =>
  code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code as MessageCode] : undefined;

/** A page of the site somebody may be sent to; never another site, never the Engine's own. */
export function safePath(to: unknown): string | undefined {
  return typeof to === "string" && to.length < 1000 && /^\/(?![/\\_])[^\s\\]*$/.test(to)
    ? to
    : undefined;
}

/** Where somebody has to sign in for a page, to come back to it. */
export function signInFor(doc: Document, path: string): string {
  const query = new URLSearchParams({ member: "only", to: path });
  return `${encodeURI(memberPage(doc, "login") ?? `${MEMBER_PATH}login`)}?${query}`;
}

export interface MemberEvent {
  change: "joined" | "approved";
  id: string;
  name: string;
  email: string;
}

export interface MemberRoutesEnv {
  Variables: { site: { readonly doc: Document; readonly name: string } };
}

export interface MemberRouteDeps<E extends MemberRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  site: { readonly doc: Document; readonly name: string };
  /** Undefined on a computer where the site is only built. */
  members: Members | undefined;
  sendMail?: SendMail | undefined;
  onMember?(event: MemberEvent): void;
  address(c: Context<E>): string | null;
  /** The address of the site for links in emails; undefined when nobody can say. */
  homeOf(c: Context<E>): string | undefined;
  secure(c: Context<E>): boolean;
}

const text = (value: unknown, most: number) =>
  typeof value === "string" ? value.trim().slice(0, most) : "";

export function memberOf(headers: Headers, members: Members | undefined): Member | undefined {
  return members?.who(readCookie(headers.get("cookie"), MEMBER_COOKIE));
}

export function registerMemberRoutes<E extends MemberRoutesEnv>(
  host: Hono<E>,
  deps: MemberRouteDeps<E>,
): void {
  const app = host as unknown as Hono<MemberRoutesEnv>;
  const { need, errorBody, readJson, site, members, address, homeOf, secure, onMember } =
    deps as unknown as MemberRouteDeps<MemberRoutesEnv>;
  type C = Context<MemberRoutesEnv>;
  const tries = new Limits(TRY_WINDOW);

  /** Mail only when the links in it can be trusted to lead to this site. */
  const mailer = (c: C) => {
    const home = homeOf(c);
    const { sendMail } = deps;
    if (!sendMail || !home) return undefined;
    return (to: string, subject: string, lines: string[]) => {
      // Not waited for: how long it takes would say whether there is such an account.
      void sendMail({ to: [to], subject, text: `${lines.join("\n\n")}\n` }).catch((error) =>
        console.error(
          `mail to a member was not sent: ${error instanceof Error ? error.message : error}`,
        ),
      );
    };
  };
  const linkTo = (c: C, kind: "confirm" | "reset", code: string) =>
    `${homeOf(c) ?? ""}${MEMBER_PATH}${kind}?code=${code}`;

  const cookie = (c: C, token: string, maxAge: number) =>
    c.header(
      "Set-Cookie",
      `${MEMBER_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(c) ? "; Secure" : ""}`,
    );

  /** On to a page, with something to say there. */
  const go = (c: C, path: string, code?: MessageCode, to?: string) => {
    const query = new URLSearchParams();
    if (code) query.set("member", code);
    if (to) query.set("to", to);
    c.header("Cache-Control", "no-store");
    return c.redirect(`${encodeURI(path)}${query.size > 0 ? `?${query}` : ""}`, 303);
  };
  const pageFor = (action: "login" | "join" | "forgot" | "profile") =>
    memberPage(site.doc, action) ?? `${MEMBER_PATH}${action}`;

  const html = (c: C, body: string, status: 200 | 404 = 200) =>
    c.body(body, status, { ...SIGN_IN_HEADERS });
  const say = (c: C, title: string, words: string, status: 200 | 404 = 200) =>
    html(c, sentPage({ title, text: words, siteName: site.name, back: "/" }), status);

  const EMAIL = { name: "email", label: "Email", type: "email", autocomplete: "email" };
  const PASSWORD = { name: "password", label: "Password", type: "password" };
  const NEW_PASSWORD = {
    ...PASSWORD,
    autocomplete: "new-password",
    minlength: MIN_MEMBER_PASSWORD,
    hint: `At least ${MIN_MEMBER_PASSWORD} characters.`,
  };

  app.use(`${MEMBER_PATH}*`, bodyLimit({ maxSize: 8192 }));
  app.use(`${MEMBER_PATH}*`, async (c, next) => {
    if (!members)
      return say(c, "Not here", "Accounts work on the public site, not where it is built.", 404);
    if (c.req.method === "POST" && c.req.header("origin") === "null")
      return say(
        c,
        "Try it as a visitor",
        "You are signed in to the Studio in this browser. Open the site in a private window to use an account.",
      );
    await next();
  });
  if (members) {
    // --- The pages, for a site without its own --------------------------------------------

    app.get(`${MEMBER_PATH}:action{login|join|forgot}`, (c) => {
      const action = c.req.param("action") as "login" | "join" | "forgot";
      const own = memberPage(site.doc, action);
      const url = new URL(c.req.url);
      if (own) return c.redirect(`${encodeURI(own)}${url.search}`, 302);
      const to = safePath(url.searchParams.get("to"));
      const shared = {
        action: `${MEMBER_PATH}${action}`,
        error: memberMessage(url.searchParams.get("member")),
        ...(to ? { hidden: { to } } : {}),
      };
      const open = memberSettings(site.doc).join !== "closed";
      if (action === "login")
        return html(
          c,
          formPage({
            ...shared,
            title: "Sign in",
            text: `Welcome back to ${site.name}.`,
            fields: [EMAIL, { ...PASSWORD, autocomplete: "current-password" }],
            button: "Sign in",
            links: [
              ...(open ? [{ href: `${MEMBER_PATH}join`, text: "Create an account" }] : []),
              { href: `${MEMBER_PATH}forgot`, text: "Forgot your password?" },
            ],
          }),
        );
      if (action === "forgot")
        return html(
          c,
          formPage({
            ...shared,
            title: "A new password",
            text: "We send you a link to choose one.",
            fields: [EMAIL],
            button: "Send link",
            links: [{ href: `${MEMBER_PATH}login`, text: "Sign in" }],
          }),
        );
      if (!open) return say(c, "Not open", MESSAGES.closed);
      return html(
        c,
        formPage({
          ...shared,
          title: `Join ${site.name}`,
          text: "Create your account.",
          fields: [{ name: "name", label: "Your name", autocomplete: "name" }, EMAIL, NEW_PASSWORD],
          button: "Create account",
          links: [{ href: `${MEMBER_PATH}login`, text: "I have an account" }],
        }),
      );
    });

    // --- What visitors send -----------------------------------------------------------------

    app.post(`${MEMBER_PATH}login`, async (c) => {
      const data = await c.req.parseBody();
      const to = safePath(data.to);
      const back = (code: MessageCode) => go(c, pageFor("login"), code, to);
      const email = text(data.email, 254).toLowerCase();
      if (
        !tries.allow(`in ${address(c) ?? "?"}`, TRIES_PER_ADDRESS) ||
        !tries.allow(`as ${email}`, TRIES_PER_ACCOUNT)
      )
        return back("many");
      const member = await members.check(email, text(data.password, MAX_PASSWORD));
      if (!member || member.status === "blocked") return back("wrong");
      if (!member.confirmed) {
        const send = mailer(c);
        if (send && tries.allow(`mail ${email}`, MAILS_PER_ACCOUNT)) confirmBy(c, member);
        return back("unconfirmed");
      }
      if (member.status === "waiting") return back("waiting");
      tries.forget(`as ${email}`);
      const { token, maxAge } = members.signIn(member.id);
      cookie(c, token, maxAge);
      return go(c, to ?? "/");
    });

    const confirmBy = (c: C, member: Member) =>
      mailer(c)?.(member.email, `Confirm your email address for ${site.name}`, [
        `Hello ${member.name},`,
        `Open this link to confirm your address:\n${linkTo(c, "confirm", members.makeLink("confirm", member.id))}`,
        "If you did not create an account, you can ignore this message.",
      ]);

    app.post(`${MEMBER_PATH}join`, async (c) => {
      const data = await c.req.parseBody();
      const to = safePath(data.to);
      const back = (code: MessageCode) => go(c, pageFor("join"), code, to);
      const { join } = memberSettings(site.doc);
      if (join === "closed") return back("closed");
      const email = text(data.email, 254).toLowerCase();
      const password = text(data.password, MAX_PASSWORD);
      const name = text(data.name, MAX_NAME).replace(/[\r\n<>]/g, " ");
      if (!name) return back("name");
      if (!FORM_EMAIL.test(email)) return back("email");
      if (password.length < MIN_MEMBER_PASSWORD) return back("password");
      // What fills in a field nobody sees is told that all went well.
      if (text(data[TRAP_FIELD], 10)) return back("mail");
      if (!tries.allow(`join ${address(c) ?? "?"}`, JOINS_PER_ADDRESS)) return back("many");
      const send = mailer(c);
      const known = members.byEmail(email);
      if (known) {
        // Said by mail when there is mail, so that nobody can ask who has an account here.
        if (!send) return back("taken");
        if (tries.allow(`mail ${email}`, MAILS_PER_ACCOUNT)) {
          if (known.confirmed)
            send(email, `Your account at ${site.name}`, [
              `Somebody, perhaps you, tried to join ${site.name} with this address. You have an account already.`,
              `Sign in: ${homeOf(c)}${encodeURI(pageFor("login"))}`,
            ]);
          else confirmBy(c, known);
        }
        return back("mail");
      }
      const member = await members.add({
        name,
        email,
        password,
        status: join === "approve" ? "waiting" : "active",
        confirmed: !send,
      });
      if (!member) return back(members.byEmail(email) ? "taken" : "closed");
      onMember?.({ change: "joined", id: member.id, name, email });
      if (send) {
        confirmBy(c, member);
        return back("mail");
      }
      if (member.status === "waiting") return back("asked");
      const { token, maxAge } = members.signIn(member.id);
      cookie(c, token, maxAge);
      return go(c, to ?? "/");
    });

    app.get(`${MEMBER_PATH}confirm`, (c) => {
      const member = members.confirm(c.req.query("code") ?? "");
      if (!member) return say(c, "This link no longer works", "Sign in to be sent a new one.", 404);
      return go(c, pageFor("login"), member.status === "waiting" ? "asked" : "confirmed");
    });

    app.post(`${MEMBER_PATH}forgot`, async (c) => {
      const data = await c.req.parseBody();
      const email = text(data.email, 254).toLowerCase();
      const send = mailer(c);
      if (!send) return go(c, pageFor("forgot"), "nomail");
      if (!tries.allow(`in ${address(c) ?? "?"}`, TRIES_PER_ADDRESS))
        return go(c, pageFor("forgot"), "many");
      const member = members.byEmail(email);
      if (member && member.status !== "blocked" && tries.allow(`mail ${email}`, MAILS_PER_ACCOUNT))
        send(email, `A new password for ${site.name}`, [
          `Hello ${member.name},`,
          `Choose a new password here:\n${linkTo(c, "reset", members.makeLink("reset", member.id))}`,
          "The link works for a day. If you did not ask for it, you can ignore this message.",
        ]);
      return go(c, pageFor("forgot"), "forgot");
    });

    const resetPage = (c: C, code: string, error?: string) =>
      html(
        c,
        formPage({
          title: "Choose a new password",
          text: `For your account at ${site.name}.`,
          action: `${MEMBER_PATH}reset`,
          hidden: { code },
          fields: [NEW_PASSWORD],
          button: "Save password",
          error,
        }),
      );
    const dead = (c: C) =>
      say(
        c,
        "This link no longer works",
        "It was used, or is too old. Please ask for a new one.",
        404,
      );

    app.get(`${MEMBER_PATH}reset`, (c) => {
      const code = c.req.query("code") ?? "";
      return members.linkFor("reset", code) ? resetPage(c, code) : dead(c);
    });

    app.post(`${MEMBER_PATH}reset`, async (c) => {
      const data = await c.req.parseBody();
      const code = text(data.code, 100);
      const password = text(data.password, MAX_PASSWORD);
      if (!members.linkFor("reset", code)) return dead(c);
      if (password.length < MIN_MEMBER_PASSWORD) return resetPage(c, code, MESSAGES.password);
      return (await members.reset(code, password)) ? go(c, pageFor("login"), "changed") : dead(c);
    });

    app.post(`${MEMBER_PATH}profile`, async (c) => {
      const member = memberOf(c.req.raw.headers, members);
      if (!member) return go(c, pageFor("login"), "only");
      const name = text((await c.req.parseBody()).name, MAX_NAME).replace(/[\r\n<>]/g, " ");
      if (name) members.rename(member.id, name);
      return go(c, memberPage(site.doc, "profile") ?? "/", name ? "saved" : "name");
    });

    app.post(`${MEMBER_PATH}logout`, (c) => {
      const token = readCookie(c.req.header("cookie") ?? null, MEMBER_COOKIE);
      if (token) members.signOut(token);
      cookie(c, "", 0);
      return go(c, "/");
    });
  }

  // --- For the people of the site ------------------------------------------------------------

  app.get("/_api/members", need("admin"), (c) =>
    c.json({
      on: members !== undefined,
      mail: deps.sendMail !== undefined,
      hidden: isHiddenSite(site.doc),
      ...(members?.counts() ?? { total: 0, waiting: 0 }),
      members:
        members?.list({
          search: c.req.query("search"),
          before: c.req.query("before") || undefined,
        }) ?? [],
    }),
  );

  app.get("/_api/members.csv", need("admin"), (c) =>
    c.body(
      cells([
        ["Name", "Email", "Status", "Groups", "Joined", "Last here"],
        ...(members?.list({ limit: 1_000_000 }) ?? []).map((member) => [
          member.name,
          member.email,
          member.status,
          member.groups.join(", "),
          member.createdAt,
          member.seenAt ?? "",
        ]),
      ]),
      200,
      {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="members.csv"',
      },
    ),
  );

  const missing = (c: C) => c.json(errorBody("not_found", "no such member"), 404);

  /** An account made for somebody. The link is how they choose their password. */
  app.post("/_api/members", need("admin"), async (c) => {
    const body = ((await readJson(c)) ?? {}) as Record<string, unknown>;
    const name = text(body.name, MAX_NAME);
    const email = text(body.email, 254).toLowerCase();
    if (!members) return missing(c);
    if (!name || !FORM_EMAIL.test(email))
      return c.json(errorBody("invalid_input", "a member has a name and an email address"), 400);
    const member = await members.add({
      name,
      email,
      password: crypto.randomUUID(),
      status: "active",
      confirmed: false,
    });
    if (!member) return c.json(errorBody("taken", "there is a member with this address"), 409);
    const link = linkTo(c, "reset", members.makeLink("reset", member.id));
    mailer(c)?.(email, `Your account at ${site.name}`, [
      `Hello ${name},`,
      `There is an account for you at ${site.name}. Choose your password here:\n${link}`,
    ]);
    return c.json({ member, link }, 201);
  });

  app.post("/_api/members/:id/link", need("admin"), (c) => {
    const member = members?.get(c.req.param("id") ?? "");
    if (!members || !member) return missing(c);
    return c.json({ link: linkTo(c, "reset", members.makeLink("reset", member.id)) });
  });

  app.patch("/_api/members/:id", need("admin"), async (c) => {
    const { status, groups } = ((await readJson(c)) ?? {}) as Record<string, unknown>;
    if (
      (status !== undefined && !isMemberStatus(status)) ||
      (groups !== undefined &&
        !(
          Array.isArray(groups) && groups.every((g) => typeof g === "string" && GROUP_NAME.test(g))
        ))
    )
      return c.json(errorBody("invalid_input", "the body is {status?, groups?}"), 400);
    const before = members?.get(c.req.param("id") ?? "");
    const member = before && members?.update(before.id, { status, groups } as Partial<Member>);
    if (!before || !member) return missing(c);
    if (before.status === "waiting" && member.status === "active") {
      onMember?.({ change: "approved", id: member.id, name: member.name, email: member.email });
      mailer(c)?.(member.email, `Welcome to ${site.name}`, [
        `Hello ${member.name},`,
        `Your account was approved. Sign in: ${homeOf(c)}${encodeURI(pageFor("login"))}`,
      ]);
    }
    return c.json({ member });
  });

  app.delete("/_api/members/:id", need("admin"), (c) =>
    members?.remove(c.req.param("id") ?? "") ? c.json({ removed: true }) : missing(c),
  );
}
