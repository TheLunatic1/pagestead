import { Database } from "bun:sqlite";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * How many people visit the site, counted by the server that gives them the pages: no script,
 * no cookie, nothing about a person. A visitor is told from another by a hash of address and
 * browser with a key that is thrown away at the end of the day, so nobody can be followed from
 * one day to the next, and what is kept is sums.
 */

export interface Visit {
  path: string;
  ip: string | null;
  userAgent: string;
  referer?: string | undefined;
  /** Host of the site itself: moving about on it is not a source. */
  host: string;
  /** `utm_source` of the address. */
  campaign?: string | undefined;
  missing?: boolean;
}

const KINDS = ["page", "source", "device", "missing", "form"] as const;
type Kind = (typeof KINDS)[number];

export interface StatsView {
  from: string;
  to: string;
  days: { day: string; visitors: number; views: number }[];
  pages: Count[];
  sources: Count[];
  devices: Count[];
  missing: Count[];
  forms: Count[];
}
export interface Count {
  name: string;
  count: number;
}

const DAY_MS = 86_400_000;
const FLUSH_MS = 2_000;
/** Different names of one kind in a day: somebody who tries out addresses must not fill the disk. */
const MAX_NAMES = 1_000;
const MAX_VISITORS = 200_000;
const KEEP_DAYS = 800;
const LISTED = 50;

const BOT =
  /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|uptime|curl|wget|python|java\/|okhttp|go-http|node|axios|fetch|scrapy|feed|facebookexternalhit|embedly/i;

export const isBot = (userAgent: string) => userAgent.length < 20 || BOT.test(userAgent);

export function deviceOf(userAgent: string): string {
  if (/ipad|tablet|(?:android(?!.*mobile))/i.test(userAgent)) return "tablet";
  return /mobi|iphone|android/i.test(userAgent) ? "phone" : "computer";
}

