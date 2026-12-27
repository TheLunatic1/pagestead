import {
  type BatchStep,
  CommandError,
  type CommandRegistry,
  type ExecuteOptions,
  jsonExact,
  type Permission,
  randomId,
} from "@pagestead/commands";
import { apply, invert, validate } from "@pagestead/doc";
import type { Actor, Change, Document, JsonValue, Transaction } from "@pagestead/schema";
import {
  ClientMessage,
  type HistoryDepth,
  HistorySnapshot,
  type ServerMessage,
  UNDO_LIMIT,
} from "./protocol.ts";

export interface Principal {
  actor: Actor;
  permissions: ReadonlySet<Permission> | "*";
}

export interface LogEntry {
  seq: number;
  tx: Transaction;
}

export interface Connection {
  readonly clientId: string;
  /** Handle one message from the client. Malformed messages are rejected, never thrown. */
  receive(raw: unknown): void;
  /**
   * This client's undo and redo steps as they are now, to keep beside the document and
   * hand to `connect` later. A copy: nothing done afterwards changes it.
   */
  exportHistory(): HistorySnapshot;
  close(): void;
}

export interface ConnectOptions {
  /**
   * Undo and redo steps from `exportHistory`, for a client coming back to the document
   * they were exported with (the in-page demo after a reload). Checked for shape; a
   * snapshot that does not parse is ignored and the client starts with no history.
   *
   * Only for a host that kept the snapshot itself. It is never read from a client: a
   * step is a list of raw changes, and although the result of replaying one is validated
   * like any undo, it is not permission-checked the way a command is.
   */
  history?: unknown;
}

type UndoStep = HistorySnapshot["undo"][number];

interface Client {
  id: string;
  principal: Principal;
  send(message: ServerMessage): void;
  undo: UndoStep[];
  redo: UndoStep[];
}

function depthOf(client: Client): HistoryDepth {
  return { undo: client.undo.length, redo: client.redo.length };
}

/**
 * The authoritative copy of one site's document. Every edit, whoever makes it
 * (a Studio window, an agent over MCP, a file changed on disk), goes through here,
 * gets a sequence number, and is broadcast to every connected client in order.
 */
export class DocServer {
  private current: Document;
  private sequence: number;
  private readonly clients = new Map<string, Client>();
  private readonly listeners = new Set<(entry: LogEntry, doc: Document) => void>();

  constructor(
    private readonly registry: CommandRegistry,
    doc: Document,
    seq = 0,
  ) {
    this.current = doc;
    this.sequence = seq;
  }

  get doc(): Document {
    return this.current;
  }

  get seq(): number {
    return this.sequence;
  }

