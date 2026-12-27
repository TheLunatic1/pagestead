import {
  AUTOMATIONS_SETTING,
  Automation,
  automationProblem,
  MAX_AUTOMATIONS,
  siteAutomations,
} from "@pagestead/doc";
import type { Change, JsonValue } from "@pagestead/schema";
import { SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

function change(automations: readonly Automation[]): Change {
  const path = `settings.${AUTOMATIONS_SETTING}`;
  return automations.length > 0
    ? {
        op: "patch",
        table: "site",
        id: SITE_ID,
        set: { [path]: automations as unknown as JsonValue },
        unset: [],
      }
    : { op: "patch", table: "site", id: SITE_ID, set: {}, unset: [path] };
}

export const automationSet = defineCommand({
  name: "automation.set",
  description:
    "Add an automation, or replace the one with the same id: when something happens (a form is sent, a member joins, content is published, an order is paid, a time comes), do the steps in order. Steps send an email, ask for the newsletter, put a member in a group, make an entry, call an address, or wait. Text can hold what the event brought, like {email}.",
  input: z.object({ automation: Automation }),
  permission: "admin",
  destructive: false,
  run(ctx, { automation }) {
    const problem = automationProblem(ctx.doc, automation);
    if (problem) reject(problem);
    const before = siteAutomations(ctx.doc);
    const at = before.findIndex(({ id }) => id === automation.id);
    if (at < 0 && before.length >= MAX_AUTOMATIONS)
      reject(`there can be at most ${MAX_AUTOMATIONS} automations`);
    if (at >= 0 && JSON.stringify(before[at]) === JSON.stringify(automation))
      reject("nothing to change");
    return { changes: [change(at < 0 ? [...before, automation] : before.with(at, automation))] };
  },
});

export const automationRemove = defineCommand({
  name: "automation.remove",
  description: "Remove an automation.",
  input: z.object({ id: z.string() }),
  permission: "admin",
  destructive: true,
  run(ctx, { id }) {
    const before = siteAutomations(ctx.doc);
    const next = before.filter((each) => each.id !== id);
    if (next.length === before.length) reject("there is no such automation");
    return { changes: [change(next)] };
  },
});

export const automationCommands = [automationSet, automationRemove];
