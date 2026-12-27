import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeAtomic } from "./files.ts";

/**
 * Postgres as the place where a server's data lives (`CMS_DATABASE_URL`), for hosts that give
 * a program no disk of its own, and for whoever wants the data where the rest of theirs is.
 *
 * The databases in `.cms/` stay what the Engine works with: quick, and the same code
 * everywhere. Triggers note which rows changed, and those are carried over in one Postgres
 * transaction that is a state the server really was in. A request that changed something is
 * answered only when that has happened (`saved`, in app.ts), so what a visitor was told is
 * done survives the server. A new server puts the databases back from Postgres first.
 *
 * Each database is a Postgres schema with the same tables: `pagestead_members.members`. They
 * are there to be read by other programs. What is written into them from outside is seen at
 * the next start, and may be overwritten before.
 *
 * One server at a time: whoever starts last takes over (`owner.epoch`), and the one before
 * is refused from then on. That is what a host does when it deploys.
 */

const LOOK_MS = 500;
const BATCH = 500;
const PENDING = "_mirror";
const KNOWN = "_mirror_tables";
const STATE_FILE = "postgres.json";
/** What the server keeps beside its databases. Drafts are not here: they are work trees. */
const FILES = [
  "agents.json",
  "ai.json",
  "held.json",
  "store.json",
  "webhooks.json",
  "functions/allowed.json",
  "functions/secrets.json",
];
/** Files for sale. */
const FOLDER = "store";
const MAX_FILE = 100 * 1024 * 1024;

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const lit = (text: string) => `'${text.replaceAll("'", "''")}'`;

type PgType = "bigint" | "double precision" | "bytea" | "text";
interface Column {
  name: string;
  type: PgType;
  /** Its place in the primary key, from 1; 0 when it is not part of it. */
  pk: number;
}
type Value = string | number | bigint | Uint8Array | null;
type Row = Record<string, Value>;

/** By SQLite's own rules for what a declared type means; dates and the like stay text. */
function pgType(declared: string): PgType {
  const type = declared.toUpperCase();
  if (type.includes("INT")) return "bigint";
  if (/CHAR|CLOB|TEXT/.test(type)) return "text";
  if (type === "" || type.includes("BLOB")) return "bytea";
  return /REAL|FLOA|DOUB/.test(type) ? "double precision" : "text";
}

const placeholder = (n: number, type: PgType) =>
  type === "bytea" ? `decode($${n}::text, 'hex')` : `$${n}::text::${type}`;
const reading = ({ name, type }: Column) =>
  type === "bytea" ? `encode(${q(name)}, 'hex') AS ${q(name)}` : `${q(name)}::text AS ${q(name)}`;

function toPg(value: Value | undefined, type: PgType): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  if (type === "bytea") return Buffer.from(String(value)).toString("hex");
  if (type === "bigint" && !/^-?\d+$/.test(String(value))) return null;
  // Postgres has no place for this one character.
  return String(value).replaceAll("\u0000", "");
}

function toSqlite(value: string | null, type: PgType): Value {
  if (value === null) return null;
  if (type === "bytea") return Buffer.from(value, "hex");
  return type === "text" ? value : Number(value);
}

const columnsOf = (db: Database, table: string): Column[] =>
  db
    .query<{ name: string; type: string; pk: number; hidden: number }, []>(
      `PRAGMA table_xinfo(${q(table)})`,
    )
    .all()
    .filter(({ hidden }) => hidden === 0)
    .map(({ name, type, pk }) => ({ name, type: pgType(type), pk }));

const keyOf = (columns: Column[]) => columns.filter(({ pk }) => pk > 0).sort((a, b) => a.pk - b.pk);

interface TableChange {
  name: string;
  /** Undefined when there is no such table any more. */
  ddl: string | undefined;
  columns: Column[];
  /** The table is made anew with everything in it. */
  whole: boolean;
  rows: Row[];
  gone: Value[][];
}

/** One of the databases in `.cms/`, looked at through a connection of its own. */
class Watched {
  readonly db: Database;
  private version = -1;
  /** The indexes, when they may have changed. */
  indexes: { name: string; ddl: string }[] | undefined;

