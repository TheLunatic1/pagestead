import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { Kysely } from "kysely";
import { createSiteStore, type SiteStore } from "./store.ts";
import type { Tables } from "./tables.ts";

/** Open (creating if needed) a site's working database on Bun's built-in SQLite. */
export async function openSiteStore(file: string | ":memory:"): Promise<SiteStore> {
  if (file !== ":memory:") await mkdir(dirname(file), { recursive: true });
  // Loaded on demand so that importing this package does not require the Bun runtime.
  const { bunSqliteDialect } = await import("./dialects/sqlite-bun.ts");
  return createSiteStore(new Kysely<Tables>({ dialect: bunSqliteDialect(file) }));
}
