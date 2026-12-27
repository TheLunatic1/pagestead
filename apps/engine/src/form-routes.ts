import { randomUUID } from "node:crypto";
import type { Permission } from "@pagestead/commands";
import {
  FORM_EMAIL,
  FORMS_PATH,
  getRecord,
  type SiteForm,
  siteForm,
  siteForms,
  siteUrl,
  TRAP_FIELD,
} from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type FormInbox, type FormMessage, isStatus, messagesCsv } from "./form-inbox.ts";
import { Limits } from "./limits.ts";
import type { SendMail } from "./mail.ts";
import { SIGN_IN_HEADERS, sentPage } from "./sign-in-pages.ts";

/**
 * Taking what visitors send with the site's forms, and the inbox it goes to.
 *
 * Forms are plain HTML: the browser posts, the answer is a page. They come from the site
 * itself or, when that is a static copy on another host, from there, so any origin may
 * post. What arrives is stored and shown as text, never as markup.
 */

const BODY_LIMIT = 100 * 1024;
const MAX_FIELDS = 100;
const MAX_VALUE = 20_000;
/** Messages from one address in a while; a school or an office is one address too. */
const PER_ADDRESS = 10;
/** And from everybody together, so an inbox is not flooded from many addresses at once. */
const PER_SITE = 300;
const MANY_LINKS = 4;

type Values = FormMessage["values"];

/** What was sent, in the form's order; what the form does not know comes last. */
function readValues(form: SiteForm, data: FormData): Values {
  const sent = new Map<string, string[]>();
  for (const [name, value] of data.entries()) {
    if (typeof value !== "string" || name === TRAP_FIELD || name.length > 200) continue;
    if (!sent.has(name) && sent.size >= MAX_FIELDS) continue;
    sent.set(name, [...(sent.get(name) ?? []), value.slice(0, MAX_VALUE)]);
  }
  const known = form.fields.map(({ name }) => name);
  const names = [...known, ...[...sent.keys()].filter((name) => !known.includes(name))];
  return names.flatMap((name) => {
    const value = (sent.get(name) ?? []).join(", ").replaceAll("\r\n", "\n").trim();
    const label = form.fields.find((field) => field.name === name)?.label ?? name;
    return value === "" ? [] : [{ name, label, value }];
  });
}

/** What the browser would have said, for one that did not check. */
function problemIn(form: SiteForm, values: Values): string | undefined {
  for (const field of form.fields) {
    const value = values.find(({ name }) => name === field.name)?.value;
    if (value === undefined) {
      if (field.required) return `“${field.label}” has to be filled in.`;
    } else if (field.type === "email" && !FORM_EMAIL.test(value))
      return `“${field.label}” is not an email address.`;
  }
  return values.length === 0 ? "The form was empty." : undefined;
}

