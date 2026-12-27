import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * What visitors sent with the site's forms.
 *
 * In a database of its own, `.cms/forms.db`: it is people's data, not part of the site,
 * so it is never in the repo and never in a build. The file is made with the first message.
 */

export type MessageStatus = "unread" | "read" | "spam";
export const isStatus = (value: unknown): value is MessageStatus =>
  value === "unread" || value === "read" || value === "spam";

export interface FormMessage {
  id: string;
  formId: string;
  /** What the form was called then: the form may be gone. */
  formName: string;
  receivedAt: string;
  status: MessageStatus;
  /** The page it was sent from, when the browser said. */
  page: string;
  /** In the order of the form, under the labels people saw. */
  values: { name: string; label: string; value: string }[];
}

interface Row {
  id: string;
  form_id: string;
  form_name: string;
  received_at: string;
  status: MessageStatus;
  page: string;
  fields: string;
}

const toMessage = (row: Row): FormMessage => ({
  id: row.id,
  formId: row.form_id,
  formName: row.form_name,
  receivedAt: row.received_at,
  status: row.status,
  page: row.page,
  values: JSON.parse(row.fields) as FormMessage["values"],
});

/** A site nobody looks after must not fill its disk. */
export const MAX_MESSAGES = 50_000;
export const PAGE_LENGTH = 100;

export class FormInbox {
  private open: Database | undefined;

  constructor(private readonly file: string) {}

  private db(create: true): Database;
  private db(create?: false): Database | undefined;
  private db(create = false): Database | undefined {
    if (this.open || (!create && !existsSync(this.file))) return this.open;
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new Database(this.file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");
    db.run(`CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      form_id TEXT NOT NULL,
      form_name TEXT NOT NULL,
      received_at TEXT NOT NULL,
      status TEXT NOT NULL,
      page TEXT NOT NULL,
      fields TEXT NOT NULL
    )`);
    db.run("CREATE INDEX IF NOT EXISTS messages_form ON messages (form_id, status, seq)");
    this.open = db;
    return db;
  }

  /** False when the inbox is full. */
  add(message: FormMessage): boolean {
    const db = this.db(true);
    const { count } = db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM messages")
      .get()!;
    if (count >= MAX_MESSAGES) return false;
    db.query(
      `INSERT INTO messages (id, form_id, form_name, received_at, status, page, fields)
       VALUES ($id, $formId, $formName, $receivedAt, $status, $page, $fields)`,
    ).run({
      id: message.id,
      formId: message.formId,
      formName: message.formName,
      receivedAt: message.receivedAt,
      status: message.status,
      page: message.page,
      fields: JSON.stringify(message.values),
    });
    return true;
  }

  /** Newest first. `before` is the id of the last message already shown. */
  list(query: { formId?: string; spam?: boolean; before?: string; limit?: number }): FormMessage[] {
    return (
      this.db()
        ?.query<Row, Record<string, string | number | null>>(
          `SELECT * FROM messages
           WHERE ($form IS NULL OR form_id = $form)
             AND (status = 'spam') = $spam
             AND ($before IS NULL OR seq < (SELECT seq FROM messages WHERE id = $before))
           ORDER BY seq DESC LIMIT $limit`,
        )
        .all({
          form: query.formId ?? null,
          spam: query.spam ? 1 : 0,
          before: query.before ?? null,
          limit: query.limit ?? PAGE_LENGTH,
        })
        .map(toMessage) ?? []
    );
  }

  /** Every form that ever got a message, with how many there are. */
  counts(): { formId: string; formName: string; total: number; unread: number; spam: number }[] {
    return (
      this.db()
        ?.query<
          { formId: string; formName: string; total: number; unread: number; spam: number },
          []
        >(
          // With a bare column beside max(), SQLite takes it from the newest row.
          `SELECT form_id AS formId, form_name AS formName, max(seq) AS newest,
             sum(status <> 'spam') AS total, sum(status = 'unread') AS unread,
             sum(status = 'spam') AS spam
           FROM messages GROUP BY form_id ORDER BY newest DESC`,
        )
        .all()
        .map(({ formId, formName, total, unread, spam }) => ({
          formId,
          formName,
          total,
          unread,
          spam,
        })) ?? []
    );
  }

  setStatus(id: string, status: MessageStatus): boolean {
    const done = this.db()
      ?.query("UPDATE messages SET status = $status WHERE id = $id")
      .run({ id, status });
    return (done?.changes ?? 0) > 0;
  }

  remove(id: string): boolean {
    const done = this.db()?.query("DELETE FROM messages WHERE id = $id").run({ id });
    return (done?.changes ?? 0) > 0;
  }

  close(): void {
    this.open?.close();
    this.open = undefined;
  }
}

/** A table a spreadsheet opens. */
export function cells(rows: readonly (readonly string[])[]): string {
  const cell = (text: string) => {
    // A cell that starts like a formula would be run by the spreadsheet of whoever opens it.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  // The mark at the start is how Excel knows the file is UTF-8.
  return `\uFEFF${rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("")}`;
}

export function messagesCsv(messages: readonly FormMessage[]): string {
  const labels = new Map<string, string>();
  for (const { values } of messages)
    for (const { name, label } of values) if (!labels.has(name)) labels.set(name, label);
  const rows = messages.map((message) => {
    const sent = new Map(message.values.map(({ name, value }) => [name, value]));
    return [
      message.receivedAt,
      message.page,
      ...[...labels.keys()].map((name) => sent.get(name) ?? ""),
    ];
  });
  return cells([["Received", "Page", ...labels.values()], ...rows]);
}
