import { apply, invert, validate } from "@pagestead/doc";
import {
  type Actor,
  type Change,
  type Document,
  isId,
  type JsonValue,
  type Transaction,
} from "@pagestead/schema";
import type { z } from "zod";
import { resolveRefs } from "./refs.ts";

/**
 * The command layer. Nothing changes a document except through a registered command.
 * Each command is, from one definition: a Studio action, a palette entry, a REST
 * endpoint, an MCP tool, a CLI subcommand, an audit-log entry and an undo step.
 */
export type Permission =
  "design.read" | "design.write" | "content.write" | "code.write" | "publish" | "admin";

export interface CommandContext {
  /** The document the command runs against. Read-only. */
  readonly doc: Document;
  readonly actor: Actor;
  /** A new unique id for a page, node, class or token. */
  newId(): string;
  /**
   * An id worked out from other ids rather than drawn at random (a text node's, from its
   * parent and order key). Returns `candidate` when it is a valid id nothing else has,
   * otherwise a new unique id, so the caller always gets one it can use.
   */
  derivedId(candidate: string): string;
  /** For the few commands where what is touched decides how much is needed to touch it. */
  can(permission: Permission): boolean;
}

export interface CommandOutput {
  changes: Change[];
  /** Returned to the caller (new ids and the like). */
  result?: JsonValue;
}

export interface CommandDef<I extends z.ZodType = z.ZodType> {
  /** "noun.verb" */
  name: string;
  /** One sentence, read by people in the palette and by agents as the tool description. */
  description: string;
  input: I;
  permission: Permission;
  /** True when it deletes data; callers ask for confirmation. */
  destructive: boolean;
  run(ctx: CommandContext, input: z.output<I>): CommandOutput;
}

export function defineCommand<I extends z.ZodType>(def: CommandDef<I>): CommandDef<I> {
  return def;
}

export type CommandErrorCode =
  "unknown_command" | "invalid_input" | "forbidden" | "rejected" | "invalid_result";

/** The name a batch has as a transaction's command. No command can be registered under it. */
export const BATCH_COMMAND = "batch";

