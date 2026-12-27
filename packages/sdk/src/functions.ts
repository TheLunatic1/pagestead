/**
 * Types for a server function: a file in `code/functions/`, which runs on the server and
 * never reaches the visitor's browser. `contact.ts` answers at `/api/contact`,
 * `orders/[id].ts` at `/api/orders/<anything>`. It exports what it does:
 *
 * ```ts
 * import type { FunctionContext } from "@pagestead/sdk/functions";
 *
 * export async function POST(request: Request, { email, env }: FunctionContext) {
 *   const { name } = await request.json();
 *   await email.send({ to: env.OWNER_EMAIL, subject: "Hello", text: `From ${name}` });
 *   return { sent: true };
 * }
 *
 * // Every day at eight (UTC).
 * export const schedule = "0 8 * * *";
 * export async function scheduled(context: FunctionContext) {}
 *
 * // When something happens on the site.
 * export const on = ["form"];
 * export async function event(happened: SiteEvent, context: FunctionContext) {}
 * ```
 */

export type SiteEventName = "content" | "form" | "member" | "order" | "version" | "publish";

export interface SiteEvent {
  name: SiteEventName;
  data: Record<string, unknown>;
}

export interface FunctionEntry {
  id: string;
  slug: string;
  [field: string]: unknown;
}

export interface FunctionMember {
  id: string;
  name: string;
  /** What they joined with. Only a server that sends mail has had them prove that it is theirs. */
  email: string;
  groups: string[];
}

export interface FunctionContext {
  /** The `[parts]` of the address. */
  params: Record<string, string>;
  /** Secrets and settings from the Studio, or from the host. */
  env: Record<string, string>;
  /** The visitor's address, when the server knows it. */
  ip: string | null;
  /** The member of the site who asks, when somebody is signed in (only on the server). */
  member: FunctionMember | null;
  content: {
    /** Published entries, or drafts too. */
    list(collection: string, query?: { drafts?: boolean }): Promise<FunctionEntry[]>;
    create(
      collection: string,
      values: Record<string, unknown>,
      options?: { slug?: string; publish?: boolean },
    ): Promise<{ id: string }>;
    update(
      id: string,
      values: Record<string, unknown>,
      options?: { publish?: boolean },
    ): Promise<void>;
    remove(id: string): Promise<void>;
  };
  email: {
    send(mail: {
      to: string | string[];
      subject: string;
      text: string;
      replyTo?: string;
    }): Promise<void>;
  };
  /** Small values that are kept: counters, tokens, what was seen last. */
  store: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
    /** Keys that begin with `prefix`, in order. */
    keys(prefix?: string): Promise<string[]>;
    /** Adds to a number in one step and returns the new one. */
    add(key: string, by?: number): Promise<number>;
  };
}
