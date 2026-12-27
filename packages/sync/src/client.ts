import {
  type BatchStep,
  CommandError,
  type CommandRegistry,
  type ExecuteOptions,
  randomId,
} from "@pagestead/commands";
import { apply, diff } from "@pagestead/doc";
import {
  type Actor,
  type Change,
  type Document,
  emptyDocument,
  type JsonValue,
} from "@pagestead/schema";
import {
  type ClientMessage,
  type HistoryDepth,
  type ServerMessage,
  UNDO_LIMIT,
} from "./protocol.ts";

/** A request the Engine has not answered yet. Edits are re-run on every rebase. */
type Pending =
  | { id: string; type: "command"; name: string; input: unknown; ids: string[] }
  | { id: string; type: "batch"; steps: BatchStep[]; ids: string[] }
  | { id: string; type: "undo" }
  | { id: string; type: "redo" };

export interface DispatchOutcome<R = JsonValue | undefined> {
  /** Resolves with the confirmed result, or rejects with the Engine's reason. */
  confirmed: Promise<R>;
  /** The predicted result, available immediately (new ids and the like). */
  result: R;
}

export type ChangesListener = (changes: readonly Change[], doc: Document) => void;

/**
 * The client half of sync. Edits show at once: a command runs locally against the
 * view, is sent to the Engine, and stays "pending" until the Engine confirms it.
 *
 *   view = confirmed document + every pending command re-run on top
 *
 * When someone else's change arrives first, pending commands are simply re-run on
 * the new confirmed document, so the view always converges on what the Engine has.
 */
export class SyncClient {
  private confirmedDoc: Document = emptyDocument();
  private viewDoc: Document = this.confirmedDoc;
  private seq = -1;
  private clientId: string | undefined;
  private pending: Pending[] = [];
  /** Undo and redo depth as of the Engine's last answer to this client. */
  private confirmedHistory: HistoryDepth = { undo: 0, redo: 0 };
  private readonly waiting = new Map<
    string,
    { resolve(value: JsonValue | undefined): void; reject(error: Error): void }
  >();
  private readonly listeners = new Set<() => void>();
  private readonly changeListeners = new Set<ChangesListener>();
  private actor: Actor = { kind: "user", id: "local" };

  constructor(
    private readonly registry: CommandRegistry,
    private readonly send: (message: ClientMessage) => void,
  ) {}

  /** The document to draw: confirmed state plus local edits still in flight. */
  get doc(): Document {
    return this.viewDoc;
  }

  get ready(): boolean {
    return this.seq >= 0;
  }

  /** Edits sent and not yet confirmed. */
  get pendingCount(): number {
    return this.pending.filter((p) => p.type === "command" || p.type === "batch").length;
  }

  /**
   * How many steps can be undone and redone: what the Engine last reported, moved on by
   * the requests it has not answered yet, so a button is right the moment it is pressed.
   */
  get history(): HistoryDepth {
    let { undo, redo } = this.confirmedHistory;
    for (const request of this.pending) {
      if (request.type === "undo") {
        if (undo > 0) [undo, redo] = [undo - 1, redo + 1];
      } else if (request.type === "redo") {
        if (redo > 0) [undo, redo] = [undo + 1, redo - 1];
      } else [undo, redo] = [Math.min(undo + 1, UNDO_LIMIT), 0];
    }
    return { undo, redo };
  }

  get canUndo(): boolean {
    return this.history.undo > 0;
  }

  get canRedo(): boolean {
    return this.history.redo > 0;
  }

  setActor(actor: Actor): void {
    this.actor = actor;
  }

  /** Called after anything changes: the view, the pending count, the history depth. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Called whenever the view becomes another document, with the changes that turn the
   * previous view into the new one: `apply(previous, changes)` equals `doc`, whatever
   * caused the move (a local edit, someone else's, a rejection, a reconnection). Runs
   * before the `subscribe` listeners.
   */
  onChanges(listener: ChangesListener): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private predictOptions(doc: Document, newId: () => string): ExecuteOptions {
    // The Engine enforces permissions; this run is only a prediction.
    return { doc, actor: this.actor, permissions: "*", newId };
  }

