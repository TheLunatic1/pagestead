import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Permission } from "@pagestead/commands";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import type { EnginePrincipal } from "./auth.ts";

/**
 * The people who build and manage the site: accounts, roles, invitations, sessions.
 *
 * Passwords and sessions are Better Auth's. Its own HTTP routes are not mounted; the
 * Engine's routes call it, so there is one place where a request is checked, and nobody
 * can sign up: an account comes from the owner token (the first one) or an invitation.
 *
 * They live in a database of their own, `.cms/people.db`. The working copy beside it is a
 * cache that may be rebuilt from the site files at any time; people are not in the files.
 * The file is made with the first account, so a site on somebody's own machine, where
 * nobody signs in, has none.
 */

export const ROLES = ["owner", "admin", "designer", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (ROLES as readonly string[]).includes(value);

const PERMISSIONS: Record<Role, ReadonlySet<Permission> | "*"> = {
  owner: "*",
  admin: "*",
  designer: new Set(["design.read", "design.write", "content.write", "code.write", "publish"]),
  editor: new Set(["design.read", "content.write"]),
  viewer: new Set(["design.read"]),
};

const INVITE_DAYS = 7;
const RESET_HOURS = 24;
const SESSION_DAYS = 14;
export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 128;
const HOUR = 60 * 60_000;

/** Wrong passwords allowed from one address, for one account and for all, before a wait. */
const TRIES_PER_ACCOUNT = 5;
const TRIES_PER_ADDRESS = 30;
const TRY_WINDOW_MS = 15 * 60_000;

export type PeopleErrorCode =
  | "invalid_input"
  | "forbidden"
  | "not_found"
  | "taken"
  | "wrong_password"
  | "too_many_tries"
  | "expired";

export class PeopleError extends Error {
  constructor(
    readonly code: PeopleErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PeopleError";
  }
}

export interface Person {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  /** Set for a link that gives an existing person a new password. */
  personId?: string;
  createdAt: string;
  expiresAt: string;
}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: a name goes into commits and logs
const CONTROL = /[\u0000-\u001f\u007f<>]/;

function cleanEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL.test(email))
    throw new PeopleError("invalid_input", "That is not an email address.");
  return email;
}

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (name === "" || name.length > 80 || CONTROL.test(name))
    throw new PeopleError("invalid_input", "A name has 1 to 80 characters, without < or >.");
  return name;
}

function cleanPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < MIN_PASSWORD)
    throw new PeopleError(
      "invalid_input",
      `A password has at least ${MIN_PASSWORD} characters. A few words in a row are easy to remember.`,
    );
  if (value.length > MAX_PASSWORD)
    throw new PeopleError("invalid_input", `A password has at most ${MAX_PASSWORD} characters.`);
  return value;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const rank = (role: Role) => ROLES.length - ROLES.indexOf(role);

function createAuth(db: Database, secret: string) {
  return betterAuth({
    database: db,
    secret,
    // Only used to build links in emails, which are not sent from here.
    baseURL: "http://localhost",
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD,
      maxPasswordLength: MAX_PASSWORD,
    },
    session: { expiresIn: SESSION_DAYS * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    user: {
      additionalFields: { role: { type: "string", required: true, input: false } },
    },
    advanced: {
      cookiePrefix: "cms",
      // `Secure` is added by the Engine, which knows whether this request came over HTTPS.
      useSecureCookies: false,
      defaultCookieAttributes: { httpOnly: true, sameSite: "strict", path: "/" },
    },
  });
}

type Accounts = ReturnType<typeof createAuth>;
type Row = { id: string; name: string; email: string; role: string; createdAt: string | number };
type InviteRow = {
  id: string;
  email: string;
  role: string;
  person_id: string | null;
  created_at: number;
  expires_at: number;
};

export const PEOPLE_COOKIE = "cms.session_token";

export class People {
  private db: Database | undefined;
  private accounts: Accounts | undefined;
  private opening: Promise<void> | undefined;
  private readonly tries = new Map<string, number[]>();
  private readonly listeners = new Set<(personId: string) => void>();

