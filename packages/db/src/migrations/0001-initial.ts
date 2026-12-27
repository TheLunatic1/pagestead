import type { Migration } from "./index.ts";

export const initial: Migration = {
  name: "initial",
  async up(db) {
    await db.schema
      .createTable("snapshots")
      .addColumn("seq", "integer", (c) => c.primaryKey().notNull())
      .addColumn("doc", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();

    await db.schema
      .createTable("log")
      .addColumn("seq", "integer", (c) => c.primaryKey().notNull())
      .addColumn("tx_id", "text", (c) => c.notNull())
      .addColumn("actor_kind", "text", (c) => c.notNull())
      .addColumn("actor_id", "text", (c) => c.notNull())
      .addColumn("command", "text")
      // Transaction.time is any JS number, so a float column keeps it exact.
      .addColumn("time", "double precision", (c) => c.notNull())
      // The whole transaction as JSON, so it reads back exactly as written.
      .addColumn("tx", "text", (c) => c.notNull())
      .execute();

    // history() always orders by seq, so every filter index ends with it.
    await db.schema.createIndex("log_actor_id").on("log").columns(["actor_id", "seq"]).execute();
    await db.schema
      .createIndex("log_actor_kind")
      .on("log")
      .columns(["actor_kind", "seq"])
      .execute();
    await db.schema.createIndex("log_command").on("log").columns(["command", "seq"]).execute();
    await db.schema.createIndex("log_time").on("log").columns(["time"]).execute();

    await db.schema
      .createTable("meta")
      .addColumn("key", "text", (c) => c.primaryKey().notNull())
      .addColumn("value", "text", (c) => c.notNull())
      .execute();
  },
};
