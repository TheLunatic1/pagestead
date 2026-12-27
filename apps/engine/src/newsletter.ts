import { Database } from "bun:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { FORM_EMAIL, markdown } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { SendMail } from "./mail.ts";

/**
 * The newsletter: who wants it, and what was sent. In `.cms/newsletter.db`, never in the repo.
 *
 * Nobody gets one who did not say yes from their own mailbox: an address is asked first, and
 * counts only when the link in that email was opened. Every issue can be left with one click.
 */

export const NEWSLETTER_PATH = "/_newsletter/";

export type SubscriberStatus = "asked" | "active" | "left";

export interface Subscriber {
  id: string;
  email: string;
  name: string;
  status: SubscriberStatus;
  since: string;
}

export interface Issue {
  id: string;
  subject: string;
  text: string;
  status: "draft" | "sending" | "sent";
  /** When it was last changed, or began to be sent. */
  at: string;
  sent: number;
  failed: number;
  total: number;
}

export interface NewsletterOptions {
  sendMail?: SendMail | undefined;
  /** The site's name and look, and its public address when somebody said what it is. */
  site: { readonly name: string; readonly doc: Document };
  homeOf(): string | undefined;
  /** Between two emails, in milliseconds. Mail servers slow down who is too quick. */
  paceMs?: number;
  now?: () => number;
}

/** An address is asked again only after a while, whoever typed it in. */
const ASK_AGAIN_MS = 24 * 60 * 60_000;
const MAX_TRIES = 3;
export const MAX_SUBSCRIBERS = 500_000;
export const SUBSCRIBERS_PAGE = 200;

export class NewsletterError extends Error {}

export class Newsletter {
  private open: Database | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private working: Promise<void> | undefined;
  private closed = false;
  private readonly now: () => number;

  constructor(
    private readonly file: string,
    private readonly options: NewsletterOptions,
  ) {
    this.now = options.now ?? Date.now;
    // What a restart interrupted goes on.
    if (existsSync(file)) this.wake();
  }

