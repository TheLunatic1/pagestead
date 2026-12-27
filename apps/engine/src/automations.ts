import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  type Automation,
  type AutomationData,
  type AutomationStep,
  entryTitle,
  FORM_EMAIL,
  fillText,
  getRecord,
  holdsFor,
  readData,
  siteAutomations,
} from "@pagestead/doc";
import type { JsonValue } from "@pagestead/schema";
import { isDue, parseCron } from "./functions/index.ts";
import { Limits } from "./limits.ts";
import type { SendMail } from "./mail.ts";
import type { Members } from "./members.ts";
import type { Newsletter } from "./newsletter.ts";
import type { Site } from "./site.ts";
import { assertOutside, type ContentChange } from "./webhooks.ts";

/**
 * Carries out the automations of a site (`@pagestead/doc`, automations.ts). What has to be done is
 * kept in `.cms/automations.db` until it is done, so waiting a day survives a restart. A step
 * is not done twice, except one that was cut off in the middle.
 */

export interface AutomationRun {
  id: string;
  automation: string;
  name: string;
  at: string;
  ok: boolean | null;
  message: string;
}

export interface AutomationsOptions {
  sendMail?: SendMail | undefined;
  members?: Members | undefined;
  newsletter?: Newsletter | undefined;
  allowPrivate?: boolean;
  now?: () => number;
}

const MAX_RUNS = 500;
const MAX_WAITING = 10_000;
const PER_MINUTE = 200;
const RETRY_MS = [30_000, 300_000];
const CALL_MS = 10_000;
const LONGEST_TIMER = 60 * 60_000;

interface Job {
  id: string;
  automation: string;
  name: string;
  steps: string;
  step: number;
  data: string;
  tries: number;
  due: number;
}

export class Automations {
  private open: Database | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly clock: ReturnType<typeof setInterval>;
  private working: Promise<void> | undefined;
  private closed = false;
  private minute: number;
  /** Entries that automations made: what they set off would go round in circles. */
  private readonly made = new Set<string>();
  private readonly limits = new Limits(60_000);
  private readonly now: () => number;

  constructor(
    private readonly site: Site,
    private readonly file: string,
    private readonly options: AutomationsOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.minute = Math.floor(this.now() / 60_000);
    this.clock = setInterval(() => this.tick(), 10_000);
    this.clock.unref?.();
    if (existsSync(file)) this.wake();
  }

