import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { ArchiveError, type FileSet, isSitePart, readFolder } from "./archive.ts";
import { changeHeld } from "./components/index.ts";
import { toFsPath, writeAtomic } from "./files.ts";

/** A site as something to start other sites from: its files, without what is only its owner's. */

export const TEMPLATE_MARKS = ["cms.config.json"];

/** Settings that say where one site is and whom it writes to. */
const OWN_SETTINGS = [
  "agentCredit",
  "automations",
  "brief",
  "formsUrl",
  "redirects",
  "siteUrl",
  "staticBranch",
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function withoutEmails(value: unknown): unknown {
  if (Array.isArray(value))
    return value
      .filter((each) => !(typeof each === "string" && EMAIL.test(each.trim())))
      .map(withoutEmails);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([, each]) =>
          !(
            typeof each === "string" && each.split(/[,;]\s*/).every((one) => EMAIL.test(one.trim()))
          ),
      )
      .map(([key, each]) => [key, withoutEmails(each)]),
  );
}

const read = (bytes: Uint8Array, name: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (typeof value === "object" && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new ArchiveError(`${name} cannot be read.`);
};
const write = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);

/**
 * Only the files a site is made of, and a config without the owner's own settings. Done when a
 * template is given away and again when one is taken: whoever made it could have left an address
 * in there that every form of the new site would write to.
 */
function asTemplate(files: FileSet, name?: string): FileSet {
  const config = files.get("cms.config.json");
  if (!config) throw new ArchiveError("This is not a site: it has no cms.config.json.");
  const out: FileSet = new Map([...files].filter(([path]) => isSitePart(path)));
  const { settings, ...rest } = read(config, "cms.config.json");
  const kept = Object.fromEntries(
    Object.entries((settings ?? {}) as Record<string, unknown>).filter(
      ([key]) => !OWN_SETTINGS.includes(key),
    ),
  );
  out.set(
    "cms.config.json",
    write({ ...rest, ...(name ? { name } : {}), settings: withoutEmails(kept) }),
  );
  const packages = files.get("package.json");
  const { dependencies } = packages ? read(packages, "package.json") : {};
  const plain = Object.entries((dependencies ?? {}) as Record<string, unknown>).filter(
    // Versions of the registry only: an address could be anything.
    ([, version]) => typeof version === "string" && /^[\w.^~<>=|* -]+$/.test(version),
  );
  if (plain.length > 0)
    out.set("package.json", write({ private: true, dependencies: Object.fromEntries(plain) }));
  return out;
}

export const templateOf = async (dir: string): Promise<FileSet> =>
  asTemplate(await readFolder(dir, (path) => isSitePart(path) || path === "package.json"));

/** Write a template into the folder of a new site. Its code waits until somebody allows it. */
export async function writeTemplate(dir: string, files: FileSet, name: string): Promise<void> {
  const template = asTemplate(files, name);
  const by = { by: "The template", at: new Date().toISOString() };
  await changeHeld(
    dir,
    Object.fromEntries(
      [...template.keys()].filter((path) => path.startsWith("code/")).map((path) => [path, by]),
    ),
  );
  for (const [path, bytes] of template) {
    const file = toFsPath(dir, path);
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, bytes);
  }
}