export class CommandError extends Error {
  constructor(
    readonly code: CommandErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

/** A failed step of a batch: the step's own error, with its position. Nothing was applied. */
export class BatchError extends CommandError {
  constructor(
    /** Index of the failed step, counted from 0. */
    readonly index: number,
    /** Name of the command at that step. */
    readonly command: string,
    override readonly cause: CommandError,
  ) {
    super(cause.code, `step ${index} (${command}): ${cause.message}`, cause.details);
    this.name = "BatchError";
  }
}

/** Throw from a command's run() when the request cannot be carried out. */
export function reject(message: string): never {
  throw new CommandError("rejected", message);
}

export interface ExecuteOptions {
  doc: Document;
  actor: Actor;
  /** Permissions the actor holds; "*" means all. */
  permissions: ReadonlySet<Permission> | "*";
  newId?: () => string;
  now?: () => number;
}

export interface ExecuteResult {
  /** The document after the command. */
  doc: Document;
  transaction: Transaction;
  /** Changes that undo the transaction. */
  inverse: Change[];
  result?: JsonValue;
}

export interface BatchStep {
  name: string;
  /** May hold `{"$ref": "steps[N].result.path"}` objects; see `resolveRefs`. */
  input: unknown;
}

export interface BatchResult extends ExecuteResult {
  /** The result of each step, in order; null for a command that returns nothing. */
  result: JsonValue[];
}

/** Hands out ids for one command or one batch, never one the document or an earlier call has. */
class IdSource {
  private readonly used = new Set<string>();

  constructor(
    private readonly next: () => string,
    private doc: Document,
  ) {}

  /**
   * The next step of a batch: it sees the records earlier steps created, and an id is
   * free again once its record is gone, exactly as when the steps run one by one.
   */
  moveTo(doc: Document): void {
    this.doc = doc;
    this.used.clear();
  }

  private taken(id: string): boolean {
    const { doc } = this;
    // `in`, not hasOwn: an id that names an inherited member is never handed out either.
    return (
      this.used.has(id) ||
      id in doc.nodes ||
      id in doc.pages ||
      id in doc.styleSources ||
      id in doc.tokens ||
      id in (doc.components ?? {}) ||
      id in (doc.entries ?? {})
    );
  }

  newId = (): string => {
    for (;;) {
      const id = this.next();
      if (this.taken(id)) continue;
      this.used.add(id);
      return id;
    }
  };

  derivedId = (candidate: string): string => {
    if (!isId(candidate) || this.taken(candidate)) return this.newId();
    this.used.add(candidate);
    return candidate;
  };
}

/**
 * A value exactly as JSON stores it. The log, the database and the wire all carry
 * JSON, so anything JSON would alter (-0 becomes 0, undefined keys vanish) is
 * altered here first; otherwise the live document and its saved copy could differ.
 */
export function jsonExact<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export function randomId(length = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return id;
}

export class CommandRegistry {
  private readonly commands = new Map<string, CommandDef>();

  register(...defs: CommandDef<any>[]): this {
    for (const def of defs) {
      if (def.name === BATCH_COMMAND) throw new Error(`"${BATCH_COMMAND}" is not a command name`);
      if (this.commands.has(def.name)) throw new Error(`command ${def.name} is already registered`);
      this.commands.set(def.name, def as CommandDef);
    }
    return this;
  }

  get(name: string): CommandDef | undefined {
    return this.commands.get(name);
  }

  list(): CommandDef[] {
    return [...this.commands.values()];
  }

  private run(
    name: string,
    input: unknown,
    doc: Document,
    options: ExecuteOptions,
    ids: IdSource,
  ): { doc: Document; changes: Change[]; result?: JsonValue } {
    const def = this.commands.get(name);
    if (!def) throw new CommandError("unknown_command", `unknown command: ${name}`);

    if (options.permissions !== "*" && !options.permissions.has(def.permission))
      throw new CommandError("forbidden", `${name} requires the ${def.permission} permission`);

    const parsed = def.input.safeParse(input);
    if (!parsed.success)
      throw new CommandError("invalid_input", `invalid input for ${name}`, parsed.error.issues);

    const { permissions } = options;
    const output = def.run(
      {
        doc,
        actor: options.actor,
        newId: ids.newId,
        derivedId: ids.derivedId,
        can: (permission) => permissions === "*" || permissions.has(permission),
      },
      parsed.data,
    );
    const changes = jsonExact(output.changes);
    const next = apply(doc, changes);
    const issues = validate(next);
    if (issues.length > 0)
      throw new CommandError("invalid_result", `${name} would corrupt the document`, issues);
    return { doc: next, changes, result: output.result };
  }

  /**
   * Validate, authorize and run a command. Throws CommandError; on success the
   * returned document is guaranteed to satisfy every invariant.
   */
  execute(name: string, input: unknown, options: ExecuteOptions): ExecuteResult {
    const ids = new IdSource(options.newId ?? randomId, options.doc);
    const done = this.run(name, input, options.doc, options, ids);
    return {
      doc: done.doc,
      inverse: invert(options.doc, done.changes),
      result: done.result,
      transaction: {
        id: randomId(16),
        actor: options.actor,
        time: (options.now ?? Date.now)(),
        command: name,
        changes: done.changes,
      },
    };
  }

  /**
   * Run several commands as one: each step sees the document the steps before it left,
   * and may use their results through `{"$ref": "steps[N].result.path"}`. All or nothing:
   * if any step fails, BatchError names it and no document is returned. The outcome is
   * one transaction (command "batch") and one inverse, so it is one undo step.
   */
  executeBatch(steps: readonly BatchStep[], options: ExecuteOptions): BatchResult {
    if (steps.length === 0)
      throw new CommandError("invalid_input", "a batch needs at least one step");
    const ids = new IdSource(options.newId ?? randomId, options.doc);
    let doc = options.doc;
    const changes: Change[] = [];
    const results: (JsonValue | undefined)[] = [];
    steps.forEach((step, index) => {
      try {
        ids.moveTo(doc);
        const done = this.run(
          step.name,
          resolveRefs(step.input, results, index),
          doc,
          options,
          ids,
        );
        doc = done.doc;
        changes.push(...done.changes);
        results.push(done.result);
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        throw new BatchError(index, step.name, error);
      }
    });
    return {
      doc,
      inverse: invert(options.doc, changes),
      result: results.map((result) => result ?? null),
      transaction: {
        id: randomId(16),
        actor: options.actor,
        time: (options.now ?? Date.now)(),
        command: BATCH_COMMAND,
        steps: steps.map((step) => step.name),
        changes,
      },
    };
  }
}
