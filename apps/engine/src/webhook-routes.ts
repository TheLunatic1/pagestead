import type { Permission } from "@pagestead/commands";
import type { Context, Env, Hono, MiddlewareHandler } from "hono";
import { type Webhook, WebhookError, type Webhooks } from "./webhooks.ts";

export interface WebhookRouteDeps<E extends Env> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  webhooks: Webhooks;
}

/** What the server tells other programs. Only for admins: a call carries the site's content. */
export function registerWebhookRoutes<E extends Env>(
  host: Hono<E>,
  deps: WebhookRouteDeps<E>,
): void {
  const app = host as unknown as Hono;
  const { need, errorBody, readJson, webhooks } = deps as unknown as WebhookRouteDeps<Env>;
  const missing = (c: Context) => c.json(errorBody("not_found", "no such webhook"), 404);

  app.get("/_api/webhooks", need("admin"), async (c) =>
    c.json({ webhooks: await webhooks.list() }),
  );

  app.post("/_api/webhooks", need("admin"), async (c) => {
    const body = ((await readJson(c)) ?? {}) as { url?: unknown; events?: unknown };
    if (typeof body.url !== "string" || !Array.isArray(body.events))
      return c.json(
        errorBody("invalid_input", 'the body must be {"url": "https://…", "events": ["content"]}'),
        400,
      );
    let webhook: Webhook;
    try {
      webhook = await webhooks.add(body.url, body.events.map(String));
    } catch (error) {
      if (!(error instanceof WebhookError)) throw error;
      return c.json(errorBody("invalid_input", error.message), 400);
    }
    return c.json({ webhook }, 201);
  });

  app.delete("/_api/webhooks/:id", need("admin"), async (c) =>
    (await webhooks.remove(c.req.param("id") ?? "")) ? c.json({ removed: true }) : missing(c),
  );

  app.post("/_api/webhooks/:id/test", need("admin"), async (c) => {
    const webhook = await webhooks.test(c.req.param("id") ?? "");
    return webhook ? c.json({ webhook }) : missing(c);
  });
}
