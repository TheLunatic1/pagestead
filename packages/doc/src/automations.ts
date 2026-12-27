import type { Document, JsonValue } from "@pagestead/schema";
import { z } from "zod";
import { getRecord } from "./apply.ts";
import { FORM_EMAIL } from "./forms.ts";
import { GROUP_NAME } from "./members.ts";

/**
 * Automations: when something happens on the site, do these things. They are settings, so
 * they travel with the site; the server that runs the public site carries them out.
 *
 * Text in a step can hold what the event brought, as `{name}`: a field of the form by its
 * name or its label, `{email}`, `{title}`, `{site}`.
 */

export const AUTOMATIONS_SETTING = "automations";
export const MAX_AUTOMATIONS = 50;
const MAX_WAIT = 60 * 24 * 60;

const Text = z.string().max(10_000);
const Line = z.string().max(300);
const Name = z.string().min(1).max(100);

export const AutomationTrigger = z.discriminatedUnion("type", [
  /** Somebody sent a form; `form` is its id, none: any form. */
  z.object({ type: z.literal("form"), form: z.string().optional() }),
  z.object({ type: z.literal("member"), change: z.enum(["joined", "approved"]) }),
  z.object({
    type: z.literal("content"),
    collection: z.string().optional(),
    change: z.enum(["published", "updated", "unpublished", "removed"]),
  }),
  z.object({ type: z.literal("order") }),
  /** Minute, hour, day, month and weekday as in cron, in UTC. */
  z.object({ type: z.literal("schedule"), at: z.string().max(100) }),
]);
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

export const AutomationStep = z.discriminatedUnion("do", [
  z.object({ do: z.literal("email"), to: Line, subject: Line, text: Text }),
  /** Ask the address to confirm that it wants the newsletter. */
  z.object({ do: z.literal("newsletter") }),
  z.object({ do: z.literal("group"), group: z.string().regex(GROUP_NAME) }),
  z.object({
    do: z.literal("entry"),
    collection: z.string(),
    values: z.record(z.string(), Text),
    publish: z.boolean().optional(),
  }),
  /** Send what is known to another program, as JSON. */
  z.object({ do: z.literal("call"), url: z.string().max(2000) }),
  z.object({ do: z.literal("wait"), minutes: z.number().int().min(1).max(MAX_WAIT) }),
]);
export type AutomationStep = z.infer<typeof AutomationStep>;

export const Automation = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  name: Name,
  on: z.boolean(),
  when: AutomationTrigger,
  /** Only when this is true of what the event brought. */
  only: z.object({ field: Name, is: z.enum(["is", "not", "has"]), value: Line }).optional(),
  steps: z.array(AutomationStep).min(1).max(20),
});
export type Automation = z.infer<typeof Automation>;

/** Automations of a site that can be used; what a hand made into something else is dropped. */
export function siteAutomations(doc: Pick<Document, "site">): Automation[] {
  const raw = getRecord(doc.site.site?.settings ?? {}, AUTOMATIONS_SETTING);
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((item: JsonValue) => {
    const read = Automation.safeParse(item);
    if (!read.success || seen.has(read.data.id)) return [];
    seen.add(read.data.id);
    return [read.data];
  });
}

/** What an event brought, by the names a text can use. */
export type AutomationData = Record<string, string>;

const key = (name: string) => name.trim().toLowerCase();

export function readData(data: AutomationData, name: string): string {
  const wanted = key(name);
  for (const [each, value] of Object.entries(data)) if (key(each) === wanted) return value;
  return "";
}

/** Fill `{name}` in. What is not known becomes nothing. */
export const fillText = (text: string, data: AutomationData): string =>
  text.replace(/\{([^{}\n]{1,100})\}/g, (_all, name: string) => readData(data, name));

export function holdsFor(automation: Automation, data: AutomationData): boolean {
  const { only } = automation;
  if (!only) return true;
  const found = readData(data, only.field).toLowerCase();
  const value = only.value.trim().toLowerCase();
  if (only.is === "has") return found.includes(value);
  return (found.trim() === value) === (only.is === "is");
}

/** Why an automation cannot work, in words for whoever makes it. */
export function automationProblem(doc: Document, automation: Automation): string | undefined {
  for (const step of automation.steps) {
    if (step.do === "email") {
      const to = step.to.trim();
      if (!/^\{[^{}]+\}$/.test(to) && !to.split(/[\s,;]+/).every((each) => FORM_EMAIL.test(each)))
        return `"${step.to}" is not an email address`;
      if (!step.subject.trim()) return "an email needs a subject";
    }
    if (step.do === "entry" && !getRecord(doc.collections, step.collection))
      return "the collection for the new entry does not exist";
    if (step.do === "call" && !/^https?:\/\/[^\s/]+/.test(step.url))
      return `"${step.url}" is not a web address`;
  }
  return undefined;
}
