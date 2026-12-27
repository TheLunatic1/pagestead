import type { Kysely } from "kysely";
import { initial } from "./0001-initial.ts";

export interface Migration {
  name: string;
  /** Runs inside the transaction that also records it, so it applies fully or not at all. */
  up(db: Kysely<any>): Promise<void>;
}

/**
 * Every schema change, in order. A migration's version is its position (1-based).
 * Append only: never edit or reorder one that has shipped.
 */
export const migrations: readonly Migration[] = [initial];
