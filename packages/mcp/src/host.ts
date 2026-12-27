import {
  BatchError,
  type BatchStep,
  CommandError,
  type CommandRegistry,
  type Permission,
  randomId,
} from "@pagestead/commands";
import type { Change, Document, JsonValue } from "@pagestead/schema";

/** A code component of the site, as the overview lists it. */
export interface McpComponent {
  /** The custom tag pages use: "c-hero3d". */
  tag: string;
  /** For people: "Hero3D". */
  name: string;
  /** Site-relative POSIX path of the source file. */
  file: string;
  /** Editable props by name; each definition may carry a `type`. */
  props?: Readonly<Record<string, unknown>>;
  /** The component draws its children, so nodes may be inserted into it. */
  slot?: boolean;
  /** Set while the file does not build. */
  error?: { message: string };
}

/** A page as it was seen at one width. */
export interface PageLook {
  width: number;
  height: number;
  /** The page is higher than the picture. */
  cut: boolean;
  /** What is measurably wrong, in words. */
  issues: string[];
  picture: { mediaType: string; data: string };
}

export interface McpDraft {
  id: string;
  name: string;
  by: string;
  createdAt: string;
  ready: boolean;
  /** Address of the draft as visitors would see it. */
  preview: string;
}

/** Drafts of the site, as far as the caller may use them. */
export interface McpDrafts {
  list(): Promise<McpDraft[]>;
  /** The draft as a site of its own. Throws when there is none. */
  host(id: string): Promise<McpHost>;
  compare(id: string): Promise<object>;
  /** Missing, like `submit`, for a caller that may not write. */
  create?(name: string): Promise<McpDraft>;
  submit?(id: string, note: string): Promise<McpDraft>;
}

/** What the MCP server needs from the Engine: one site's document, seen as one caller. */
export interface McpHost {
  /** Current document. */
  getDoc(): Document;
  /** Run a command as this MCP caller. Throws CommandError. */
  execute(name: string, input: unknown): { result?: JsonValue; inverse: Change[]; seq: number };
  /**
   * Run several commands as this MCP caller, as one transaction and one undo step: all
   * of them, or none. `ids` are given to new records in order, before fresh ones.
   * Throws CommandError; a BatchError names the step that failed.
   */
  executeBatch(
    steps: readonly BatchStep[],
    ids?: readonly string[],
  ): { results: JsonValue[]; seq: number };
  registry: CommandRegistry;
  /** Site name etc. for the overview tool. */
  site: { name: string };
  /**
   * The site's code components as they are now. They live in files, not in the document,
   * so only the host knows them; without this the overview says so instead of listing none.
   */
  components?: () => readonly McpComponent[];
  /**
   * The caller's permissions, when the host knows them. Multi-command tools work their
   * commands out on a private copy first; with this set, a forbidden step fails there
   * with the plain command error. Without it `execute` and `executeBatch` still refuse.
   */
  permissions?: ReadonlySet<Permission> | "*";
  /** Look at an address of the site in a browser. Without it there is no such tool. */
  look?: (path: string, widths: readonly number[]) => Promise<PageLook[]>;
  /** What search engines and visitors would stumble over, a line each. */
  audit?: () => Promise<string[]>;
  /** The site's components and server functions as files. Without it there are no such tools. */
  code?: {
    list(): Promise<{
      files: { path: string; waiting: boolean }[];
      packages: string[];
      problems: string[];
    }>;
    read(path: string): Promise<string>;
    /** What is wrong with it once it is written, and the tag of a component. */
    write(path: string, text: string): Promise<{ problems: string[]; tag?: string }>;
  };
  /** Copies of the site to work in. Without it every tool works on the site itself. */
  drafts?: McpDrafts;
  /** The caller may change drafts and not the site: said at the start and when refused. */
  draftsOnly?: boolean;
}

/** A failure whose message is written for the agent and returned as a tool error. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

/** Where a plan sends its commands: the rehearsal copy or the real document. */
export interface Executor {
  getDoc(): Document;
  execute(name: string, input: unknown): { result?: JsonValue };
}

function describeIssues(details: unknown): string[] {
  if (!Array.isArray(details)) return [];
  const lines: string[] = [];
  for (const issue of details.slice(0, 12)) {
    if (typeof issue !== "object" || issue === null) continue;
    const record = issue as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "invalid";
    if (Array.isArray(record.path)) {
      // A zod issue: say which field of the input is wrong.
      lines.push(`  - ${record.path.length > 0 ? record.path.join(".") : "(input)"}: ${message}`);
    } else if (typeof record.table === "string") {
      lines.push(`  - ${record.table}/${String(record.id)}: ${message}`);
    }
  }
  if (details.length > 12) lines.push(`  - and ${details.length - 12} more`);
  return lines;
}

const HINTS: Partial<Record<CommandError["code"], string>> = {
  unknown_command: "Call search_commands to list the commands that exist.",
  invalid_input: "Fix the fields listed and call again; search_commands shows the input schema.",
  forbidden: "This connection is not allowed to do that. Do not retry; tell the user.",
  invalid_result: "The command would have left the document inconsistent, so it was refused.",
};

/** One message an agent can act on: the error code, what went wrong, and where. */
export function formatError(error: unknown): string {
  if (error instanceof BatchError)
    return `Step ${error.index} (${error.command}) failed. ${formatError(error.cause)}`;
  if (error instanceof CommandError) {
    const lines = [`[${error.code}] ${error.message}`, ...describeIssues(error.details)];
    const hint = HINTS[error.code];
    if (hint) lines.push(hint);
    return lines.join("\n");
  }
  if (error instanceof ToolError) return error.message;
  return `[internal_error] ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * Run several commands as one unit: one transaction, one undo step, all or nothing.
 * A plan decides each command from the results of the ones before it, so it is first
 * worked out against a private copy of the document, which records the commands and
 * the ids they drew; the recording is then run for real as a single batch with those
 * same ids. Both happen in one synchronous turn, so no other edit can land between
 * them and the batch gives exactly what the plan saw.
 */
export function runAtomic<T>(
  host: McpHost,
  plan: (exec: Executor) => T,
): { value: T; seq: number | undefined; commands: number } {
  let scratch = host.getDoc();
  const steps: BatchStep[] = [];
  const ids: string[] = [];
  let value: T;
  try {
    value = plan({
      getDoc: () => scratch,
      execute(name, input) {
        const done = host.registry.execute(name, input, {
          doc: scratch,
          actor: { kind: "agent", id: "mcp" },
          permissions: host.permissions ?? "*",
          newId: () => {
            const id = randomId();
            ids.push(id);
            return id;
          },
        });
        scratch = done.doc;
        steps.push({ name, input });
        return { result: done.result };
      },
    });
    if (steps.length === 0) return { value, seq: undefined, commands: 0 };
    const { seq } = host.executeBatch(steps, ids);
    return { value, seq, commands: steps.length };
  } catch (error) {
    throw new ToolError(`${formatError(error)}\nNothing was applied.`);
  }
}