  constructor(
    readonly name: string,
    file: string,
  ) {
    this.db = new Database(file);
    // Whoever holds the lock can only let go of it when this process goes on.
    this.db.run("PRAGMA busy_timeout = 0");
  }

  /** Triggers on every table; a table that is new or has another shape is due as a whole. */
  private install(): void {
    const { db } = this;
    const version = () =>
      db.query<{ schema_version: number }, []>("PRAGMA schema_version").get()!.schema_version;
    if (version() === this.version) return;
    db.transaction(() => {
      db.run(
        `CREATE TABLE IF NOT EXISTS ${PENDING} (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT)`,
      );
      db.run(`CREATE TABLE IF NOT EXISTS ${KNOWN} (name TEXT PRIMARY KEY, ddl TEXT NOT NULL)`);
      const known = new Map(
        db
          .query<{ name: string; ddl: string }, []>(`SELECT name, ddl FROM ${KNOWN}`)
          .all()
          .map(({ name, ddl }) => [name, ddl]),
      );
      const master = db
        .query<{ type: string; name: string; sql: string | null }, []>(
          "SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY rowid",
        )
        .all()
        .filter(({ name }) => !name.startsWith("sqlite_") && !name.startsWith(PENDING));
      this.indexes = master
        .filter(({ type, sql }) => type === "index" && sql)
        .map(({ name, sql }) => ({ name, ddl: sql! }));
      const due = db.query(`INSERT INTO ${PENDING} (tbl) VALUES (?)`);
      for (const { name, sql } of master.filter(({ type }) => type === "table")) {
        if (known.get(name) !== sql) {
          this.watch(name);
          due.run(name);
          db.query(
            `INSERT INTO ${KNOWN} VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET ddl = ?2`,
          ).run(name, sql!);
        }
        known.delete(name);
      }
      for (const name of known.keys()) {
        due.run(name);
        db.query(`DELETE FROM ${KNOWN} WHERE name = ?`).run(name);
      }
    }).immediate();
    this.version = version();
  }

  private watch(table: string): void {
    const key = keyOf(columnsOf(this.db, table)).map(({ name }) => name);
    // Without a key there is no saying which row it was, so the table goes over whole.
    const note = (row: "OLD" | "NEW") =>
      `INSERT INTO ${PENDING} (tbl, key) VALUES (${lit(table)}, ${
        key.length === 0
          ? "NULL"
          : `json_array(${key.map((name) => `${row}.${q(name)}`).join(", ")})`
      });`;
    for (const [event, body] of [
      ["insert", note("NEW")],
      ["update", `${note("OLD")} ${note("NEW")}`],
      ["delete", note("OLD")],
    ] as const) {
      const name = q(`${PENDING}_${event}_${table}`);
      this.db.run(`DROP TRIGGER IF EXISTS ${name}`);
      this.db.run(`CREATE TRIGGER ${name} AFTER ${event} ON ${q(table)} BEGIN ${body} END`);
    }
  }

  /** What changed and is not in Postgres yet. All of it is read in one go, so it fits together. */
  collect(): { last: number; tables: TableChange[] } | undefined {
    this.install();
    const { db } = this;
    const { last } = db
      .query<{ last: number | null }, []>(`SELECT max(seq) AS last FROM ${PENDING}`)
      .get()!;
    if (last === null) return this.indexes ? { last: 0, tables: [] } : undefined;
    const due = new Map<string, Set<string> | "whole">();
    for (const { tbl, key } of db
      .query<{ tbl: string; key: string | null }, []>(`SELECT DISTINCT tbl, key FROM ${PENDING}`)
      .all()) {
      if (key === null) due.set(tbl, "whole");
      else if (!due.has(tbl)) due.set(tbl, new Set([key]));
      else if (due.get(tbl) !== "whole") (due.get(tbl) as Set<string>).add(key);
    }
    const tables = [...due].map(([name, keys]): TableChange => {
      const ddl = db
        .query<{ sql: string }, [string]>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name)?.sql;
      const change: TableChange = { name, ddl, columns: [], whole: true, rows: [], gone: [] };
      if (ddl === undefined) return change;
      change.columns = columnsOf(db, name);
      if (keys === "whole") {
        change.rows = db.query<Row, []>(`SELECT * FROM ${q(name)}`).all();
        return change;
      }
      change.whole = false;
      const one = db.query<Row, (string | number)[]>(
        `SELECT * FROM ${q(name)} WHERE ${keyOf(change.columns)
          .map((column) => `${q(column.name)} = ?`)
          .join(" AND ")}`,
      );
      for (const text of keys) {
        const key = JSON.parse(text) as (string | number)[];
        const row = one.get(...key);
        if (row) change.rows.push(row);
        else change.gone.push(key);
      }
      return change;
    });
    return { last, tables };
  }

  /** It is in Postgres now. */
  settle(last: number, indexes: Watched["indexes"]): void {
    if (this.indexes === indexes) this.indexes = undefined;
    if (last > 0) this.db.query(`DELETE FROM ${PENDING} WHERE seq <= ?`).run(last);
  }

  close(): void {
    this.db.close();
  }
}

