import { z } from "zod";
import { Json, TableName } from "./document.ts";

/**
 * The change format: the only way a document is ever modified.
 * Frozen contract; see document.ts.
 *
 * - put: insert or replace a whole record.
 * - patch: set or unset fields of an existing record. A path is a field name, or
 *   "field.key" for one entry of a map field (props, bindings, meta, modes, settings).
 *   Patching a record that does not exist is a no-op (a delete wins over an edit).
 * - del: delete a record. Deleting a missing record is a no-op.
 *
 * Every change is total (never throws), so any ordered log can be replayed.
 */
export const Change = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("put"),
    table: TableName,
    id: z.string().min(1),
    value: z.record(z.string(), Json),
  }),
  z.object({
    op: z.literal("patch"),
    table: TableName,
    id: z.string().min(1),
    set: z.record(z.string(), Json),
    unset: z.array(z.string()),
  }),
  z.object({
    op: z.literal("del"),
    table: TableName,
    id: z.string().min(1),
  }),
]);
export type Change = z.infer<typeof Change>;

export const Actor = z.object({
  kind: z.enum(["user", "agent", "system"]),
  id: z.string().min(1),
  name: z.string().optional(),
});
export type Actor = z.infer<typeof Actor>;

/** One entry of the change log: the result of one command. */
export const Transaction = z.object({
  id: z.string().min(1),
  actor: Actor,
  /** Milliseconds since the epoch, set by whoever created it. */
  time: z.number(),
  /** Name of the command that produced it, if any; "batch" for several run as one. */
  command: z.string().optional(),
  /** For a batch: the names of its commands, in order. */
  steps: z.array(z.string()).optional(),
  changes: z.array(Change),
});
export type Transaction = z.infer<typeof Transaction>;