  private track<R extends JsonValue | undefined>(id: string): Promise<R> {
    const confirmed = new Promise<JsonValue | undefined>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
    });
    // A caller that only cares about the optimistic result must not crash on rejection.
    confirmed.catch(() => {});
    return confirmed as Promise<R>;
  }

  /**
   * Run a command. Throws CommandError at once if it is invalid locally; otherwise
   * the view updates immediately and the returned promise settles on confirmation.
   */
  dispatch(name: string, input: unknown): DispatchOutcome {
    const ids: string[] = [];
    const local = this.registry.execute(
      name,
      input,
      this.predictOptions(this.viewDoc, () => {
        const id = randomId();
        ids.push(id);
        return id;
      }),
    );
    const id = randomId(12);
    this.pending.push({ id, type: "command", name, input, ids });
    this.viewDoc = local.doc;
    const confirmed = this.track<JsonValue | undefined>(id);
    this.send({ type: "command", id, name, input, ids });
    this.emit(local.transaction.changes);
    return { confirmed, result: local.result };
  }

  /**
   * Run several commands as one edit: one transaction, one undo step, all or nothing.
   * A step's input may use an earlier step's result as `{"$ref": "steps[N].result.path"}`.
   * Behaves like `dispatch`; the result is the list of the steps' results.
   */
  dispatchBatch(steps: readonly BatchStep[]): DispatchOutcome<JsonValue[]> {
    const ids: string[] = [];
    const copy = steps.map((step) => ({ name: step.name, input: step.input }));
    const local = this.registry.executeBatch(
      copy,
      this.predictOptions(this.viewDoc, () => {
        const id = randomId();
        ids.push(id);
        return id;
      }),
    );
    const id = randomId(12);
    this.pending.push({ id, type: "batch", steps: copy, ids });
    this.viewDoc = local.doc;
    const confirmed = this.track<JsonValue[]>(id);
    this.send({ type: "batch", id, steps: copy, ids });
    this.emit(local.transaction.changes);
    return { confirmed, result: local.result };
  }

  undo(): void {
    this.request("undo");
  }

  redo(): void {
    this.request("redo");
  }

  private request(type: "undo" | "redo"): void {
    const id = randomId(12);
    this.pending.push({ id, type });
    this.send({ type, id });
    this.emit([]);
  }

  /** Feed every message from the Engine here, in the order received. */
  receive(message: ServerMessage): void {
    const before = this.viewDoc;
    // With nothing of ours in flight the view is the confirmed document, and a
    // transaction's own changes are exactly what moves it.
    let exact: readonly Change[] | undefined;
    switch (message.type) {
      case "welcome":
        // A (re)connection: in-flight requests on the old connection are lost.
        for (const waiter of this.waiting.values())
          waiter.reject(new CommandError("rejected", "connection was reset"));
        this.waiting.clear();
        this.pending = [];
        this.clientId = message.clientId;
        this.seq = message.seq;
        this.confirmedDoc = message.doc;
        this.confirmedHistory = message.history;
        break;
      case "tx": {
        if (message.seq <= this.seq) return; // duplicate
        if (before === this.confirmedDoc) exact = message.tx.changes;
        this.seq = message.seq;
        this.confirmedDoc = apply(this.confirmedDoc, message.tx.changes);
        const origin = message.origin;
        if (origin && origin.clientId === this.clientId) {
          if (message.history) this.confirmedHistory = message.history;
          this.settle(origin.id)?.resolve(message.result);
        }
        break;
      }
      case "reject":
        if (message.history) this.confirmedHistory = message.history;
        this.settle(message.id)?.reject(
          new CommandError("rejected", message.message, { code: message.code }),
        );
        break;
    }
    this.rebase();
    if (this.viewDoc === before) this.emit([]);
    else if (exact && this.viewDoc === this.confirmedDoc) this.emit(exact);
    else this.emit(diff(before, this.viewDoc));
  }

  private settle(id: string) {
    this.pending = this.pending.filter((p) => p.id !== id);
    const waiter = this.waiting.get(id);
    this.waiting.delete(id);
    return waiter;
  }

  /** Recompute the view. A pending command that no longer applies is skipped; the Engine will reject it. */
  private rebase(): void {
    let doc = this.confirmedDoc;
    for (const request of this.pending) {
      if (request.type === "undo" || request.type === "redo") continue;
      let next = 0;
      const options = this.predictOptions(doc, () => request.ids[next++] ?? randomId());
      try {
        doc =
          request.type === "batch"
            ? this.registry.executeBatch(request.steps, options).doc
            : this.registry.execute(request.name, request.input, options).doc;
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
      }
    }
    this.viewDoc = doc;
  }

  private emit(changes: readonly Change[]): void {
    if (changes.length > 0)
      for (const listener of this.changeListeners) listener(changes, this.viewDoc);
    for (const listener of this.listeners) listener();
  }
}