export interface PostgresOptions {
  /** What the names of its schemas begin with, so that several sites can share a database. */
  schema?: string | undefined;
  log?: (text: string) => void;
}

/** Another server has the data now. */
export class TakenOver extends Error {
  constructor() {
    super("another server has taken over the database of this site");
  }
}

const databasesIn = (cms: string) =>
  existsSync(cms)
    ? readdirSync(cms)
        .filter((name) => /^[a-z][a-z0-9_-]*\.db$/.test(name))
        .map((name) => name.slice(0, -3))
    : [];

/** Take out what this file puts into the databases, for a server that runs without Postgres. */
export async function forgetPostgres(siteDir: string): Promise<void> {
  const cms = join(siteDir, ".cms");
  if (!existsSync(join(cms, STATE_FILE))) return;
  for (const name of databasesIn(cms)) unwatch(join(cms, `${name}.db`));
  await rm(join(cms, STATE_FILE), { force: true });
}

function unwatch(file: string): void {
  const db = new Database(file);
  try {
    for (const { name } of db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .all())
      if (name.startsWith(PENDING)) db.run(`DROP TRIGGER ${q(name)}`);
    db.run(`DROP TABLE IF EXISTS ${PENDING}`);
    db.run(`DROP TABLE IF EXISTS ${KNOWN}`);
  } finally {
    db.close();
  }
}

export class Postgres {
  private readonly watched = new Map<string, Watched>();
  private readonly stamps = new Map<string, string>();
  private running: Promise<void> = Promise.resolve();
  private next: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private epoch = 0;
  private lost = false;
  private complained = false;

  private constructor(
    private readonly sql: Bun.SQL,
    private readonly cms: string,
    private readonly schema: string,
    private readonly log: (text: string) => void,
  ) {}