const looksLikeSpam = (values: Values) =>
  values.reduce((sum, { value }) => sum + (value.match(/https?:\/\//gi)?.length ?? 0), 0) >=
  MANY_LINKS;

function pageOf(referer: string | undefined): { origin: string; path: string } | undefined {
  try {
    const url = new URL(referer ?? "");
    return { origin: url.origin, path: url.pathname };
  } catch {
    return undefined;
  }
}

export interface FormRoutesEnv {
  Variables: { site: { readonly doc: Document; readonly name: string } };
}

export interface FormRouteDeps<E extends FormRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  /** The site whose forms are taken. */
  site: { readonly doc: Document; readonly name: string };
  inbox: FormInbox;
  sendMail?: SendMail | undefined;
  /** Called for every message that is not spam, once it is kept. */
  onMessage?(message: FormMessage): void;
  /** The visitor's address, for limits only. It is not stored. */
  address(c: Context<E>): string | null;
  originOf(c: Context<E>): string;
}

export function registerFormRoutes<E extends FormRoutesEnv>(
  host: Hono<E>,
  deps: FormRouteDeps<E>,
): void {
  const app = host as unknown as Hono<FormRoutesEnv>;
  const { need, errorBody, readJson, site, inbox, sendMail, onMessage, address, originOf } =
    deps as unknown as FormRouteDeps<FormRoutesEnv>;
  const limits = new Limits();

  const tell = async (c: Context<FormRoutesEnv>, form: SiteForm, message: FormMessage) => {
    const to = form.settings.notify;
    if (!sendMail || !to) return;
    const email = message.values.find(({ value }) => FORM_EMAIL.test(value))?.value;
    const lines = message.values.map(({ label, value }) => `${label}:\n${value}\n`);
    try {
      await sendMail({
        to,
        subject: `${site.name}: new message from “${form.name}”`,
        text: `${lines.join("\n")}\n--\nSent from ${message.page || "the site"}. All messages: ${originOf(c)}/_studio/\n`,
        ...(email ? { replyTo: email } : {}),
      });
    } catch (error) {
      // The message is in the inbox. Mail that does not go out must not lose it, or tell
      // the visitor about it.
      console.error(
        `mail about a form was not sent: ${error instanceof Error ? error.message : error}`,
      );
    }
  };

  const answer = (
    c: Context<FormRoutesEnv>,
    status: 200 | 400 | 413 | 429 | 503,
    input: { title: string; text: string; back?: string | undefined },
  ) =>
    c.body(sentPage({ ...input, siteName: site.name }), status, {
      ...SIGN_IN_HEADERS,
    });

  const tooLarge = (c: Context) =>
    answer(c as Context<FormRoutesEnv>, 413, {
      title: "That is too much",
      text: "The message is too long to send. Please shorten it.",
    });

  app.post(`${FORMS_PATH}:id`, bodyLimit({ maxSize: BODY_LIMIT, onError: tooLarge }), async (c) => {
    const form = siteForm(site.doc, c.req.param("id") ?? "");
    if (!form) return c.json(errorBody("not_found", "no such form"), 404);
    const from = pageOf(c.req.header("referer"));
    // Sent back only to the site: this server or the address the site says it has.
    const home =
      from && (from.origin === originOf(c) || from.origin === siteUrl(site.doc))
        ? from.origin
        : undefined;
    const back = home && from ? `${home}${from.path}` : (siteUrl(site.doc) ?? "/");
    const problem = (text: string, status: 400 | 429 | 503 = 400) =>
      answer(c, status, {
        title: "Not sent yet",
        text: `${text} Your browser's Back button brings back what you wrote.`,
        back,
      });

    if (!limits.allow(`from ${address(c) ?? "?"}`, PER_ADDRESS) || !limits.allow("site", PER_SITE))
      return problem("There were many messages in a short time. Please try again later.", 429);
    let data: FormData;
    try {
      data = await c.req.raw.formData();
    } catch {
      return problem("The form could not be read.");
    }
    const values = readValues(form, data);
    const trapped = String(data.get(TRAP_FIELD) ?? "") !== "";
    const wrong = problemIn(form, values);
    if (wrong && !trapped) return problem(wrong);
    const message: FormMessage = {
      id: randomUUID(),
      formId: form.id,
      formName: form.name,
      receivedAt: new Date().toISOString(),
      status: trapped || looksLikeSpam(values) ? "spam" : "unread",
      page: from?.path ?? "",
      values,
    };
    // Whatever filled in the trap is told that all went well, so it learns nothing.
    if (!(wrong && trapped) && !inbox.add(message))
      return problem("Messages cannot be taken right now. Please try again later.", 503);
    if (message.status !== "spam") {
      void tell(c, form, message);
      onMessage?.(message);
    }
    const { success, message: said } = form.settings;
    if (success) return c.redirect(`${home ?? siteUrl(site.doc) ?? ""}${encodeURI(success)}`, 303);
    return answer(c, 200, {
      title: "Thank you",
      text: said ?? "Your message has been sent.",
      back,
    });
  });

  // --- The inbox, for people who look after the content -------------------------------

  app.get("/_api/forms", need("content.write"), (c) => {
    const { doc } = c.var.site;
    const counts = new Map(inbox.counts().map((count) => [count.formId, count]));
    const forms = siteForms(doc).map((form) => {
      const { total = 0, unread = 0, spam = 0 } = counts.get(form.id) ?? {};
      counts.delete(form.id);
      const page = getRecord(doc.pages, form.scopeId)?.path;
      return { id: form.id, name: form.name, page, total, unread, spam };
    });
    // Forms that are gone from the site keep their messages.
    for (const { formId, formName, total, unread, spam } of counts.values())
      forms.push({ id: formId, name: formName, page: undefined, total, unread, spam });
    return c.json({ forms, mail: sendMail !== undefined });
  });

  app.get("/_api/forms/messages", need("content.write"), (c) =>
    c.json({
      messages: inbox.list({
        formId: c.req.query("form") || undefined,
        spam: c.req.query("spam") === "1",
        before: c.req.query("before") || undefined,
      }),
    }),
  );

  app.get("/_api/forms/messages.csv", need("content.write"), (c) =>
    c.body(
      messagesCsv(inbox.list({ formId: c.req.query("form") || undefined, limit: 1_000_000 })),
      200,
      {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="messages.csv"',
      },
    ),
  );

  app.patch("/_api/forms/messages/:message", need("content.write"), async (c) => {
    const { status } = ((await readJson(c)) ?? {}) as { status?: unknown };
    if (!isStatus(status))
      return c.json(errorBody("invalid_input", 'status is "unread", "read" or "spam"'), 400);
    return inbox.setStatus(c.req.param("message") ?? "", status)
      ? c.json({ status })
      : c.json(errorBody("not_found", "no such message"), 404);
  });

  app.delete("/_api/forms/messages/:message", need("content.write"), (c) =>
    inbox.remove(c.req.param("message") ?? "")
      ? c.json({ removed: true })
      : c.json(errorBody("not_found", "no such message"), 404),
  );
}