function sourceOf({ referer, host, campaign }: Visit): string | undefined {
  if (campaign)
    return (
      campaign
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, 60) || "direct"
    );
  if (!referer) return "direct";
  try {
    const from = new URL(referer);
    if (from.host === host) return undefined;
    return /^https?:$/.test(from.protocol) ? from.hostname.replace(/^www\./, "") : "direct";
  } catch {
    return "direct";
  }
}

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export class Stats {
  private open: Database | undefined;
  private readonly sums = new Map<
    string,
    { day: string; kind: Kind | "all"; name: string; count: number }
  >();
  private readonly people = new Set<string>();
  private key: { day: string; secret: Buffer } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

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
    db.run(`CREATE TABLE IF NOT EXISTS sums (
      day TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, kind, name)) WITHOUT ROWID`);
    // Only today's: emptied, with the key, when the day is over.
    db.run("CREATE TABLE IF NOT EXISTS today (hash TEXT PRIMARY KEY) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS key (day TEXT NOT NULL, secret BLOB NOT NULL)");
    this.open = db;
    return db;
  }

  /** The day's key; the first visit of a day forgets everything about the one before. */
  private keyOf(day: string): Buffer {
    if (this.key?.day === day) return this.key.secret;
    const db = this.db(true);
    this.flush();
    const kept = db.query<{ day: string; secret: Uint8Array }, []>("SELECT * FROM key").get();
    let secret = kept?.day === day ? Buffer.from(kept.secret) : undefined;
    this.people.clear();
    if (secret) {
      for (const { hash } of db.query<{ hash: string }, []>("SELECT hash FROM today").all())
        this.people.add(hash);
    } else {
      secret = randomBytes(32);
      db.transaction(() => {
        db.run("DELETE FROM today");
        db.run("DELETE FROM key");
        db.query("INSERT INTO key VALUES ($day, $secret)").run({ day, secret: secret! });
        db.query("DELETE FROM sums WHERE day < $old").run({
          old: dayOf(this.now() - KEEP_DAYS * DAY_MS),
        });
      })();
    }
    this.key = { day, secret };
    return secret;
  }

  private add(day: string, kind: Kind | "all", name: string, count = 1): void {
    const key = `${day}\n${kind}\n${name}`;
    const sum = this.sums.get(key);
    if (sum) sum.count += count;
    else this.sums.set(key, { day, kind, name, count });
  }

  /** Never throws: a page is served whether it can be counted or not. */
  count(visit: Visit): void {
    if (isBot(visit.userAgent)) return;
    try {
      const day = dayOf(this.now());
      const secret = this.keyOf(day);
      const path = visit.path.slice(0, 200);
      this.later();
      if (visit.missing) {
        this.add(day, "missing", path);
        return;
      }
      this.add(day, "all", "views");
      this.add(day, "page", path);
      const hash = createHmac("sha256", secret)
        .update(`${visit.ip ?? ""}\n${visit.userAgent}`)
        .digest("base64url")
        .slice(0, 22);
      const fresh = !this.people.has(hash) && this.people.size < MAX_VISITORS;
      if (fresh) {
        this.people.add(hash);
        this.unsaved.push(hash);
        this.add(day, "all", "visitors");
        this.add(day, "device", deviceOf(visit.userAgent));
      }
      const source = sourceOf(visit);
      if (source !== undefined && (fresh || source !== "direct")) this.add(day, "source", source);
    } catch (error) {
      console.error("a visit could not be counted:", error);
    }
  }

  private readonly unsaved: string[] = [];

  form(name: string): void {
    this.add(dayOf(this.now()), "form", name.slice(0, 100));
    this.later();
  }

  private later(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try {
        this.flush();
      } catch (error) {
        console.error("visits could not be saved:", error);
      }
    }, FLUSH_MS);
    this.timer.unref?.();
  }

  private flush(): void {
    if (this.sums.size === 0 && this.unsaved.length === 0) return;
    const db = this.db(true);
    db.transaction(() => {
      const known = db.query<{ found: number }, Record<string, string>>(
        "SELECT 1 AS found FROM sums WHERE day = $day AND kind = $kind AND name = $name",
      );
      const names = db.query<{ count: number }, Record<string, string>>(
        "SELECT count(*) AS count FROM sums WHERE day = $day AND kind = $kind",
      );
      const put = db.query(
        `INSERT INTO sums VALUES ($day, $kind, $name, $count)
         ON CONFLICT DO UPDATE SET count = count + excluded.count`,
      );
      for (const { day, kind, name, count } of this.sums.values()) {
        const full =
          !known.get({ day, kind, name }) && names.get({ day, kind })!.count >= MAX_NAMES;
        put.run({ day, kind, name: full ? "…" : name, count });
      }
      const note = db.query("INSERT OR IGNORE INTO today VALUES ($hash)");
      for (const hash of this.unsaved) note.run({ hash });
    })();
    this.sums.clear();
    this.unsaved.length = 0;
  }

  view(days: number): StatsView {
    this.flush();
    const now = this.now();
    const [from, to] = [dayOf(now - (days - 1) * DAY_MS), dayOf(now)];
    const db = this.db();
    const totals = new Map<string, number>();
    for (const { day, name, count } of db
      ?.query<{ day: string; name: string; count: number }, Record<string, string>>(
        "SELECT day, name, count FROM sums WHERE kind = 'all' AND day >= $from",
      )
      .all({ from }) ?? [])
      totals.set(`${day} ${name}`, count);
    const top = (kind: Kind): Count[] =>
      db
        ?.query<Count, Record<string, string | number>>(
          `SELECT name, sum(count) AS count FROM sums WHERE kind = $kind AND day >= $from
           GROUP BY name ORDER BY count DESC, name LIMIT $limit`,
        )
        .all({ kind, from, limit: LISTED }) ?? [];
    return {
      from,
      to,
      days: Array.from({ length: days }, (_, i) => {
        const day = dayOf(now - (days - 1 - i) * DAY_MS);
        return {
          day,
          visitors: totals.get(`${day} visitors`) ?? 0,
          views: totals.get(`${day} views`) ?? 0,
        };
      }),
      pages: top("page"),
      sources: top("source"),
      devices: top("device"),
      missing: top("missing"),
      forms: top("form"),
    };
  }

  close(): void {
    clearTimeout(this.timer);
    try {
      this.flush();
    } finally {
      this.open?.close();
      this.open = undefined;
    }
  }
}
