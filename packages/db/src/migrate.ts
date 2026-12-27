import type { Kysely } from "kysely";
import { StoreError } from "./errors.ts";
import { migrations as allMigrations, type Migration } from "./migrations/index.ts";
import type { Tables } from "./tables.ts";

/**
 * Bring a database up to the schema this code expects. Returns the versions applied.
 * Refuses a database that is ahead of the code: writing to a schema we do not
 * understand could corrupt it.
 */
export async function migrate(
  db: Kysely<Tables>,
  migrations: readonly Migration[] = allMigrations,
): Promise<number[]> {
  return db.transaction().execute(async (trx) => {
    await trx.schema
      .createTable("schema_migrations")
      .ifNotExists()
      .addColumn("version", "integer", (c) => c.primaryKey().notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("applied_at", "bigint", (c) => c.notNull())
      .execute();

    const row = await trx
      .selectFrom("schema_migrations")
      .select((eb) => eb.fn.max("version").as("version"))
      .executeTakeFirst();
    const current = Number(row?.version ?? 0);
    if (current > migrations.length)
      throw new StoreError(
        "newer_schema",
        `this database has schema version ${current}, but this version of the software only knows up to ${migrations.length}; update the software to open it`,
      );

    const applied: number[] = [];
    for (let version = current + 1; version <= migrations.length; version++) {
      const migration = migrations[version - 1]!;
      await migration.up(trx);
      await trx
        .insertInto("schema_migrations")
        .values({ version, name: migration.name, applied_at: Date.now() })
        .execute();
      applied.push(version);
    }
    return applied;
  });
}