  /** Take the data over and put it into the folder of the site. Before anything opens it. */
  static async open(
    url: string,
    siteDir: string,
    { schema = "pagestead", log = () => {} }: PostgresOptions = {},
  ): Promise<Postgres> {
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(schema))
      throw new Error("CMS_DATABASE_SCHEMA takes small letters, digits and _, at most 31");
    if (!/^postgres(ql)?:\/\//.test(url))
      throw new Error("CMS_DATABASE_URL must begin with postgres:// or postgresql://");
    // Statements without names, so that it also works through a pooler.
    const sql = new Bun.SQL(url, {
      max: 2,
      idleTimeout: 60,
      connectionTimeout: 15,
      prepare: false,
    });
    const postgres = new Postgres(sql, join(siteDir, ".cms"), schema, log);
    try {
      await postgres.start();
    } catch (error) {
      await sql.close().catch(() => {});
      // The address holds a password, so only what the server said is repeated.
      throw new Error(
        `Postgres (CMS_DATABASE_URL): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return postgres;
  }

  private get own() {
    return q(this.schema);
  }
  private schemaOf(database: string) {
    return q(`${this.schema}_${database}`);
  }

  private async start(): Promise<void> {
    const { sql, own } = this;
    await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS ${own}`);
    await sql.unsafe(
      `CREATE TABLE IF NOT EXISTS ${own}.owner (one int PRIMARY KEY CHECK (one = 1), id text NOT NULL, epoch bigint NOT NULL)`,
    );
    await sql.unsafe(
      `CREATE TABLE IF NOT EXISTS ${own}.tables (db text, name text, kind text NOT NULL, ddl text NOT NULL, PRIMARY KEY (db, name))`,
    );
    await sql.unsafe(
      `CREATE TABLE IF NOT EXISTS ${own}.files (path text PRIMARY KEY, content bytea NOT NULL)`,
    );
    // Waits for what the server before is just writing, and shuts it out from then on.
    const [owner] = (await sql.unsafe(
      `INSERT INTO ${own}.owner VALUES (1, gen_random_uuid()::text, 1)
       ON CONFLICT (one) DO UPDATE SET epoch = owner.epoch + 1 RETURNING id, epoch::text AS epoch`,
    )) as { id: string; epoch: string }[];
    this.epoch = Number(owner!.epoch);
    const stateFile = join(this.cms, STATE_FILE);
    const state = await readFile(stateFile, "utf8").catch(() => "");
    // This folder was the last to write, so it has everything, perhaps more.
    if (state !== `${owner!.id}:${this.epoch - 1}`) await this.restore();
    await mkdir(this.cms, { recursive: true });
    await writeAtomic(stateFile, `${owner!.id}:${this.epoch}`);
    await this.flush();
    this.timer = setInterval(() => void this.saved().catch(() => {}), LOOK_MS);
    this.timer.unref?.();
  }

  private async restore(): Promise<void> {
    const { sql, own, cms } = this;
    mkdirSync(cms, { recursive: true });
    const all = (await sql.unsafe(
      `SELECT db, name, kind, ddl FROM ${own}.tables ORDER BY db, kind DESC, name`,
    )) as { db: string; name: string; kind: string; ddl: string }[];
    const there = new Set(all.map(({ db }) => db));
    for (const name of databasesIn(cms)) {
      const file = join(cms, `${name}.db`);
      if (!there.has(name)) {
        // Only here: it goes to Postgres as if it were new.
        unwatch(file);
        continue;
      }
      for (const end of ["", "-wal", "-shm"])
        if (existsSync(file + end))
          await rename(file + end, `${join(cms, `${name}.before-postgres`)}${end}`);
      this.log(`the ${name}.db that was here is now ${name}.before-postgres`);
    }
    for (const name of there) {
      const file = join(cms, `${name}.db`);
      const db = new Database(file, { create: true });
      try {
        db.run("PRAGMA journal_mode = WAL");
        const tables = all.filter((each) => each.db === name);
        for (const { ddl, kind } of tables) if (kind === "table") db.run(ddl);
        for (const table of tables) {
          if (table.kind !== "table") continue;
          await this.fill(db, name, table.name);
        }
        for (const { ddl, kind } of tables) if (kind === "index") db.run(ddl);
      } catch (error) {
        db.close();
        await rm(file, { force: true });
        throw error;
      }
      db.close();
    }
    for (const { path } of (await sql.unsafe(`SELECT path FROM ${own}.files`)) as {
      path: string;
    }[]) {
      if (!this.isOurs(path)) continue;
      const [row] = (await sql.unsafe(
        `SELECT encode(content, 'hex') AS content FROM ${own}.files WHERE path = $1`,
        [path],
      )) as { content: string }[];
      if (!row) continue;
      const file = join(cms, ...path.split("/"));
      await mkdir(dirname(file), { recursive: true });
      await writeAtomic(file, Buffer.from(row.content, "hex"));
    }
  }

  /** The list is data from outside, so what it names is checked like any other. */
  private isOurs(path: string): boolean {
    return FILES.includes(path) || /^store\/[\w-][\w. -]*$/.test(path);
  }

  private async fill(db: Database, database: string, table: string): Promise<void> {
    const columns = columnsOf(db, table);
    const put = db.query(
      `INSERT INTO ${q(table)} (${columns.map(({ name }) => q(name)).join(", ")})
       VALUES (${columns.map(() => "?").join(", ")})`,
    );
    await this.sql.begin(async (tx) => {
      await tx.unsafe(
        `DECLARE all_rows CURSOR FOR SELECT ${columns.map(reading).join(", ")} FROM ${this.schemaOf(database)}.${q(table)}`,
      );
      for (;;) {
        const rows = (await tx.unsafe("FETCH 2000 FROM all_rows")) as Record<
          string,
          string | null
        >[];
        if (rows.length === 0) break;
        db.transaction(() => {
          for (const row of rows)
            put.run(...columns.map(({ name, type }) => toSqlite(row[name] ?? null, type)));
        })();
      }
    });
  }

  /** Everything written until now is in Postgres when this is done. */
  flush(): Promise<void> {
    if (this.lost) return Promise.reject(new TakenOver());
    this.next ??= this.running.then(() => {
      this.next = undefined;
      const work = this.carry();
      this.running = work.catch(() => {});
      return work;
    });
    return this.next;
  }

  /**
   * As `flush`, for whoever waits to answer a visitor. Fails only when another server took
   * over: when Postgres cannot be reached the data is safe here, and goes over later.
   */
  async saved(): Promise<void> {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("it did not answer in time")), 5_000);
      });
      await Promise.race([this.flush(), late]).finally(() => clearTimeout(timer));
      if (this.complained) this.log("Postgres answers again, and has everything");
      this.complained = false;
    } catch (error) {
      if (error instanceof TakenOver) throw error;
      if (!this.complained)
        this.log(
          `Postgres did not take what is new; trying again: ${error instanceof Error ? error.message : error}`,
        );
      this.complained = true;
    }
  }

  private async carry(): Promise<void> {
    for (const name of databasesIn(this.cms))
      if (!this.watched.has(name))
        this.watched.set(name, new Watched(name, join(this.cms, `${name}.db`)));
    const files = this.changedFiles();
    const work = await this.withoutLock(() =>
      [...this.watched.values()].flatMap((watched) => {
        const found = watched.collect();
        return found ? [{ watched, ...found, indexes: watched.indexes }] : [];
      }),
    );
    if (work.length === 0 && files.length === 0) return;
    await this.sql.begin(async (tx) => {
      const [owner] = (await tx.unsafe(
        `SELECT epoch::text AS epoch FROM ${this.own}.owner FOR SHARE`,
      )) as { epoch: string }[];
      if (Number(owner?.epoch) !== this.epoch) {
        this.lost = true;
        clearInterval(this.timer);
        this.log("another server took over; this one takes nothing more");
        throw new TakenOver();
      }
      for (const { watched, tables, indexes } of work) {
        await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS ${this.schemaOf(watched.name)}`);
        for (const table of tables) await this.put(tx, watched.name, table);
        if (indexes) {
          await tx.unsafe(`DELETE FROM ${this.own}.tables WHERE db = $1 AND kind = 'index'`, [
            watched.name,
          ]);
          for (const { name, ddl } of indexes)
            await tx.unsafe(`INSERT INTO ${this.own}.tables VALUES ($1, $2, 'index', $3)`, [
              watched.name,
              name,
              ddl,
            ]);
        }
      }
      for (const { path, content } of files)
        if (content)
          await tx.unsafe(
            `INSERT INTO ${this.own}.files VALUES ($1, decode($2::text, 'hex'))
             ON CONFLICT (path) DO UPDATE SET content = excluded.content`,
            [path, content.toString("hex")],
          );
        else await tx.unsafe(`DELETE FROM ${this.own}.files WHERE path = $1`, [path]);
    });
    for (const { path, stamp } of files)
      if (stamp) this.stamps.set(path, stamp);
      else this.stamps.delete(path);
    // Taking the same over twice changes nothing, so one that fails here is no harm.
    for (const { watched, last, indexes } of work)
      await this.withoutLock(() => watched.settle(last, indexes));
  }

  private async put(tx: Bun.SQL, database: string, change: TableChange): Promise<void> {
    const { name, ddl, columns, whole, rows, gone } = change;
    const table = `${this.schemaOf(database)}.${q(name)}`;
    const key = keyOf(columns);
    if (whole) {
      await tx.unsafe(`DROP TABLE IF EXISTS ${table}`);
      await tx.unsafe(`DELETE FROM ${this.own}.tables WHERE db = $1 AND name = $2`, [
        database,
        name,
      ]);
      if (ddl === undefined) return;
      const primary =
        key.length > 0 ? `, PRIMARY KEY (${key.map((c) => q(c.name)).join(", ")})` : "";
      await tx.unsafe(
        `CREATE TABLE ${table} (${columns.map((c) => `${q(c.name)} ${c.type}`).join(", ")}${primary})`,
      );
      await tx.unsafe(`INSERT INTO ${this.own}.tables VALUES ($1, $2, 'table', $3)`, [
        database,
        name,
        ddl,
      ]);
    }
    const others = columns.filter(({ pk }) => pk === 0);
    const replace =
      key.length === 0
        ? ""
        : ` ON CONFLICT (${key.map((c) => q(c.name)).join(", ")}) DO ${
            others.length === 0
              ? "NOTHING"
              : `UPDATE SET ${others.map((c) => `${q(c.name)} = excluded.${q(c.name)}`).join(", ")}`
          }`;
    const names = columns.map((c) => q(c.name)).join(", ");
    for (let at = 0; at < rows.length; at += BATCH) {
      const values: (string | null)[] = [];
      const tuples = rows.slice(at, at + BATCH).map(
        (row) =>
          `(${columns
            .map(({ name: column, type }) => {
              values.push(toPg(row[column], type));
              return placeholder(values.length, type);
            })
            .join(", ")})`,
      );
      await tx.unsafe(
        `INSERT INTO ${table} (${names}) VALUES ${tuples.join(", ")}${replace}`,
        values,
      );
    }
    for (let at = 0; at < gone.length; at += BATCH) {
      const values: (string | null)[] = [];
      const which = gone.slice(at, at + BATCH).map(
        (each) =>
          `(${key
            .map((column, index) => {
              values.push(toPg(each[index], column.type));
              return `${q(column.name)} = ${placeholder(values.length, column.type)}`;
            })
            .join(" AND ")})`,
      );
      await tx.unsafe(`DELETE FROM ${table} WHERE ${which.join(" OR ")}`, values);
    }
  }

  private changedFiles(): { path: string; stamp?: string; content?: Buffer }[] {
    const folder = join(this.cms, FOLDER);
    const paths = [
      ...FILES,
      ...(existsSync(folder) ? readdirSync(folder).map((name) => `${FOLDER}/${name}`) : []),
    ].filter((path) => this.isOurs(path));
    const out: ReturnType<Postgres["changedFiles"]> = [];
    for (const path of new Set([...paths, ...this.stamps.keys()])) {
      const file = join(this.cms, ...path.split("/"));
      const found = statSync(file, { throwIfNoEntry: false });
      const stamp = found?.isFile() ? `${found.mtimeMs}:${found.size}` : undefined;
      if (stamp === this.stamps.get(path)) continue;
      if (stamp !== undefined && found!.size > MAX_FILE) {
        this.log(`${path} is too large for Postgres and is only on this server`);
        this.stamps.set(path, stamp);
      } else
        out.push(stamp === undefined ? { path } : { path, stamp, content: readFileSync(file) });
    }
    return out;
  }

  /** Somebody else's transaction may be open; it ends when this process goes on. */
  private async withoutLock<T>(work: () => T): Promise<T> {
    for (let tries = 0; ; tries++)
      try {
        return work();
      } catch (error) {
        const busy = (error as { code?: string }).code?.startsWith("SQLITE_BUSY");
        if (!busy || tries > 200) throw error;
        await Bun.sleep(10);
      }
  }

  /** After everything that writes has been closed. */
  async close(): Promise<void> {
    clearInterval(this.timer);
    try {
      await this.saved();
    } catch {
      // Taken over: said when it happened.
    } finally {
      for (const watched of this.watched.values()) watched.close();
      this.watched.clear();
      await this.sql.close().catch(() => {});
    }
  }
}