  private db(create: true): Database;
  private db(create?: false): Database | undefined;
  private db(create = false): Database | undefined {
    if (this.open || (!create && !existsSync(this.file))) return this.open;
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new Database(this.file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");
    db.run(`CREATE TABLE IF NOT EXISTS subscribers (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      since TEXT NOT NULL,
      asked_at INTEGER NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS issues (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL,
      at TEXT NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS deliveries (
      issue_id TEXT NOT NULL REFERENCES issues (id) ON DELETE CASCADE,
      subscriber_id TEXT NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'waiting',
      PRIMARY KEY (issue_id, subscriber_id)
    )`);
    db.run("CREATE INDEX IF NOT EXISTS deliveries_state ON deliveries (state, tries)");
    db.run("PRAGMA foreign_keys = ON");
    this.open = db;
    return db;
  }

  get canSend(): boolean {
    return this.options.sendMail !== undefined && this.options.homeOf() !== undefined;
  }

  private mailer(): { send: SendMail; home: string } {
    const { sendMail } = this.options;
    const home = this.options.homeOf();
    if (!sendMail) throw new NewsletterError("this server cannot send email (CMS_SMTP_URL)");
    if (!home) throw new NewsletterError("the address of the site is not set in Site settings");
    return { send: sendMail, home };
  }

  // --- Who gets it ----------------------------------------------------------------------

  /** Ask an address whether it wants the newsletter. Says nothing about what came of it. */
  async ask(address: string, name = ""): Promise<void> {
    const email = address.trim().toLowerCase();
    if (!FORM_EMAIL.test(email) || email.length > 254) return;
    const { send, home } = this.mailer();
    const db = this.db(true);
    const now = this.now();
    const known = db
      .query<{ id: string; status: SubscriberStatus; asked_at: number }, { email: string }>(
        "SELECT id, status, asked_at FROM subscribers WHERE email = $email",
      )
      .get({ email });
    if (known?.status === "active" || (known && now - known.asked_at < ASK_AGAIN_MS)) return;
    const code = randomBytes(24).toString("base64url");
    if (known)
      db.query(
        "UPDATE subscribers SET status = 'asked', code = $code, asked_at = $now WHERE id = $id",
      ).run({ id: known.id, code, now });
    else {
      const { count } = db
        .query<{ count: number }, []>("SELECT count(*) AS count FROM subscribers")
        .get()!;
      if (count >= MAX_SUBSCRIBERS) return;
      db.query(
        `INSERT INTO subscribers (id, email, name, status, code, since, asked_at)
         VALUES ($id, $email, $name, 'asked', $code, $since, $now)`,
      ).run({
        id: randomUUID(),
        email,
        name: name
          .replace(/[\r\n<>]/g, " ")
          .trim()
          .slice(0, 80),
        code,
        since: new Date(now).toISOString(),
        now,
      });
    }
    await send({
      to: [email],
      subject: `Please confirm: news from ${this.options.site.name}`,
      text:
        `Somebody, perhaps you, asked for the newsletter of ${this.options.site.name} with this address.\n\n` +
        `Yes, send it to me:\n${home}${NEWSLETTER_PATH}yes?code=${code}\n\n` +
        "If it was not you, do nothing: you will not get it.\n",
    });
  }

  private byCode(code: string): Subscriber | undefined {
    return (
      this.db()
        ?.query<Subscriber, { code: string }>(
          "SELECT id, email, name, status, since FROM subscribers WHERE code = $code",
        )
        .get({ code }) ?? undefined
    );
  }

  /** The link in the email was followed. The code stays: it is also how to leave. */
  confirm(code: string): Subscriber | undefined {
    const subscriber = this.byCode(code);
    if (!subscriber) return undefined;
    this.db(true)
      .query(
        "UPDATE subscribers SET status = 'active', since = $since WHERE id = $id AND status <> 'active'",
      )
      .run({ id: subscriber.id, since: new Date(this.now()).toISOString() });
    return subscriber;
  }

  known(code: string): boolean {
    return this.byCode(code) !== undefined;
  }

  leave(code: string): boolean {
    const subscriber = this.byCode(code);
    if (!subscriber) return false;
    this.db(true)
      .query("UPDATE subscribers SET status = 'left' WHERE id = $id")
      .run({ id: subscriber.id });
    return true;
  }

  counts(): Record<SubscriberStatus, number> {
    const counts = { asked: 0, active: 0, left: 0 };
    for (const { status, count } of this.db()
      ?.query<{ status: SubscriberStatus; count: number }, []>(
        "SELECT status, count(*) AS count FROM subscribers GROUP BY status",
      )
      .all() ?? [])
      counts[status] = count;
    return counts;
  }

  subscribers(query: { search?: string; before?: string; limit?: number } = {}): Subscriber[] {
    return (
      this.db()
        ?.query<Subscriber, Record<string, string | number | null>>(
          `SELECT id, email, name, status, since FROM subscribers
           WHERE ($search IS NULL OR instr(email, $search) OR instr(lower(name), $search))
             AND ($before IS NULL OR seq < (SELECT seq FROM subscribers WHERE id = $before))
           ORDER BY seq DESC LIMIT $limit`,
        )
        .all({
          search: query.search?.trim().toLowerCase() || null,
          before: query.before ?? null,
          limit: query.limit ?? SUBSCRIBERS_PAGE,
        }) ?? []
    );
  }

  removeSubscriber(id: string): boolean {
    return (
      (this.db()?.query("DELETE FROM subscribers WHERE id = $id").run({ id }).changes ?? 0) > 0
    );
  }

  // --- Issues -------------------------------------------------------------------------------

  issues(): Issue[] {
    return (
      this.db()
        ?.query<Issue, []>(
          `SELECT id, subject, text, status, at,
             (SELECT count(*) FROM deliveries WHERE issue_id = id AND state = 'sent') AS sent,
             (SELECT count(*) FROM deliveries WHERE issue_id = id AND state = 'failed') AS failed,
             (SELECT count(*) FROM deliveries WHERE issue_id = id) AS total
           FROM issues ORDER BY at DESC LIMIT 200`,
        )
        .all() ?? []
    );
  }

  issue(id: string): Issue | undefined {
    return this.issues().find((issue) => issue.id === id);
  }

  /** Keep a draft. One that was sent is not changed any more. */
  save(id: string, change: { subject: string; text: string }): Issue {
    const db = this.db(true);
    const known = this.issue(id);
    if (known && known.status !== "draft") throw new NewsletterError("this one was sent already");
    db.query(
      `INSERT INTO issues (id, subject, text, status, at) VALUES ($id, $subject, $text, 'draft', $at)
       ON CONFLICT (id) DO UPDATE SET subject = $subject, text = $text, at = $at`,
    ).run({ id, ...change, at: new Date(this.now()).toISOString() });
    return this.issue(id)!;
  }

  removeIssue(id: string): boolean {
    const db = this.db();
    if (!db) return false;
    // One that is going out stops with it.
    return db.query("DELETE FROM issues WHERE id = $id").run({ id }).changes > 0;
  }

  preview(issue: { subject: string; text: string }): string {
    return issueHtml(issue, this.options.site, this.options.homeOf() ?? "", undefined);
  }

  async test(id: string, to: string): Promise<void> {
    const issue = this.issue(id);
    if (!issue) throw new NewsletterError("there is no such newsletter");
    if (!FORM_EMAIL.test(to)) throw new NewsletterError(`"${to}" is not an email address`);
    const { send, home } = this.mailer();
    await send({
      to: [to],
      subject: `[Test] ${issue.subject}`,
      text: issueText(issue, home, undefined),
      html: issueHtml(issue, this.options.site, home, undefined),
    });
  }

  /** Begin to send an issue to everybody who wants it now. Returns how many that are. */
  start(id: string): number {
    this.mailer();
    const issue = this.issue(id);
    if (!issue) throw new NewsletterError("there is no such newsletter");
    if (issue.status !== "draft") throw new NewsletterError("this one was sent already");
    if (!issue.subject.trim() || !issue.text.trim())
      throw new NewsletterError("a newsletter needs a subject and a text");
    const db = this.db(true);
    const total = db.transaction(() => {
      const { changes } = db
        .query(
          `INSERT INTO deliveries (issue_id, subscriber_id)
           SELECT $id, id FROM subscribers WHERE status = 'active'`,
        )
        .run({ id });
      if (changes === 0) throw new NewsletterError("nobody gets the newsletter yet");
      db.query("UPDATE issues SET status = 'sending', at = $at WHERE id = $id").run({
        id,
        at: new Date(this.now()).toISOString(),
      });
      return changes;
    })();
    this.wake();
    return total;
  }

  private wake(wait = 0): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.working ??= this.work().finally(() => {
        this.working = undefined;
      });
    }, wait);
  }

  private async work(): Promise<void> {
    while (!this.closed) {
      const db = this.db();
      const next = db
        ?.query<
          {
            issue_id: string;
            subscriber_id: string;
            tries: number;
            email: string | null;
            code: string;
            status: string;
          },
          []
        >(
          `SELECT issue_id, subscriber_id, tries, email, code, subscribers.status AS status
           FROM deliveries LEFT JOIN subscribers ON subscribers.id = subscriber_id
           WHERE state = 'waiting' ORDER BY tries LIMIT 1`,
        )
        .get();
      if (!db || !next) {
        db?.run("UPDATE issues SET status = 'sent' WHERE status = 'sending'");
        return;
      }
      const issue = this.issue(next.issue_id)!;
      const key = { issue: next.issue_id, subscriber: next.subscriber_id };
      const mark = (state: string, tries = next.tries) =>
        db
          .query(
            "UPDATE deliveries SET state = $state, tries = $tries WHERE issue_id = $issue AND subscriber_id = $subscriber",
          )
          .run({ ...key, state, tries });
      // Somebody who left while it was going out does not get it any more.
      if (!next.email || next.status !== "active") {
        db.query(
          "DELETE FROM deliveries WHERE issue_id = $issue AND subscriber_id = $subscriber",
        ).run(key);
        continue;
      }
      let mailer: ReturnType<Newsletter["mailer"]>;
      try {
        mailer = this.mailer();
      } catch {
        // Set up again some time later: it waits.
        this.wake(60_000);
        return;
      }
      const leave = `${mailer.home}${NEWSLETTER_PATH}leave?code=${next.code}`;
      try {
        await mailer.send({
          to: [next.email],
          subject: issue.subject,
          text: issueText(issue, mailer.home, leave),
          html: issueHtml(issue, this.options.site, mailer.home, leave),
          headers: {
            "List-Unsubscribe": `<${leave}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        });
        mark("sent");
      } catch (error) {
        const tries = next.tries + 1;
        mark(tries >= MAX_TRIES ? "failed" : "waiting", tries);
        console.error(
          `a newsletter was not sent: ${error instanceof Error ? error.message : error}`,
        );
      }
      await Bun.sleep(this.options.paceMs ?? 200);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    await this.working;
    this.open?.close();
    this.open = undefined;
  }
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Links and pictures of the site by their full address: an email is not on the site. */
const absolute = (html: string, home: string) =>
  html.replace(/(\s(?:href|src)=")\/(?!\/)/g, (_all, start: string) => `${start}${home}/`);

function issueText({ text }: { text: string }, home: string, leave: string | undefined): string {
  const full = text.replace(/\]\(\/(?!\/)/g, `](${home}/`);
  return `${full.trim()}\n\n--\n${leave ? `Leave the newsletter: ${leave}\n` : "This is a test.\n"}`;
}

/** Plain and narrow, with the accent of the site: what every mail program shows alike. */
function issueHtml(
  issue: { subject: string; text: string },
  site: { readonly name: string; readonly doc: Document },
  home: string,
  leave: string | undefined,
): string {
  const accent = Object.values(site.doc.tokens).find(({ name }) => name === "color-accent")?.value;
  const color = accent && /^#[0-9a-f]{3,8}$/i.test(accent) ? accent : "#333333";
  const body = absolute(markdown(issue.text).html, home)
    .replaceAll("<img ", '<img style="max-width:100%;height:auto;border-radius:8px" ')
    .replaceAll("<a ", '<a style="color:inherit;text-decoration:underline" ');
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>${escapeHtml(issue.subject)}</title></head>` +
    `<body style="margin:0;background:#f4f4f4;color:#1c1c1c;font:16px/1.6 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif">` +
    `<div style="max-width:600px;margin:0 auto;padding:24px 16px">` +
    `<div style="background:#ffffff;border-top:4px solid ${color};border-radius:8px;padding:28px 28px 20px">` +
    `<p style="margin:0 0 20px;font-size:13px;color:#666">${escapeHtml(site.name)}</p>${body}</div>` +
    `<p style="margin:16px 0 0;font-size:12px;color:#666;text-align:center">` +
    (leave
      ? `You asked for this at <a style="color:#666" href="${escapeHtml(home)}">${escapeHtml(site.name)}</a>. <a style="color:#666" href="${escapeHtml(leave)}">Leave the newsletter</a>`
      : "This is how it looks. Readers find a link to leave here.") +
    "</p></div></body></html>"
  );
}