  private db(): Database {
    if (this.open) return this.open;
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new Database(this.file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");
    db.run(`CREATE TABLE IF NOT EXISTS runs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      automation TEXT NOT NULL,
      name TEXT NOT NULL,
      at TEXT NOT NULL,
      ok INTEGER,
      message TEXT NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE,
      steps TEXT NOT NULL,
      step INTEGER NOT NULL,
      data TEXT NOT NULL,
      tries INTEGER NOT NULL,
      due INTEGER NOT NULL
    )`);
    this.open = db;
    return db;
  }

  /** Something happened: whatever waits for it begins. Never throws. */
  event(name: string, data: Record<string, unknown>): void {
    if (this.closed) return;
    try {
      for (const automation of siteAutomations(this.site.doc))
        if (automation.on)
          for (const brought of this.matching(automation, name, data))
            if (holdsFor(automation, brought) && this.limits.allow(automation.id, PER_MINUTE))
              this.begin(automation, brought);
    } catch (error) {
      console.error(
        `an automation did not begin: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /** What an event brings to an automation, once for each time it applies. */
  private matching(
    { when }: Automation,
    name: string,
    data: Record<string, unknown>,
  ): AutomationData[] {
    if (when.type !== name) return [];
    const common = { site: this.site.name };
    if (when.type === "form") {
      const { form, values, page } = data as {
        form: { id: string; name: string };
        page: string;
        values: { name: string; label: string; value: string }[];
      };
      if (when.form && when.form !== form.id) return [];
      const brought: AutomationData = { ...common, form: form.name, page };
      for (const { label, value } of values) brought[label] = value;
      for (const { name: field, value } of values) brought[field] = value;
      const email = values.find(({ value }) => FORM_EMAIL.test(value))?.value;
      if (email && !readData(brought, "email")) brought.email = email;
      return [brought];
    }
    if (when.type === "member") {
      const { change, name: who, email } = data.member as Record<string, string>;
      return change === when.change ? [{ ...common, name: who ?? "", email: email ?? "" }] : [];
    }
    if (when.type === "content") {
      const { doc } = this.site;
      return (data.changes as ContentChange[])
        .filter(
          ({ id, change, collection }) =>
            !this.made.has(id) &&
            change === when.change &&
            (!when.collection || when.collection === collection),
        )
        .map(({ id, slug, collection }) => {
          const entry = getRecord(doc.entries, id);
          const values: AutomationData = { ...common, slug, title: slug };
          values.collection = getRecord(doc.collections, collection)?.name ?? collection;
          if (entry) {
            for (const [field, value] of Object.entries(entry.values))
              if (typeof value !== "object") values[field] = String(value);
            values.title = entryTitle(doc, entry) || slug;
          }
          return values;
        });
    }
    if (when.type === "order") {
      const order = data.order as Record<string, JsonValue>;
      const brought: AutomationData = { ...common };
      for (const [field, value] of Object.entries(order))
        if (typeof value === "string" || typeof value === "number") brought[field] = String(value);
      return [brought];
    }
    return [];
  }

  begin(automation: Automation, data: AutomationData): string {
    const db = this.db();
    const { count } = db.query<{ count: number }, []>("SELECT count(*) AS count FROM jobs").get()!;
    if (count >= MAX_WAITING) throw new Error("too many automations are waiting");
    const id = randomUUID();
    db.transaction(() => {
      db.query(
        `INSERT INTO runs (id, automation, name, at, ok, message)
         VALUES ($id, $automation, $name, $at, NULL, '')`,
      ).run({
        id,
        automation: automation.id,
        name: automation.name,
        at: new Date(this.now()).toISOString(),
      });
      // The steps as they are now: a change does not alter what has begun.
      db.query(
        "INSERT INTO jobs (id, steps, step, data, tries, due) VALUES ($id, $steps, 0, $data, 0, $due)",
      ).run({
        id,
        steps: JSON.stringify(automation.steps),
        data: JSON.stringify(data),
        due: this.now(),
      });
      db.query(
        `DELETE FROM runs WHERE id NOT IN (SELECT id FROM jobs)
           AND seq <= (SELECT max(seq) FROM runs) - $keep`,
      ).run({ keep: MAX_RUNS });
    })();
    this.wake();
    return id;
  }

  runs(): AutomationRun[] {
    if (!this.open && !existsSync(this.file)) return [];
    return this.db()
      .query<Omit<AutomationRun, "ok"> & { ok: number | null }, []>(
        "SELECT id, automation, name, at, ok, message FROM runs ORDER BY seq DESC LIMIT 100",
      )
      .all()
      .map((run) => ({ ...run, ok: run.ok === null ? null : run.ok === 1 }));
  }

  /** Those on a schedule. Every minute counts once, also when the clock was late. */
  tick(): void {
    const minute = Math.floor(this.now() / 60_000);
    // After a sleep, only the last hour is caught up.
    for (let at = Math.max(this.minute + 1, minute - 60); at <= minute; at++)
      for (const automation of siteAutomations(this.site.doc)) {
        if (!automation.on || automation.when.type !== "schedule") continue;
        const schedule = parseCron(automation.when.at);
        const date = new Date(at * 60_000);
        if (schedule && isDue(schedule, date))
          this.begin(automation, {
            site: this.site.name,
            date: date.toISOString().slice(0, 10),
            time: date.toISOString().slice(11, 16),
          });
      }
    this.minute = minute;
  }

  private wake(wait = 0): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        this.working ??= this.work().finally(() => {
          this.working = undefined;
          this.sleep();
        });
      },
      Math.min(Math.max(wait, 0), LONGEST_TIMER),
    );
  }

  /** Until the next one is due. */
  private sleep(): void {
    if (this.closed) return;
    const next = this.db()
      .query<{ due: number | null }, []>("SELECT min(due) AS due FROM jobs")
      .get();
    if (next?.due != null) this.wake(next.due - this.now());
  }

  /** Until nothing is due any more. For tests and for closing. */
  async settled(): Promise<void> {
    for (;;) {
      await Bun.sleep(1);
      await this.working;
      const due = this.db()
        .query<{ count: number }, { now: number }>(
          "SELECT count(*) AS count FROM jobs WHERE due <= $now",
        )
        .get({ now: this.now() })!;
      if (due.count === 0) return;
      this.wake();
    }
  }

  private async work(): Promise<void> {
    while (!this.closed) {
      const db = this.db();
      const job = db
        .query<Job, { now: number }>(
          `SELECT jobs.*, runs.automation, runs.name FROM jobs JOIN runs USING (id)
           WHERE due <= $now ORDER BY due LIMIT 1`,
        )
        .get({ now: this.now() });
      if (!job) return;
      const steps = JSON.parse(job.steps) as AutomationStep[];
      const step = steps[job.step];
      const finish = (ok: boolean, message: string) =>
        db.transaction(() => {
          db.query("UPDATE runs SET ok = $ok, message = $message WHERE id = $id").run({
            id: job.id,
            ok: ok ? 1 : 0,
            message: message.slice(0, 500),
          });
          db.query("DELETE FROM jobs WHERE id = $id").run({ id: job.id });
        })();
      if (!step) {
        finish(true, "");
        continue;
      }
      const go = (due: number, next = job.step + 1, tries = 0) =>
        db
          .query("UPDATE jobs SET step = $next, tries = $tries, due = $due WHERE id = $id")
          .run({ id: job.id, next, tries, due });
      if (step.do === "wait") {
        go(this.now() + step.minutes * 60_000);
        continue;
      }
      try {
        await this.carryOut(step, JSON.parse(job.data) as AutomationData, job);
        go(this.now());
      } catch (error) {
        const message = `${step.do}: ${error instanceof Error ? error.message : String(error)}`;
        const wait = error instanceof FinalError ? undefined : RETRY_MS[job.tries];
        if (wait === undefined) finish(false, message);
        else go(this.now() + wait, job.step, job.tries + 1);
      }
    }
  }

  private async carryOut(
    step: Exclude<AutomationStep, { do: "wait" }>,
    data: AutomationData,
    job: Job,
  ): Promise<void> {
    const email = readData(data, "email");
    if (step.do === "email") {
      const { sendMail } = this.options;
      if (!sendMail) throw new FinalError("this server cannot send email (CMS_SMTP_URL)");
      const to = fillText(step.to, data)
        .split(/[\s,;]+/)
        .filter(Boolean);
      if (to.length === 0 || !to.every((each) => FORM_EMAIL.test(each)))
        throw new FinalError(`"${to.join(", ")}" is not an email address`);
      await sendMail({
        to,
        subject: fillText(step.subject, data).replace(/[\r\n]+/g, " "),
        text: fillText(step.text, data),
        // An answer goes to who it is about, unless they are who gets it.
        ...(FORM_EMAIL.test(email) && !to.includes(email) ? { replyTo: email } : {}),
      });
    } else if (step.do === "newsletter") {
      if (!FORM_EMAIL.test(email)) throw new FinalError("there was no email address");
      if (!this.options.newsletter) throw new FinalError("there is no newsletter here");
      await this.options.newsletter.ask(email, readData(data, "name"));
    } else if (step.do === "group") {
      const member = this.options.members?.byEmail(email);
      if (!member) throw new FinalError(`there is no member with the address "${email}"`);
      if (!member.groups.includes(step.group))
        this.options.members?.update(member.id, { groups: [...member.groups, step.group] });
    } else if (step.do === "entry") {
      const { doc } = this.site;
      const fields = getRecord(doc.collections, step.collection)?.fields ?? [];
      const values: Record<string, JsonValue> = {};
      for (const [name, text] of Object.entries(step.values)) {
        const value = fillText(text, data).trim();
        const type = fields.find((field) => field.name === name)?.type;
        if (value === "") continue;
        values[name] =
          type === "number"
            ? Number(value)
            : type === "boolean"
              ? /^(true|yes|on|1)$/i.test(value)
              : value;
      }
      try {
        const { result } = this.site.server.execute(
          {
            actor: { kind: "system", id: `automation:${job.automation}`, name: job.name },
            permissions: new Set(["content.write"]),
          },
          "entry.create",
          {
            collectionId: step.collection,
            status: step.publish ? "published" : "draft",
            values,
          },
        );
        this.made.add((result as { id: string }).id);
      } catch (error) {
        throw new FinalError(error instanceof Error ? error.message : String(error));
      }
    } else {
      const url = new URL(step.url);
      if (!this.options.allowPrivate) await assertOutside(url);
      const answer = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automation: job.name, data }),
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_MS),
      });
      await answer.body?.cancel();
      if (!answer.ok) throw new Error(`${url.host} answered with ${answer.status}`);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.clock);
    await this.working;
    this.open?.close();
    this.open = undefined;
  }
}

/** Trying again would end the same way. */
class FinalError extends Error {}
