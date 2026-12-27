import {
  LANGUAGE_CODE,
  LANGUAGES_SETTING,
  languageName,
  localPath,
  readTranslation,
  siteLanguages,
  sourceText,
  translationKey,
} from "@pagestead/doc";
import { type JsonValue, SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

const Code = z.string().regex(LANGUAGE_CODE, 'a language is a code like "fr" or "pt-BR"');
const MAX_LANGUAGES = 40;

export const languagesSet = defineCommand({
  name: "languages.set",
  description:
    'Say which languages the site is in: the one it is written in (`main`) and the others, as codes like "fr". Each other language gets the whole site below its code ("/fr/about"), with every text that has a translation (translation.set) and the original where there is none. Taking a language away also forgets its translations.',
  input: z.object({ main: Code.optional(), others: z.array(Code).max(MAX_LANGUAGES) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const before = siteLanguages(ctx.doc);
    const main = input.main ?? before.main.code;
    const others = [...new Set(input.others)].filter((code) => code !== main);
    for (const code of others) {
      const taken = Object.values(ctx.doc.pages).find(
        ({ path }) => path === localPath(code, "/") || path.startsWith(`${localPath(code, "/")}/`),
      );
      if (taken) reject(`the page ${taken.path} has the address that "${code}" needs`);
    }
    const named = (code: string) => ({
      code,
      name:
        [before.main, ...before.others].find((known) => known.code === code)?.name ??
        languageName(code),
    });
    const value = { main: named(main), others: others.map(named) };
    if (JSON.stringify(value) === JSON.stringify(before)) reject("nothing to change");
    const settings = ctx.doc.site.site?.settings ?? {};
    const unset = Object.entries(settings).flatMap(([key, item]) => {
      const read = readTranslation(key, item);
      return read && !others.includes(read.language) ? [`settings.${key}`] : [];
    });
    return {
      changes: [
        {
          op: "patch",
          table: "site",
          id: SITE_ID,
          set: { [`settings.${LANGUAGES_SETTING}`]: value as unknown as JsonValue },
          unset,
        },
      ],
    };
  },
});

export const translationSet = defineCommand({
  name: "translation.set",
  description:
    "Translate texts of the site into one of its languages. `texts` is a list of {text, translation}: the text exactly as it is on the site (see list_texts), and its translation, or null to forget it. Keep what stands in braces, like {entry.title}, and Markdown marks as they are.",
  input: z.object({
    language: Code,
    texts: z
      .array(
        z.object({
          text: z.string().min(1).max(200_000),
          translation: z.string().max(200_000).nullable(),
        }),
      )
      .min(1)
      .max(500),
  }),
  permission: "content.write",
  destructive: false,
  run(ctx, { language, texts }) {
    if (!siteLanguages(ctx.doc).others.some(({ code }) => code === language))
      reject(`the site has no language "${language}" (languages.set adds one)`);
    const settings = ctx.doc.site.site?.settings ?? {};
    const set: Record<string, JsonValue> = {};
    const unset = new Set<string>();
    for (const { text: raw, translation } of texts) {
      const text = sourceText(raw);
      const key = translationKey(language, text);
      const path = `settings.${key}`;
      const known = readTranslation(key, settings[key]);
      if (translation === null || translation.trim() === "") {
        if (known) unset.add(path);
      } else if (known?.translation !== translation.trim()) set[path] = [text, translation.trim()];
    }
    for (const path of Object.keys(set)) unset.delete(path);
    if (Object.keys(set).length + unset.size === 0) reject("nothing to change");
    return {
      changes: [{ op: "patch", table: "site", id: SITE_ID, set, unset: [...unset] }],
      result: { changed: Object.keys(set).length + unset.size },
    };
  },
});

export const languageCommands = [languagesSet, translationSet];
