import { readTranslation, translationKey } from "@pagestead/doc";
import type { JsonValue } from "@pagestead/schema";
import { LANGUAGE_DIR, LANGUAGE_SUFFIX } from "./paths.ts";
import { compareStrings, isMap, SourceError, setKey } from "./util.ts";

/**
 * Translations have files of their own, `languages/<code>.json`: an object from each text to
 * its translation, which is what translators and their programs know. In the document they
 * are settings, one for each text, so that two people never overwrite each other.
 */

export function writeLanguages(settings: Record<string, JsonValue>): {
  files: Record<string, string>;
  /** The settings that are not translations. */
  rest: Record<string, JsonValue>;
} {
  const rest: Record<string, JsonValue> = {};
  const languages = new Map<string, [string, string][]>();
  for (const [key, value] of Object.entries(settings)) {
    const read = readTranslation(key, value);
    if (!read) {
      setKey(rest, key, value);
      continue;
    }
    const texts = languages.get(read.language) ?? [];
    texts.push([read.text, read.translation]);
    languages.set(read.language, texts);
  }
  const files: Record<string, string> = {};
  for (const [language, texts] of languages) {
    const lines = texts
      .sort(([a], [b]) => compareStrings(a, b))
      .map((pair) => `  ${pair.map((text) => JSON.stringify(text)).join(": ")}`);
    files[`${LANGUAGE_DIR}${language}${LANGUAGE_SUFFIX}`] = `{\n${lines.join(",\n")}\n}\n`;
  }
  return { files, rest };
}

export function readLanguage(
  path: string,
  language: string,
  text: string,
): Record<string, JsonValue> {
  let value: JsonValue;
  try {
    value = JSON.parse(text) as JsonValue;
  } catch {
    throw new SourceError(path, 1, "not valid JSON");
  }
  if (!isMap(value)) throw new SourceError(path, 1, "expected an object of texts");
  const settings: Record<string, JsonValue> = {};
  // An empty one is what a program writes for "not yet".
  for (const [source, translation] of Object.entries(value))
    if (typeof translation === "string" && translation !== "")
      settings[translationKey(language, source)] = [source, translation];
  return settings;
}
