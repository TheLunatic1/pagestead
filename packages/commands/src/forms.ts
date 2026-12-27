import {
  FORM_EMAIL,
  FORMS_SETTING,
  type FormSettings,
  formSettings,
  getRecord,
  siteForm,
} from "@pagestead/doc";
import { Id, type JsonValue, SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

export const formUpdate = defineCommand({
  name: "form.update",
  description:
    "Set up a form of the site, by the id of its <form> element: the name it has in the inbox, who is emailed about each message, and what a visitor sees after sending (`success`, a path of the site, or `message`, a sentence). With `newsletter`, the email address in it is asked whether it wants the newsletter. Null forgets one. A <form> without an action works without any of this.",
  input: z.object({
    id: Id,
    name: z.string().max(200).nullable().optional(),
    notify: z.array(z.string()).max(20).nullable().optional(),
    success: z.string().max(300).nullable().optional(),
    message: z.string().max(1000).nullable().optional(),
    newsletter: z.boolean().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (!siteForm(ctx.doc, input.id))
      reject(`${input.id} is not a form of the site (a <form> without an action or a password)`);
    const before = formSettings(ctx.doc, input.id);
    const next: FormSettings = { ...before };
    for (const key of ["name", "success", "message"] as const) {
      const value = input[key];
      if (value === undefined) continue;
      if (value?.trim()) next[key] = value.trim();
      else delete next[key];
    }
    if (input.newsletter === true) next.newsletter = true;
    else if (input.newsletter === false) delete next.newsletter;
    if (next.success !== undefined && !/^\/(?![/\\])\S*$/.test(next.success))
      reject("the page shown after sending is a path of the site, starting with /");
    if (input.notify !== undefined) {
      const notify = [...new Set((input.notify ?? []).map((address) => address.trim()))].filter(
        Boolean,
      );
      const bad = notify.find((address) => !FORM_EMAIL.test(address));
      if (bad !== undefined) reject(`"${bad}" is not an email address`);
      if (notify.length > 0) next.notify = notify;
      else delete next.notify;
    }
    if (
      JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(before).sort())
    )
      reject("nothing to change");
    const raw = getRecord(ctx.doc.site.site?.settings ?? {}, FORMS_SETTING);
    const all: Record<string, JsonValue> =
      typeof raw === "object" && raw !== null && !Array.isArray(raw) ? { ...raw } : {};
    // Forms that are gone take their settings with them, the next time any is set up.
    for (const id of Object.keys(all)) if (!siteForm(ctx.doc, id)) delete all[id];
    if (Object.keys(next).length > 0) all[input.id] = next as Record<string, JsonValue>;
    else delete all[input.id];
    const path = `settings.${FORMS_SETTING}`;
    const set: Record<string, JsonValue> = {};
    if (Object.keys(all).length > 0) set[path] = all;
    const unset = Object.keys(all).length > 0 ? [] : [path];
    return { changes: [{ op: "patch", table: "site", id: SITE_ID, set, unset }] };
  },
});

export const formCommands = [formUpdate];
