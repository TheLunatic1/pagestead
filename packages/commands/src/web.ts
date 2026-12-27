import {
  cleanSiteUrl,
  getRecord,
  movedRedirects,
  REDIRECTS_SETTING,
  type Redirect,
  redirectFor,
  redirectProblem,
  SITE_URL_SETTING,
  siteRedirects,
} from "@pagestead/doc";
import type { Change, Document, JsonValue } from "@pagestead/schema";
import { SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

const HOPS = 20;

export function redirectsChange(redirects: readonly Redirect[]): Change {
  const path = `settings.${REDIRECTS_SETTING}`;
  const value = redirects.map((redirect) => ({ ...redirect })) as JsonValue[];
  return value.length > 0
    ? { op: "patch", table: "site", id: SITE_ID, set: { [path]: value }, unset: [] }
    : { op: "patch", table: "site", id: SITE_ID, set: {}, unset: [path] };
}

/** What keeps old links working after something moved from one address to another. */
export function movedChange(doc: Document, from: string, to: string): Change {
  return redirectsChange(movedRedirects(siteRedirects(doc), from, to));
}

/** An address as it is kept: decoded, and without the slash a path may be typed with. */
function tidyPath(text: string): string {
  let path = text.trim();
  try {
    path = decodeURI(path);
  } catch {
    // A "%" that stands for itself.
  }
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
}

const goesRound = (redirects: readonly Redirect[], from: string): boolean => {
  let path = from.endsWith("/*") ? `${from.slice(0, -1)}x` : from;
  for (let hop = 0; hop < HOPS; hop++) {
    const next = redirectFor(redirects, path);
    if (!next?.to.startsWith("/")) return false;
    path = next.to.split(/[?#]/)[0]!;
  }
  return true;
};

export const redirectSet = defineCommand({
  name: "redirect.set",
  description:
    'Send visitors of an old address to a new one, or change where one leads. `from` is a path of the site ("/old", or "/blog/*" for everything below); `to` is a path or a full web address ("/news/*" keeps the rest of the path). It works only where the site has no page or file. Permanent unless `temporary`. `replace` is the old address of the redirect being changed, when that changes too.',
  input: z.object({
    from: z.string(),
    to: z.string(),
    temporary: z.boolean().default(false),
    replace: z.string().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const from = tidyPath(input.from);
    const to = input.to.trim().startsWith("/") ? tidyPath(input.to) : input.to.trim();
    const redirect: Redirect = { from, to, ...(input.temporary ? { temporary: true } : {}) };
    const problem = redirectProblem(redirect);
    if (problem) reject(problem);
    const before = siteRedirects(ctx.doc);
    const replaced = input.replace ?? from;
    if (from !== replaced && before.some((other) => other.from === from))
      reject(`${from} is redirected already`);
    const at = before.findIndex((other) => other.from === replaced);
    if (input.replace !== undefined && at < 0) reject(`there is no redirect from ${input.replace}`);
    const next = at < 0 ? [...before, redirect] : before.with(at, redirect);
    if (goesRound(next, from)) reject(`${from} would lead back to itself`);
    if (JSON.stringify(next) === JSON.stringify(before)) reject("nothing to change");
    return { changes: [redirectsChange(next)] };
  },
});

export const redirectRemove = defineCommand({
  name: "redirect.remove",
  description: "Stop redirecting an old address.",
  input: z.object({ from: z.string() }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const before = siteRedirects(ctx.doc);
    const next = before.filter((redirect) => redirect.from !== input.from);
    if (next.length === before.length) reject(`there is no redirect from ${input.from}`);
    return { changes: [redirectsChange(next)] };
  },
});

export const siteSetUrl = defineCommand({
  name: "site.setUrl",
  description:
    'Say what the public address of the site is ("https://example.com"), or null to forget it. Search engines, feeds and social networks are given full addresses made from it.',
  input: z.object({ url: z.string().nullable() }),
  permission: "admin",
  destructive: false,
  run(ctx, input) {
    const path = `settings.${SITE_URL_SETTING}`;
    const url = input.url === null ? null : cleanSiteUrl(input.url);
    if (url === undefined) reject('an address is like "https://example.com", without a path');
    const known = getRecord(ctx.doc.site.site?.settings ?? {}, SITE_URL_SETTING);
    if (known === (url ?? undefined)) reject("nothing to change");
    const set: Record<string, JsonValue> = {};
    if (url !== null) set[path] = url;
    const unset = url === null ? [path] : [];
    return { changes: [{ op: "patch", table: "site", id: SITE_ID, set, unset }] };
  },
});

export const webCommands = [redirectSet, redirectRemove, siteSetUrl];