  /** Called after every confirmed transaction: persistence, write-through to files. */
  onTransaction(listener: (entry: LogEntry, doc: Document) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  connect(
    principal: Principal,
    send: (message: ServerMessage) => void,
    options: ConnectOptions = {},
  ): Connection {
    const restored = HistorySnapshot.safeParse(options.history);
    const client: Client = {
      id: randomId(12),
      principal,
      send,
      undo: restored.success ? restored.data.undo : [],
      redo: restored.success ? restored.data.redo : [],
    };
    this.clients.set(client.id, client);
    send({
      type: "welcome",
      clientId: client.id,
      seq: this.sequence,
      doc: this.current,
      history: depthOf(client),
    });
    return {
      clientId: client.id,
      receive: (raw) => this.receive(client, raw),
      // Steps are never changed once made, so copying the two lists is enough.
      exportHistory: () => ({ undo: [...client.undo], redo: [...client.redo] }),
      close: () => {
        this.clients.delete(client.id);
      },
    };
  }

  /**
   * Run a command for a caller that is not a sync client (REST, MCP, CLI).
   * Throws CommandError.
   */
  execute(
    principal: Principal,
    name: string,
    input: unknown,
  ): { seq: number; tx: Transaction; inverse: Change[]; result?: JsonValue } {
    const result = this.registry.execute(name, input, this.options(principal, []));
    const seq = this.commit(result.doc, result.transaction, undefined, result.result);
    return { seq, tx: result.transaction, inverse: result.inverse, result: result.result };
  }

  /**
   * Run several commands as one transaction for a caller that is not a sync client:
   * all of them, or none. Throws BatchError naming the step that failed. `ids` are
   * given to new records in the order they are asked for, before fresh ones: a caller
   * that rehearsed the batch passes the ids it saw, and gets the same result.
   */
  executeBatch(
    principal: Principal,
    steps: readonly BatchStep[],
    ids: readonly string[] = [],
  ): { seq: number; tx: Transaction; inverse: Change[]; results: JsonValue[] } {
    const result = this.registry.executeBatch(steps, this.options(principal, ids));
    const seq = this.commit(result.doc, result.transaction, undefined, result.result);
    return { seq, tx: result.transaction, inverse: result.inverse, results: result.result };
  }

  /**
   * Apply raw changes from a trusted source inside the Engine (a file edited on disk,
   * `git pull`). Still validated: throws CommandError if the result would be invalid.
   */
  applyChanges(actor: Actor, rawChanges: Change[], label: string): number | undefined {
    if (rawChanges.length === 0) return undefined;
    const changes = jsonExact(rawChanges);
    const next = apply(this.current, changes);
    const issues = validate(next);
    if (issues.length > 0)
      throw new CommandError("invalid_result", `${label} would corrupt the document`, issues);
    const tx: Transaction = { id: randomId(16), actor, time: Date.now(), command: label, changes };
    return this.commit(next, tx);
  }

  private receive(client: Client, raw: unknown): void {
    const parsed = ClientMessage.safeParse(raw);
    if (!parsed.success) {
      const id =
        typeof (raw as { id?: unknown })?.id === "string" ? (raw as { id: string }).id : "";
      client.send({ type: "reject", id, code: "invalid_message", message: "malformed message" });
      return;
    }
    const message = parsed.data;
    try {
      if (message.type === "undo" || message.type === "redo") {
        this.history(client, message.type, message.id);
        return;
      }
      const options = this.options(client.principal, message.ids);
      const result =
        message.type === "batch"
          ? this.registry.executeBatch(message.steps, options)
          : this.registry.execute(message.name, message.input, options);
      client.undo.push({
        changes: result.inverse,
        label: message.type === "batch" ? "batch" : message.name,
      });
      if (client.undo.length > UNDO_LIMIT) client.undo.shift();
      client.redo.length = 0;
      this.commit(
        result.doc,
        result.transaction,
        { clientId: client.id, id: message.id },
        result.result,
      );
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      client.send({
        type: "reject",
        id: message.id,
        code: error.code,
        message: error.message,
        history: depthOf(client),
      });
    }
  }

  private options(principal: Principal, ids: readonly string[]): ExecuteOptions {
    let next = 0;
    return {
      doc: this.current,
      actor: principal.actor,
      permissions: principal.permissions,
      // Use the ids the client predicted with; the registry skips any that collide.
      newId: () => ids[next++] ?? randomId(),
    };
  }

  /**
   * Undo and redo replay stored inverse changes against the current document.
   * Other people may have edited since, so the result is validated; a step that no
   * longer applies cleanly (its target was deleted, say) is dropped with a rejection.
   */
  private history(client: Client, direction: "undo" | "redo", requestId: string): void {
    const from = direction === "undo" ? client.undo : client.redo;
    const to = direction === "undo" ? client.redo : client.undo;
    const step = from.pop();
    if (!step) throw new CommandError("rejected", `nothing to ${direction}`);
    const reverse = invert(this.current, step.changes);
    const next = apply(this.current, step.changes);
    if (validate(next).length > 0)
      throw new CommandError("rejected", `cannot ${direction}: the document has changed`);
    to.push({ changes: reverse, label: step.label });
    const tx: Transaction = {
      id: randomId(16),
      actor: client.principal.actor,
      time: Date.now(),
      command: `history.${direction}`,
      changes: step.changes,
    };
    this.commit(next, tx, { clientId: client.id, id: requestId });
  }

  private commit(
    doc: Document,
    tx: Transaction,
    origin?: { clientId: string; id: string },
    result?: JsonValue,
  ): number {
    this.current = doc;
    const seq = ++this.sequence;
    const message: ServerMessage = { type: "tx", seq, tx, origin, result };
    for (const client of this.clients.values())
      client.send(
        client.id === origin?.clientId ? { ...message, history: depthOf(client) } : message,
      );
    for (const listener of this.listeners) listener({ seq, tx }, doc);
    return seq;
  }
}
