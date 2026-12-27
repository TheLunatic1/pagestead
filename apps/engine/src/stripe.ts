import { createHmac, timingSafeEqual } from "node:crypto";

/** The few things the store asks of Stripe. What a card number is never comes through here. */

export interface StripeKeys {
  key: string;
  /** Signs what Stripe sends by itself. */
  webhookSecret?: string | undefined;
  /** For tests. */
  url?: string | undefined;
}

export class StripeError extends Error {}

type Fields = { [name: string]: Fields | Fields[] | string | number | boolean | undefined };

/** `{a: {b: [1]}}` as `a[b][0]=1`, which is what Stripe reads. */
export function encodeFields(fields: Fields, into = new URLSearchParams(), prefix = "") {
  for (const [name, value] of Object.entries(fields)) {
    const key = prefix ? `${prefix}[${name}]` : name;
    if (value === undefined) continue;
    if (typeof value === "object") encodeFields(value as Fields, into, key);
    else into.set(key, String(value));
  }
  return into;
}

export interface StripeAddress {
  line1?: string | null;
  line2?: string | null;
  postal_code?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
}
interface Shipped {
  name?: string | null;
  address?: StripeAddress | null;
}
export interface StripeSession {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired" | null;
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  total_details?: { amount_tax: number; amount_shipping: number; amount_discount: number } | null;
  customer_details?: {
    email?: string | null;
    name?: string | null;
    address?: StripeAddress | null;
  };
  /** Where it is depends on the age of the account. */
  shipping_details?: Shipped | null;
  collected_information?: { shipping_details?: Shipped | null } | null;
  payment_intent: string | null;
}

export class Stripe {
  constructor(private readonly keys: StripeKeys) {}

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    fields?: Fields,
    once?: string,
  ): Promise<T> {
    const answer = await fetch(`${this.keys.url ?? "https://api.stripe.com"}/v1/${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${this.keys.key}`,
        ...(once ? { "Idempotency-Key": once } : {}),
      },
      ...(fields ? { body: encodeFields(fields) } : {}),
    }).catch(() => {
      throw new StripeError("Stripe could not be reached");
    });
    const body = (await answer.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!answer.ok) {
      // A message can repeat part of the key.
      const said = (body.error?.message ?? `status ${answer.status}`).replace(
        /\b[a-z]{2}_(?:live|test)_\S+/g,
        "…",
      );
      throw new StripeError(`Stripe says: ${said}`);
    }
    return body as T;
  }

  checkout(fields: Fields, once: string): Promise<StripeSession> {
    return this.call("POST", "checkout/sessions", fields, once);
  }

  session(id: string): Promise<StripeSession> {
    return this.call("GET", `checkout/sessions/${encodeURIComponent(id)}`);
  }

  expire(id: string): Promise<StripeSession> {
    return this.call("POST", `checkout/sessions/${encodeURIComponent(id)}/expire`, {});
  }

  refund(payment: string, amount: number, once: string): Promise<{ id: string }> {
    return this.call("POST", "refunds", { payment_intent: payment, amount }, once);
  }

  /** What Stripe sent, when it is from Stripe and not old. */
  event(
    body: string,
    signature: string | undefined,
    now = Date.now(),
  ): { type: string; data: { object: Record<string, unknown> } } | undefined {
    const { webhookSecret } = this.keys;
    if (!webhookSecret || !signature) return undefined;
    const parts = signature.split(",").map((part) => part.trim().split("=") as [string, string]);
    const time = parts.find(([name]) => name === "t")?.[1];
    if (!time || !(Math.abs(now / 1000 - Number(time)) < 300)) return undefined;
    const right = createHmac("sha256", webhookSecret).update(`${time}.${body}`).digest();
    const signed = parts.some(([name, value]) => {
      const given = Buffer.from(value ?? "", "hex");
      return name === "v1" && given.length === right.length && timingSafeEqual(given, right);
    });
    if (!signed) return undefined;
    try {
      return JSON.parse(body);
    } catch {
      return undefined;
    }
  }
}