  constructor(private readonly file: string) {}

  /** Called with a person's id when what they may do has changed, or they are gone. */
  onChange(listener: (personId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(personId: string): void {
    for (const listener of this.listeners) listener(personId);
  }

  private async open(create: boolean): Promise<{ db: Database; accounts: Accounts } | undefined> {
    if (!this.accounts && !create && !existsSync(this.file)) return undefined;
    this.opening ??= this.start().catch((error) => {
      this.opening = undefined;
      throw error;
    });
    await this.opening;
    return { db: this.db!, accounts: this.accounts! };
  }

  private async start(): Promise<void> {
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new Database(this.file, { create: true });
    try {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
      db.exec(`
        CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS invitation (
          id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, email TEXT NOT NULL, role TEXT NOT NULL,
          person_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
        );
      `);
      db.query("INSERT OR IGNORE INTO setting (key, value) VALUES ('secret', ?)").run(
        randomBytes(32).toString("base64url"),
      );
      const secret = db
        .query<{ value: string }, []>("SELECT value FROM setting WHERE key = 'secret'")
        .get()!.value;
      const accounts = createAuth(db, secret);
      await (await getMigrations(accounts.options)).runMigrations();
      this.db = db;
      this.accounts = accounts;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
    this.accounts = undefined;
    this.opening = undefined;
  }

  /** Whether anybody has an account yet. */
  async any(): Promise<boolean> {
    return (await this.list()).length > 0;
  }

  async list(): Promise<Person[]> {
    const open = await this.open(false);
    if (!open) return [];
    return open.db
      .query<Row, []>('SELECT id, name, email, role, createdAt FROM "user" ORDER BY createdAt, id')
      .all()
      .map(toPerson);
  }

  private async person(id: string): Promise<Person> {
    const found = (await this.list()).find((person) => person.id === id);
    if (!found) throw new PeopleError("not_found", "There is no such person.");
    return found;
  }

  private async add(input: { name: string; email: string; password: string; role: Role }) {
    const { accounts } = (await this.open(true))!;
    const context = await accounts.$context;
    if ((await this.list()).some((person) => person.email === input.email))
      throw new PeopleError("taken", "Somebody already has an account with this email address.");
    const user = await context.internalAdapter.createUser(
      {
        name: input.name,
        email: input.email,
        emailVerified: true,
        role: input.role,
      },
      { method: "email-password" },
    );
    try {
      await context.internalAdapter.linkAccount({
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: await context.password.hash(input.password),
      });
    } catch (error) {
      // An account nobody can sign in to would keep the address taken.
      await context.internalAdapter.deleteUser(user.id);
      throw error;
    }
    return this.person(user.id);
  }

  /** The first account, for whoever holds the owner token. */
  async createOwner(input: { name: unknown; email: unknown; password: unknown }): Promise<Person> {
    const owner = {
      name: cleanName(input.name),
      email: cleanEmail(input.email),
      password: cleanPassword(input.password),
      role: "owner" as const,
    };
    return this.add(owner);
  }

  // --- Invitations ------------------------------------------------------------------

  /** Whether `by` may give, take or change `role`: nobody manages anyone above themselves. */
  private assertMay(by: EnginePrincipal, role: Role): void {
    if (by.permissions !== "*")
      throw new PeopleError("forbidden", "Only an owner or an admin can manage people.");
    if (by.role !== "owner" && (!isRole(by.role) || rank(role) > rank(by.role)))
      throw new PeopleError("forbidden", "Only an owner can do this for an owner.");
  }

  async invitations(): Promise<Invitation[]> {
    const open = await this.open(false);
    if (!open) return [];
    open.db.query("DELETE FROM invitation WHERE expires_at <= ?").run(Date.now());
    return open.db
      .query<InviteRow, []>("SELECT * FROM invitation ORDER BY created_at, id")
      .all()
      .map(toInvitation);
  }

  private async makeCode(
    email: string,
    role: Role,
    personId: string | null,
    ttl: number,
  ): Promise<{ invitation: Invitation; code: string }> {
    const { db } = (await this.open(true))!;
    const code = randomBytes(32).toString("base64url");
    const row: InviteRow = {
      id: randomBytes(9).toString("base64url"),
      email,
      role,
      person_id: personId,
      created_at: Date.now(),
      expires_at: Date.now() + ttl,
    };
    db.transaction(() => {
      // A new link replaces the one before it: only the last one sent works.
      db.query("DELETE FROM invitation WHERE email = ?").run(email);
      db.query(
        "INSERT INTO invitation (id, code, email, role, person_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(
        row.id,
        // Only a digest is kept: reading the database gives nobody a working link.
        digest(code),
        email,
        role,
        personId,
        row.created_at,
        row.expires_at,
      );
    })();
    return { invitation: toInvitation(row), code };
  }

  async invite(by: EnginePrincipal, input: { email: unknown; role: unknown }) {
    const email = cleanEmail(input.email);
    if (!isRole(input.role))
      throw new PeopleError("invalid_input", `A role is one of ${ROLES.join(", ")}.`);
    this.assertMay(by, input.role);
    if ((await this.list()).some((person) => person.email === email))
      throw new PeopleError("taken", "Somebody already has an account with this email address.");
    return this.makeCode(email, input.role, null, INVITE_DAYS * 24 * HOUR);
  }

  /** A link that lets a person who forgot their password choose a new one. */
  async resetLink(by: EnginePrincipal, id: string) {
    const person = await this.person(id);
    this.assertMay(by, person.role);
    return this.makeCode(person.email, person.role, person.id, RESET_HOURS * HOUR);
  }

  async revoke(by: EnginePrincipal, id: string): Promise<void> {
    const found = (await this.invitations()).find((invitation) => invitation.id === id);
    if (!found) throw new PeopleError("not_found", "There is no such invitation.");
    this.assertMay(by, found.role);
    this.db!.query("DELETE FROM invitation WHERE id = ?").run(id);
  }

  /** What a link is for, or undefined when it is used, replaced or too old. */
  async invitation(code: string): Promise<Invitation | undefined> {
    const open = code === "" ? undefined : await this.open(false);
    const row = open?.db
      .query<InviteRow, [string, number]>(
        "SELECT * FROM invitation WHERE code = ? AND expires_at > ?",
      )
      .get(digest(code), Date.now());
    return row ? toInvitation(row) : undefined;
  }

  /** Use a link: make the account, or set the new password. Returns who can now sign in. */
  async accept(code: string, input: { name?: unknown; password: unknown }): Promise<Person> {
    const invitation = await this.invitation(code);
    const gone = () =>
      new PeopleError("expired", "This link has been used or has expired. Ask for a new one.");
    if (!invitation) throw gone();
    const password = cleanPassword(input.password);
    const name = invitation.personId === undefined ? cleanName(input.name) : "";
    // Taken before anything is made with it, so two requests cannot both use it.
    const taken = this.db!.query("DELETE FROM invitation WHERE code = ?").run(digest(code));
    if (taken.changes !== 1) throw gone();
    if (invitation.personId === undefined)
      return this.add({ name, password, email: invitation.email, role: invitation.role });
    const person = await this.person(invitation.personId);
    await this.setPassword(person.id, password);
    return person;
  }

  // --- Managing ---------------------------------------------------------------------

  private async assertNotLastOwner(person: Person): Promise<void> {
    if (person.role !== "owner") return;
    if ((await this.list()).filter((each) => each.role === "owner").length > 1) return;
    throw new PeopleError("forbidden", "A site needs an owner: make somebody else one first.");
  }

  async setRole(by: EnginePrincipal, id: string, role: unknown): Promise<Person> {
    if (!isRole(role))
      throw new PeopleError("invalid_input", `A role is one of ${ROLES.join(", ")}.`);
    const person = await this.person(id);
    this.assertMay(by, person.role);
    this.assertMay(by, role);
    if (role === person.role) return person;
    await this.assertNotLastOwner(person);
    this.db!.query('UPDATE "user" SET role = ? WHERE id = ?').run(role, id);
    this.changed(id);
    return this.person(id);
  }

  async remove(by: EnginePrincipal, id: string): Promise<void> {
    const person = await this.person(id);
    this.assertMay(by, person.role);
    await this.assertNotLastOwner(person);
    const context = await this.accounts!.$context;
    await context.internalAdapter.deleteUserSessions(id);
    await context.internalAdapter.deleteUser(id);
    this.db!.query("DELETE FROM invitation WHERE person_id = ?").run(id);
    this.changed(id);
  }

  private async setPassword(id: string, password: string): Promise<void> {
    const context = await this.accounts!.$context;
    await context.internalAdapter.updatePassword(id, await context.password.hash(password));
    // Whoever knew the old one is out, on every device.
    await context.internalAdapter.deleteUserSessions(id);
    this.changed(id);
  }

  async changePassword(id: string, current: unknown, next: unknown, address: string) {
    const person = await this.person(id);
    const password = cleanPassword(next);
    await this.check(person.email, current, address);
    await this.setPassword(id, password);
    return person;
  }

  // --- Signing in -------------------------------------------------------------------

  private recent(key: string): number[] {
    const since = Date.now() - TRY_WINDOW_MS;
    const kept = (this.tries.get(key) ?? []).filter((at) => at > since);
    if (kept.length > 0) this.tries.set(key, kept);
    else this.tries.delete(key);
    return kept;
  }

  private async check(email: string, password: unknown, address: string): Promise<Headers> {
    const { accounts } = (await this.open(true))!;
    const account = `${address}\n${email}`;
    if (
      this.recent(account).length >= TRIES_PER_ACCOUNT ||
      this.recent(address).length >= TRIES_PER_ADDRESS
    )
      throw new PeopleError("too_many_tries", "Too many tries. Wait a quarter of an hour.");
    try {
      const done = await accounts.api.signInEmail({
        body: { email, password: typeof password === "string" ? password : "" },
        returnHeaders: true,
      });
      this.tries.delete(account);
      return done.headers;
    } catch (error) {
      const status = (error as { statusCode?: unknown }).statusCode;
      if (status !== 401 && status !== 400) throw error;
      const now = Date.now();
      // Forget addresses that have gone quiet, so the table cannot grow without end.
      if (this.tries.size > 10_000) for (const key of [...this.tries.keys()]) this.recent(key);
      for (const key of [account, address]) this.tries.set(key, [...this.recent(key), now]);
      throw new PeopleError("wrong_password", "The email address or the password is not right.");
    }
  }

  /** The `Set-Cookie` values of a new session. The same answer for a wrong address or password. */
  async signIn(
    input: { email: unknown; password: unknown },
    address: string,
    secure: boolean,
  ): Promise<string[]> {
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const headers = await this.check(email, input.password, address);
    return headers.getSetCookie().map((cookie) => (secure ? `${cookie}; Secure` : cookie));
  }

  async signOut(headers: Headers): Promise<string[]> {
    const open = await this.open(false);
    if (!open) return [];
    const done = await open.accounts.api.signOut({ headers, returnHeaders: true });
    return done.headers.getSetCookie();
  }

  /** Who a request's cookie says it is, with what they may do right now. */
  async principal(headers: Headers): Promise<EnginePrincipal | undefined> {
    if (!headers.get("cookie")?.includes(PEOPLE_COOKIE)) return undefined;
    const open = await this.open(false);
    const session = await open?.accounts.api.getSession({ headers });
    if (!session || !isRole(session.user.role)) return undefined;
    const { id, name, email, role } = session.user;
    return {
      role,
      actor: { kind: "user", id, name },
      permissions: PERMISSIONS[role],
      person: { id, name, email },
    };
  }
}

function toPerson(row: Row): Person {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: isRole(row.role) ? row.role : "viewer",
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

function toInvitation(row: InviteRow): Invitation {
  return {
    id: row.id,
    email: row.email,
    role: isRole(row.role) ? row.role : "viewer",
    ...(row.person_id === null ? {} : { personId: row.person_id }),
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}
