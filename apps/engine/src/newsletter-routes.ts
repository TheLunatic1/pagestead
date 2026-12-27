import type { Permission } from "@pagestead/commands";
import type { Automation } from "@pagestead/doc";
import { siteAutomations } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Automations } from "./automations.ts";
import { cells } from "./form-inbox.ts";
import { NEWSLETTER_PATH, type Newsletter, NewsletterError } from "./newsletter.ts";
import { formPage, SIGN_IN_HEADERS, sentPage } from "./sign-in-pages.ts";

/** The newsletter and the automations: what readers open from an email, and the Studio's half. */

export interface OutreachEnv {
  Variables: { site: { readonly doc: Document; readonly name: string } };
}

export interface OutreachDeps<E extends OutreachEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  site: { readonly doc: Document; readonly name: string };
  /** Both only where the site is public. */
  newsletter: Newsletter | undefined;
  automations: Automations | undefined;
}

export function registerOutreachRoutes<E extends OutreachEnv>(
  host: Hono<E>,
  deps: OutreachDeps<E>,
): void {
  const app = host as unknown as Hono<OutreachEnv>;
  const { need, errorBody, readJson, site, newsletter, automations } =
    deps as unknown as OutreachDeps<OutreachEnv>;
  type C = Context<OutreachEnv>;
  const missing = (c: C) => c.json(errorBody("not_found", "there is no such thing here"), 404);
  const say = (c: C, title: string, text: string, status: 200 | 404 = 200) =>
    c.body(sentPage({ title, text, siteName: site.name, back: "/" }), status, SIGN_IN_HEADERS);

  // --- For readers --------------------------------------------------------------------------

  if (newsletter) {
    const dead = (c: C) =>
      say(c, "This link no longer works", "It is too old, or was changed.", 404);
    app.use(`${NEWSLETTER_PATH}*`, bodyLimit({ maxSize: 4096 }));
    app.get(`${NEWSLETTER_PATH}yes`, (c) =>
      newsletter.confirm(c.req.query("code") ?? "")
        ? say(c, "Thank you", `You get the newsletter of ${site.name} from now on.`)
        : dead(c),
    );
    // Opening the link only asks: programs that look through mail open every link in it.
    app.get(`${NEWSLETTER_PATH}leave`, (c) => {
      const code = c.req.query("code") ?? "";
      if (!newsletter.known(code)) return dead(c);
      return c.body(
        formPage({
          title: "Leave the newsletter?",
          text: `You will not get the newsletter of ${site.name} any more.`,
          action: `${NEWSLETTER_PATH}leave?code=${encodeURIComponent(code)}`,
          fields: [],
          button: "Leave",
        }),
        200,
        SIGN_IN_HEADERS,
      );
    });
    // Also what a mail program sends for its own "unsubscribe" button.
    app.post(`${NEWSLETTER_PATH}leave`, (c) =>
      newsletter.leave(c.req.query("code") ?? "")
        ? say(c, "You have left", "You will not get the newsletter any more.")
        : dead(c),
    );
  }

  // --- For the people of the site ------------------------------------------------------------

  const text = (value: unknown, most: number) =>
    typeof value === "string" ? value.slice(0, most) : "";

  app.get("/_api/newsletter", need("admin"), (c) =>
    c.json({
      on: newsletter !== undefined,
      canSend: newsletter?.canSend ?? false,
      counts: newsletter?.counts() ?? { asked: 0, active: 0, left: 0 },
      issues: newsletter?.issues() ?? [],
    }),
  );

  app.get("/_api/newsletter/subscribers", need("admin"), (c) =>
    c.json({
      subscribers:
        newsletter?.subscribers({
          search: c.req.query("search"),
          before: c.req.query("before") || undefined,
        }) ?? [],
    }),
  );

  app.get("/_api/newsletter/subscribers.csv", need("admin"), (c) =>
    c.body(
      cells([
        ["Email", "Name", "Status", "Since"],
        ...(newsletter?.subscribers({ limit: 1_000_000 }) ?? []).map((each) => [
          each.email,
          each.name,
          each.status,
          each.since,
        ]),
      ]),
      200,
      {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="subscribers.csv"',
      },
    ),
  );

  app.delete("/_api/newsletter/subscribers/:id", need("admin"), (c) =>
    newsletter?.removeSubscriber(c.req.param("id") ?? "") ? c.json({ removed: true }) : missing(c),
  );

  const act = async (c: C, work: (id: string, letter: Newsletter) => unknown) => {
    const id = c.req.param("id") ?? "";
    if (!newsletter || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return missing(c);
    try {
      return c.json((await work(id, newsletter)) as object);
    } catch (error) {
      if (!(error instanceof NewsletterError)) throw error;
      return c.json(errorBody("rejected", error.message), 409);
    }
  };
  const body = async (c: C) => ((await readJson(c)) ?? {}) as Record<string, unknown>;

  app.put("/_api/newsletter/issues/:id", need("admin"), (c) =>
    act(c, async (id, letter) => {
      const sent = await body(c);
      return {
        issue: letter.save(id, {
          subject: text(sent.subject, 300).replace(/[\r\n]+/g, " "),
          text: text(sent.text, 200_000),
        }),
      };
    }),
  );
  app.post("/_api/newsletter/issues/:id/test", need("admin"), (c) =>
    act(c, async (id, letter) => {
      await letter.test(id, text((await body(c)).to, 254).trim());
      return { sent: true };
    }),
  );
  app.post("/_api/newsletter/issues/:id/send", need("admin"), (c) =>
    act(c, (id, letter) => ({ total: letter.start(id) })),
  );
  app.delete("/_api/newsletter/issues/:id", need("admin"), (c) =>
    newsletter?.removeIssue(c.req.param("id") ?? "") ? c.json({ removed: true }) : missing(c),
  );
  app.post("/_api/newsletter/preview", need("admin"), async (c) => {
    const sent = await body(c);
    return c.json({
      html:
        newsletter?.preview({ subject: text(sent.subject, 300), text: text(sent.text, 200_000) }) ??
        "",
    });
  });

  app.get("/_api/automations", need("admin"), (c) =>
    c.json({ on: automations !== undefined, runs: automations?.runs() ?? [] }),
  );
  /** Run one now, with what somebody makes up for it. */
  app.post("/_api/automations/:id/try", need("admin"), async (c) => {
    const automation: Automation | undefined = siteAutomations(site.doc).find(
      ({ id }) => id === c.req.param("id"),
    );
    if (!automations || !automation) return missing(c);
    const given = (await body(c)).data;
    const data: Record<string, string> = { site: site.name };
    if (typeof given === "object" && given !== null)
      for (const [name, value] of Object.entries(given).slice(0, 50)) data[name] = String(value);
    return c.json({ run: automations.begin(automation, data) }, 201);
  });
}
