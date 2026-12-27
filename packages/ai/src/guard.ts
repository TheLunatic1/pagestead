import { type BatchStep, CommandError, CommandRegistry } from "@pagestead/commands";
import { ACCESS_META, getPath, getRecord, readTranslation, SHOW_ATTRIBUTE } from "@pagestead/doc";
import type { McpHost } from "@pagestead/mcp";
import type { Change, Document, JsonValue } from "@pagestead/schema";

/**
 * What the assistant may not do, whoever asks. It reads pages, entries and imported HTML that
 * other people wrote, and one of them could talk it into something. The caller's permissions
 * are the first limit; this is the second: no scripts, nothing that opens the site's content
 * or sends it somewhere, nothing about how the site is served.
 */
const NOT_OFFERED = new Set(["form.update", "site.setUrl"]);

/** The settings that are design. Everything else in the settings is for a person. */
const DESIGN_SETTINGS = new Set([
  "fonts",
  "darkMode",
  "pageTransition",
  "classOrder",
  "tokenOrder",
  "tokenGroups",
  "themePreset",
  "favicon",
  "media",
  "redirects",
  "languages",
]);

const SCRIPT_TAGS = new Set(["script", "object", "embed", "base"]);
const SCRIPT_URL = /^[\s\p{Cc}]*(?:javascript|vbscript|data:text\/html)/iu;
const SCRIPT_MARKUP = /<\s*(?:script|iframe|object|embed|base)\b|\son\w+\s*=|javascript:/i;

const refuse = (what: string): never => {
  throw new CommandError(
    "rejected",
    `The assistant cannot ${what}. Tell the person that they can do it themselves in the Studio.`,
  );
};

function checkProp(tag: string, name: string, value: unknown): void {
  const key = name.toLowerCase();
  if (/^on[a-z]/.test(key)) refuse("add event handlers");
  if (key === "srcdoc") refuse("write a page inside a frame");
  if (typeof value === "string" && SCRIPT_URL.test(value)) refuse(`put a script in ${tag} ${key}`);
}

function checkNode(tag: string | undefined, props: Record<string, unknown>): void {
  const name = (tag ?? "").toLowerCase();
  if (SCRIPT_TAGS.has(name)) refuse(`add a <${name}>`);
  for (const [key, value] of Object.entries(props)) checkProp(name, key, value);
}

const settingsOf = (doc: Document) => doc.site.site?.settings ?? {};

/** Who a page or an element is for may be narrowed, never widened: that shows it to others. */
function checkAudience(was: JsonValue | undefined, now: JsonValue | undefined): void {
  if (was !== undefined && was !== now) refuse("change who can see what is only for members");
}

const list = (value: JsonValue | undefined) => (Array.isArray(value) ? value : []);

function checkSetting(before: Document, path: string, value: JsonValue | undefined): void {
  if (path === "name" || path.startsWith("customCss")) return;
  const key = path.startsWith("settings.") ? path.slice("settings.".length) : undefined;
  if (key !== undefined && DESIGN_SETTINGS.has(key)) return;
  // The translation of a text: words, like the text itself.
  if (key !== undefined && readTranslation(key, value ?? getRecord(settingsOf(before), key)))
    return;
  if (key === "openCollections") {
    // Removing a collection closes it, which is fine; opening one to everybody is not.
    const open = list(getPath((before.site.site ?? {}) as Record<string, JsonValue>, path));
    if (list(value).every((id) => open.includes(id))) return;
  }
  refuse(`change the site setting "${key ?? path}"`);
}

/** Throws when a change is one the assistant may not make. */
export function checkChanges(before: Document, after: Document, changes: readonly Change[]): void {
  for (const change of changes) {
    if (change.op === "del") continue;
    if (change.table === "site") {
      if (change.op === "put") refuse("replace the site's settings");
      else {
        for (const [path, value] of Object.entries(change.set)) checkSetting(before, path, value);
        for (const path of change.unset) checkSetting(before, path, undefined);
      }
    } else if (change.table === "nodes") {
      const node = getRecord(after.nodes, change.id);
      const old = getRecord(before.nodes, change.id);
      // Taking the element away shows nothing to anybody.
      if (node && old) checkAudience(old.props[SHOW_ATTRIBUTE], node.props[SHOW_ATTRIBUTE]);
      if (node?.kind !== "element") continue;
      if (change.op === "put") checkNode(node.tag, node.props);
      else {
        if (change.set.tag !== undefined) checkNode(node.tag, node.props);
        for (const [path, value] of Object.entries(change.set)) {
          if (path === "props") checkNode(node.tag, (value ?? {}) as Record<string, unknown>);
          else if (path.startsWith("props.")) checkProp(node.tag ?? "", path.slice(6), value);
        }
      }
    } else if (change.table === "pages") {
      const page = getRecord(after.pages, change.id);
      checkAudience(getRecord(before.pages, change.id)?.meta[ACCESS_META], page?.meta[ACCESS_META]);
      const head = page?.meta["cms:head"];
      if (typeof head !== "string" || !SCRIPT_MARKUP.test(head)) continue;
      // A copy of a page brings along what a person put there.
      if (Object.values(before.pages).some((page) => page.meta["cms:head"] === head)) continue;
      refuse("put scripts in the head of a page");
    }
  }
}

/** The same host with the assistant's limits: commands are rehearsed and looked at first. */
export function guardHost<H extends McpHost>(host: H): H {
  const registry = new CommandRegistry().register(
    ...host.registry.list().filter((def) => !NOT_OFFERED.has(def.name)),
  );
  const check = (steps: readonly BatchStep[], ids: readonly string[] = []) => {
    const before = host.getDoc();
    let next = 0;
    const { doc, transaction } = registry.executeBatch(steps, {
      doc: before,
      actor: { kind: "agent", id: "rehearsal" },
      permissions: host.permissions ?? "*",
      ...(ids.length > 0 ? { newId: () => ids[next++] ?? crypto.randomUUID().slice(0, 8) } : {}),
    });
    checkChanges(before, doc, transaction.changes);
  };
  return {
    ...host,
    registry,
    execute(name, input) {
      try {
        check([{ name, input }]);
      } catch (error) {
        // One command is not a batch: say what failed without "step 0".
        const cause = error instanceof CommandError ? error.cause : undefined;
        throw cause instanceof CommandError ? cause : error;
      }
      return host.execute(name, input);
    },
    executeBatch(steps, ids) {
      check(steps, ids);
      return host.executeBatch(steps, ids);
    },
  };
}
