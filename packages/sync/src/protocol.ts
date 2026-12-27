import { Change, Document, Id, Json, Transaction } from "@pagestead/schema";
import { z } from "zod";

/** How many steps back each client can undo. Older steps are forgotten. */
export const UNDO_LIMIT = 200;

/**
 * How many steps the receiving client can undo and redo, as of this message. Sent only
 * when it may have changed for that client: on connecting, and with the answer to each
 * of its own requests. Other people's edits never change it.
 */
export const HistoryDepth = z.object({
  undo: z.number().int().min(0),
  redo: z.number().int().min(0),
});
export type HistoryDepth = z.infer<typeof HistoryDepth>;

const HistoryStep = z.object({
  /** Changes that reverse the step when applied to the document as it is then. */
  changes: z.array(Change),
  label: z.string(),
});

/**
 * One client's undo and redo steps, oldest first: what `Connection.exportHistory` gives
 * and `DocServer.connect` takes back. Plain JSON, so it can be kept wherever the
 * document is kept. It belongs to the document it was exported with: restore it only
 * next to that same document.
 */
export const HistorySnapshot = z.object({
  undo: z.array(HistoryStep).max(UNDO_LIMIT),
  redo: z.array(HistoryStep).max(UNDO_LIMIT),
});
export type HistorySnapshot = z.infer<typeof HistorySnapshot>;

/** Most steps a client may send as one batch. */
export const MAX_BATCH_STEPS = 500;

const RequestId = z.string().min(1).max(64);
const Ids = z.array(Id).max(10_000);

/**
 * The wire protocol between a client (Studio, canvas) and the Engine.
 *
 * Clients send commands, not changes: the Engine re-runs each command against the
 * authoritative document, so every edit is validated and permission-checked in one
 * place. A client includes the ids it generated while predicting the command, so
 * the confirmed result uses the same ids as the prediction.
 */
export const ClientMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("command"),
    /** Unique per client; echoed back in the confirmation or rejection. */
    id: RequestId,
    name: z.string().min(1),
    input: z.unknown(),
    ids: Ids,
  }),
  /** Several commands as one transaction and one undo step: all are applied, or none. */
  z.object({
    type: z.literal("batch"),
    id: RequestId,
    steps: z
      .array(z.object({ name: z.string().min(1), input: z.unknown() }))
      .min(1)
      .max(MAX_BATCH_STEPS),
    /** The ids generated while predicting all the steps, in the order they were drawn. */
    ids: Ids,
  }),
  z.object({ type: z.literal("undo"), id: RequestId }),
  z.object({ type: z.literal("redo"), id: RequestId }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion("type", [
  /** First message on every connection: the full document and its sequence number. */
  z.object({
    type: z.literal("welcome"),
    clientId: z.string(),
    seq: z.number().int(),
    doc: Document,
    history: HistoryDepth,
  }),
  /** One confirmed transaction, broadcast to every client in order. */
  z.object({
    type: z.literal("tx"),
    seq: z.number().int(),
    tx: Transaction,
    /** Which client request produced it, if any. */
    origin: z.object({ clientId: z.string(), id: z.string() }).optional(),
    /** A command's result; for a batch, the result of each step in order. */
    result: Json.optional(),
    /** Present only in the copy sent to the client named by `origin`. */
    history: HistoryDepth.optional(),
  }),
  /** Sent only to the client whose request failed. */
  z.object({
    type: z.literal("reject"),
    id: z.string(),
    code: z.string(),
    message: z.string(),
    /** An undo that no longer applies is dropped, so a rejection can change the depths. */
    history: HistoryDepth.optional(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
