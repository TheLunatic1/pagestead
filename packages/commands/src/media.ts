import { MEDIA_NAME, MEDIA_SETTING, type MediaInfo, siteMedia } from "@pagestead/doc";
import { type JsonValue, SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

const Percent = z.number().min(0).max(100);

export const mediaDescribe = defineCommand({
  name: "media.describe",
  description:
    "Say what an uploaded image shows (`alt`, offered wherever the image is used) and which point of it stays in view when it is cropped (`focus`, [x, y] in percent from the left and the top). `name` is its file name in /uploads. Null forgets one.",
  input: z.object({
    name: z.string().regex(MEDIA_NAME, "not the name of an uploaded image"),
    alt: z.string().max(1000).nullable().optional(),
    focus: z.tuple([Percent, Percent]).nullable().optional(),
  }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const all = siteMedia(ctx.doc);
    const before = all.get(input.name) ?? {};
    const info: MediaInfo = { ...before };
    if (input.alt !== undefined) {
      if (input.alt?.trim()) info.alt = input.alt.trim();
      else delete info.alt;
    }
    if (input.focus !== undefined) {
      if (input.focus) info.focus = [Math.round(input.focus[0]), Math.round(input.focus[1])];
      else delete info.focus;
    }
    if (info.alt === before.alt && String(info.focus) === String(before.focus))
      reject("nothing to change");
    if (info.alt === undefined && !info.focus) all.delete(input.name);
    else all.set(input.name, info);
    const path = `settings.${MEDIA_SETTING}`;
    const set: Record<string, JsonValue> = {};
    if (all.size > 0)
      set[path] = Object.fromEntries(
        [...all].sort(([a], [b]) => (a < b ? -1 : 1)),
      ) as unknown as JsonValue;
    const unset = all.size > 0 ? [] : [path];
    return { changes: [{ op: "patch", table: "site", id: SITE_ID, set, unset }] };
  },
});

export const mediaCommands = [mediaDescribe];
