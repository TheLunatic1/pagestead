import type { Kysely } from "kysely";

/** Row shapes, as Kysely sees them. Changing these means adding a migration. */
export interface Tables {
  schema_migrations: { version: number; name: string; applied_at: number };
  snapshots: { seq: number; doc: string; created_at: number };
  log: {
    seq: number;
    tx_id: string;
    actor_kind: string;
    actor_id: string;
    command: string | null;
    time: number;
    /** The whole Transaction as JSON; the columns above are copies for filtering. */
    tx: string;
  };
  meta: { key: string; value: string };
}

export type Db = Kysely<Tables>;
