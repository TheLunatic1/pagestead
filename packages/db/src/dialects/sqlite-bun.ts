/// <reference types="bun" />
import { Database, type SQLQueryBindings } from "bun:sqlite";
import {
  CompiledQuery,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type QueryResult,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from "kysely";

export interface BunSqliteOptions {
  /** Milliseconds to wait for another process's lock before failing. */
  busyTimeout?: number;
}

/**
 * Kysely dialect for Bun's built-in SQLite. Kysely supplies the SQLite query
 * compiler, adapter and introspector; only the driver is specific to Bun.
 */
export function bunSqliteDialect(file: string, options: BunSqliteOptions = {}): Dialect {
  return {
    createAdapter: () => new SqliteAdapter(),
    createDriver: () => new BunSqliteDriver(file, options),
    createIntrospector: (db) => new SqliteIntrospector(db),
    createQueryCompiler: () => new SqliteQueryCompiler(),
  };
}

class BunSqliteDriver implements Driver {
  private db: Database | undefined;
  private connection: BunSqliteConnection | undefined;
  /** Tail of the queue of users of the one connection. */
  private lock: Promise<void> = Promise.resolve();
  private unlock: (() => void) | undefined;

  constructor(
    private readonly file: string,
    private readonly options: BunSqliteOptions,
  ) {}

  async init(): Promise<void> {
    const db = new Database(this.file, { create: true, readwrite: true });
    // Settings for a local working database: readers do not block the writer, a commit
    // survives a process crash (an OS crash can lose the last few, never corrupt).
    try {
      db.run("PRAGMA journal_mode = WAL");
      db.run("PRAGMA synchronous = NORMAL");
      db.run("PRAGMA foreign_keys = ON");
      db.run(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(this.options.busyTimeout ?? 5000))}`);
    } catch (error) {
      // The file is opened lazily, so one that is not a database fails here, with the
      // handle already held. Unclosed, it would keep the file locked on Windows, where
      // the caller's next step is to move the unusable file out of the way.
      db.close();
      throw error;
    }
    this.db = db;
    this.connection = new BunSqliteConnection(db);
  }

  /**
   * SQLite has one connection, and a Kysely transaction spans several awaits, so
   * callers take turns: without this, a query issued while a transaction is open
   * would run inside it, and a second transaction would fail to begin.
   */
  async acquireConnection(): Promise<DatabaseConnection> {
    const previous = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    this.unlock = release;
    return this.connection!;
  }

  async releaseConnection(): Promise<void> {
    const release = this.unlock;
    this.unlock = undefined;
    release?.();
  }

  // IMMEDIATE takes the write lock up front. A deferred transaction that reads and
  // then writes can fail with SQLITE_BUSY without honouring the busy timeout.
  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("begin immediate"));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("commit"));
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("rollback"));
  }

  async destroy(): Promise<void> {
    this.db?.close();
    this.db = undefined;
  }
}

class BunSqliteConnection implements DatabaseConnection {
  constructor(private readonly db: Database) {}

  async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    // query() caches the prepared statement by SQL text; Kysely's text is stable per call site.
    const statement = this.db.query(compiledQuery.sql);
    const parameters = compiledQuery.parameters as SQLQueryBindings[];
    // A statement with result columns is a SELECT, a PRAGMA read or has RETURNING.
    if (statement.columnNames.length > 0) return { rows: statement.all(...parameters) as R[] };
    const { changes, lastInsertRowid } = statement.run(...parameters);
    return { rows: [], numAffectedRows: BigInt(changes), insertId: BigInt(lastInsertRowid) };
  }

  async *streamQuery<R>(compiledQuery: CompiledQuery): AsyncIterableIterator<QueryResult<R>> {
    const statement = this.db.query(compiledQuery.sql);
    const parameters = compiledQuery.parameters as SQLQueryBindings[];
    for (const row of statement.iterate(...parameters)) yield { rows: [row as R] };
  }
}
