export type StoreErrorCode =
  /** append() was given a sequence number that is not exactly the head + 1. */
  | "sequence_gap"
  /** snapshot() was given a sequence number behind what the store already holds. */
  | "stale_snapshot"
  /** The database was written by a newer version of this code. */
  | "newer_schema"
  /** A row read from disk is not valid; the message names it. */
  | "corrupt"
  | "closed";

export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "StoreError";
  }
}
