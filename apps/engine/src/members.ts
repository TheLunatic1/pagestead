import { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The members of a site: visitors with an account on it. They have nothing to do with the
 * people who build it (people.ts): another database, another cookie, no permission at all.
 *
 * In `.cms/members.db`, made with the first member. Only digests of sessions and links are
 * kept, so reading the file signs nobody in.
 */

export type MemberStatus = "active" | "waiting" | "blocked";
export const isMemberStatus = (value: unknown): value is MemberStatus =>
  value === "active" || value === "waiting" || value === "blocked";

export interface Member {
  id: string;
  name: string;
  email: string;
  status: MemberStatus;
  /** Whether the address was shown to be theirs. */
  confirmed: boolean;
  groups: string[];
  createdAt: string;
  seenAt: string | null;
}

export type LinkKind = "confirm" | "reset";

const SESSION_DAYS = 30;
const DAY = 86_400_000;
const LINK_MS: Record<LinkKind, number> = { confirm: 7 * DAY, reset: DAY };
export const MIN_MEMBER_PASSWORD = 8;
export const MAX_MEMBERS = 200_000;
export const MEMBERS_PAGE = 200;

interface Row {
  id: string;
  name: string;
  email: string;
  status: MemberStatus;
  confirmed: number;
  groups: string;
  created_at: string;
  seen_at: string | null;
}

const toMember = (row: Row): Member => ({
  id: row.id,
  name: row.name,
  email: row.email,
  status: row.status,
  confirmed: row.confirmed === 1,
  groups: JSON.parse(row.groups) as string[],
  createdAt: row.created_at,
  seenAt: row.seen_at,
});

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
export const tidyEmail = (email: string) => email.trim().toLowerCase();

/** Checked against when there is no such member, so that the time taken does not say so. */
let decoy: Promise<string> | undefined;

export class Members {
  private open: Database | undefined;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  private db(create: true): Database;
  private db(create?: false): Database | undefined;
  private db(create = false): Database | undefined {
    if (this.open || (!create && !existsSync(this.file))) return this.open;
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new Database(this.file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA foreign_keys = ON");
    db.run(`CREATE TABLE IF NOT EXISTS members (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      status TEXT NOT NULL,
      confirmed INTEGER NOT NULL,
      groups TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      seen_at TEXT
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS links (
      code TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    )`);
    db.run("CREATE INDEX IF NOT EXISTS sessions_member ON sessions (member_id)");
    db.query("DELETE FROM sessions WHERE expires_at < $now").run({ now: this.now() });
    db.query("DELETE FROM links WHERE expires_at < $now").run({ now: this.now() });
    this.open = db;
    return db;
  }

  /** Undefined when the address has an account already, or there is no room for more. */
  async add(input: {
    name: string;
    email: string;
    password: string;
    status: MemberStatus;
    confirmed: boolean;
  }): Promise<Member | undefined> {
    const password = await Bun.password.hash(input.password);
    const db = this.db(true);
    const { count } = db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM members")
      .get()!;
    if (count >= MAX_MEMBERS) return undefined;
    const id = randomUUID();
    const done = db
      .query(
        `INSERT OR IGNORE INTO members (id, name, email, password, status, confirmed, created_at)
         VALUES ($id, $name, $email, $password, $status, $confirmed, $at)`,
      )
      .run({
        id,
        name: input.name,
        email: tidyEmail(input.email),
        password,
        status: input.status,
        confirmed: input.confirmed ? 1 : 0,
        at: new Date(this.now()).toISOString(),
      });
    return done.changes > 0 ? this.get(id) : undefined;
  }

  get(id: string): Member | undefined {
    const row = this.db()
      ?.query<Row, { id: string }>("SELECT * FROM members WHERE id = $id")
      .get({ id });
    return row ? toMember(row) : undefined;
  }

  byEmail(email: string): Member | undefined {
    const row = this.db()
      ?.query<Row, { email: string }>("SELECT * FROM members WHERE email = $email")
      .get({ email: tidyEmail(email) });
    return row ? toMember(row) : undefined;
  }

  /** Whoever this password belongs to, whatever their status is. */
  async check(email: string, password: string): Promise<Member | undefined> {
    const row = this.db()
      ?.query<Row & { password: string }, { email: string }>(
        "SELECT * FROM members WHERE email = $email",
      )
      .get({ email: tidyEmail(email) });
    decoy ??= Bun.password.hash(secret());
    const right = await Bun.password.verify(password, row?.password ?? (await decoy));
    return row && right ? toMember(row) : undefined;
  }

  // --- Sessions -----------------------------------------------------------------------

  signIn(id: string): { token: string; maxAge: number } {
    const token = secret();
    const db = this.db(true);
    db.query("INSERT INTO sessions (token, member_id, expires_at) VALUES ($token, $id, $end)").run({
      token: digest(token),
      id,
      end: this.now() + SESSION_DAYS * DAY,
    });
    this.touch(id);
    return { token, maxAge: SESSION_DAYS * 86_400 };
  }

  private touch(id: string): void {
    this.db(true)
      .query("UPDATE members SET seen_at = $at WHERE id = $id")
      .run({ id, at: new Date(this.now()).toISOString() });
  }

  /** Who a visitor's cookie belongs to. Only somebody who may be signed in. */
  who(token: string | undefined): Member | undefined {
    if (!token) return undefined;
    const row = this.db()
      ?.query<Row, { token: string; now: number }>(
        `SELECT members.* FROM sessions JOIN members ON members.id = member_id
         WHERE token = $token AND expires_at > $now AND status = 'active'`,
      )
      .get({ token: digest(token), now: this.now() });
    if (!row) return undefined;
    // Once a day is enough to know who still comes.
    if (!row.seen_at || this.now() - Date.parse(row.seen_at) > DAY) this.touch(row.id);
    return toMember(row);
  }

  signOut(token: string): void {
    this.db()
      ?.query("DELETE FROM sessions WHERE token = $token")
      .run({ token: digest(token) });
  }

  // --- Links in emails ------------------------------------------------------------------

  makeLink(kind: LinkKind, id: string): string {
    const code = secret();
    const db = this.db(true);
    // A new link replaces the one before it.
    db.query("DELETE FROM links WHERE kind = $kind AND member_id = $id").run({ kind, id });
    db.query(
      "INSERT INTO links (code, kind, member_id, expires_at) VALUES ($code, $kind, $id, $end)",
    ).run({ code: digest(code), kind, id, end: this.now() + LINK_MS[kind] });
    return code;
  }

  linkFor(kind: LinkKind, code: string): Member | undefined {
    const row = this.db()
      ?.query<Row, { code: string; kind: string; now: number }>(
        `SELECT members.* FROM links JOIN members ON members.id = member_id
         WHERE code = $code AND kind = $kind AND expires_at > $now`,
      )
      .get({ code: digest(code), kind, now: this.now() });
    return row ? toMember(row) : undefined;
  }

  confirm(code: string): Member | undefined {
    const member = this.linkFor("confirm", code);
    if (!member) return undefined;
    // The link keeps working until it is too old: programs that look at mail open it first.
    this.db(true).query("UPDATE members SET confirmed = 1 WHERE id = $id").run({ id: member.id });
    return this.get(member.id);
  }

  /** Takes the new password and signs everybody out who knew the old one. */
  async reset(code: string, password: string): Promise<Member | undefined> {
    const hash = await Bun.password.hash(password);
    const member = this.linkFor("reset", code);
    if (!member) return undefined;
    const db = this.db(true);
    db.transaction(() => {
      const { id } = member;
      // Whoever has the link reads the mail of this address.
      db.query("UPDATE members SET password = $hash, confirmed = 1 WHERE id = $id").run({
        id,
        hash,
      });
      db.query("DELETE FROM sessions WHERE member_id = $id").run({ id });
      db.query("DELETE FROM links WHERE member_id = $id").run({ id });
    })();
    return this.get(member.id);
  }

  rename(id: string, name: string): void {
    this.db()?.query("UPDATE members SET name = $name WHERE id = $id").run({ id, name });
  }

  // --- For the people of the site ---------------------------------------------------------

  list(query: { search?: string; before?: string; limit?: number } = {}): Member[] {
    return (
      this.db()
        ?.query<Row, Record<string, string | number | null>>(
          `SELECT * FROM members
           WHERE ($search IS NULL OR instr(lower(name), $search) OR instr(email, $search))
             AND ($before IS NULL OR seq < (SELECT seq FROM members WHERE id = $before))
           ORDER BY seq DESC LIMIT $limit`,
        )
        .all({
          search: query.search?.trim().toLowerCase() || null,
          before: query.before ?? null,
          limit: query.limit ?? MEMBERS_PAGE,
        })
        .map(toMember) ?? []
    );
  }

  counts(): { total: number; waiting: number } {
    return (
      this.db()
        ?.query<{ total: number; waiting: number }, []>(
          "SELECT count(*) AS total, coalesce(sum(status = 'waiting'), 0) AS waiting FROM members",
        )
        .get() ?? { total: 0, waiting: 0 }
    );
  }

  update(id: string, change: { status?: MemberStatus; groups?: string[] }): Member | undefined {
    const member = this.get(id);
    if (!member) return undefined;
    const { status = member.status, groups = member.groups } = change;
    const db = this.db(true);
    db.query("UPDATE members SET status = $status, groups = $groups WHERE id = $id").run({
      id,
      status,
      groups: JSON.stringify(groups),
    });
    if (status !== "active") db.query("DELETE FROM sessions WHERE member_id = $id").run({ id });
    return this.get(id);
  }

  remove(id: string): boolean {
    return (this.db()?.query("DELETE FROM members WHERE id = $id").run({ id }).changes ?? 0) > 0;
  }

  close(): void {
    this.open?.close();
    this.open = undefined;
  }
}
