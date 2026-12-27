import type { Transaction } from "@pagestead/schema";

export interface DraftDoc {
  pages: Record<string, { path: string; title: string }>;
  nodes: Record<string, { pageId: string; tag?: string }>;
}

export interface DraftMessage {
  subject: string;
  body: string;
  coAuthors: { name: string; email: string }[];
}

const MAX_SUBJECT = 72;
const EMPTY_SUBJECT = "Update site";

/** Fixed order of the phrases within one page. */
const KINDS = ["createPage", "add", "remove", "move", "text", "props", "style", "other"] as const;
type Kind = (typeof KINDS)[number];

const COMMAND_KINDS: Record<string, Kind> = {
  "page.create": "createPage",
  "node.insert": "add",
  "node.remove": "remove",
  "node.move": "move",
  "node.setText": "text",
  "node.setProps": "props",
  "style.set": "style",
  "style.unset": "style",
};

const VERBS: Partial<Record<Kind, string>> = {
  add: "add",
  remove: "remove",
  move: "move",
  props: "update",
  style: "restyle",
};

interface Group {
  title: string;
  path?: string;
  isPage: boolean;
  /** What a counted thing is called here. */
  noun: [one: string, many: string];
  /** Distinct things touched, per kind, so ten tweaks of one element count once. */
  targets: Map<Kind, Set<string>>;
}

const SITE = "\0site";
const STYLES = "\0styles";

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function plural(count: number, [one, many]: readonly [string, string]): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Draft a commit message from the change log, for the "Save version" button.
 * Deterministic: the same log always gives the same message.
 */
export function draftCommitMessage(transactions: Transaction[], doc?: DraftDoc): DraftMessage {
  // Pages and nodes as known from the document, extended by what the log itself creates
  // (a node inserted and later removed is in the log but no longer in the document).
  const pages = new Map<string, { path?: string; title?: string }>(
    Object.entries(doc?.pages ?? {}),
  );
  const nodes = new Map<string, { pageId?: string; tag?: string }>(
    Object.entries(doc?.nodes ?? {}),
  );
  for (const tx of transactions) {
    for (const change of tx.changes) {
      if (change.op !== "put") continue;
      if (change.table === "pages" && !pages.has(change.id))
        pages.set(change.id, { path: str(change.value.path), title: str(change.value.title) });
      if (change.table === "nodes" && !nodes.has(change.id))
        nodes.set(change.id, { pageId: str(change.value.pageId), tag: str(change.value.tag) });
    }
  }

  const groups = new Map<string, Group>();
  function groupFor(key: string): Group {
    const page = key === STYLES ? undefined : pages.get(key);
    const title = oneLine(page?.title ?? "") || page?.path;
    // Pages the log cannot name share the "Site" line.
    const resolved = key === STYLES ? STYLES : title === undefined ? SITE : key;
    let group = groups.get(resolved);
    if (!group) {
      group =
        resolved === STYLES
          ? { title: "Styles", isPage: false, noun: ["class", "classes"], targets: new Map() }
          : {
              title: title ?? "Site",
              path: page?.path,
              isPage: title !== undefined,
              noun: ["element", "elements"],
              targets: new Map(),
            };
      groups.set(resolved, group);
    }
    return group;
  }
  function count(groupKey: string, kind: Kind, target: string) {
    const { targets } = groupFor(groupKey);
    const set = targets.get(kind) ?? new Set<string>();
    targets.set(kind, set);
    set.add(target);
  }
  const pageOfNode = (id: string) => nodes.get(id)?.pageId ?? SITE;

  for (const tx of transactions) {
    if (tx.changes.length === 0) continue;
    const kind: Kind = COMMAND_KINDS[tx.command ?? ""] ?? "other";
    const nodeChanges = tx.changes.filter((c) => c.table === "nodes");

    if (kind === "createPage") {
      const page = tx.changes.find((c) => c.table === "pages");
      count(page?.id ?? SITE, kind, page?.id ?? tx.id);
    } else if (kind === "add") {
      // Count what was dropped on the page, not every descendant that came with it.
      const put = new Set(nodeChanges.filter((c) => c.op === "put").map((c) => c.id));
      const roots = nodeChanges.filter(
        (c) => c.op === "put" && !put.has(str(c.value.parentId) ?? ""),
      );
      for (const root of roots) count(pageOfNode(root.id), kind, root.id);
      if (roots.length === 0) count(SITE, kind, tx.id);
    } else if (kind === "remove") {
      // The removed subtree is gone from the document, so one removal counts once.
      const known = nodeChanges.find((c) => nodes.get(c.id)?.pageId !== undefined);
      count(known ? pageOfNode(known.id) : SITE, kind, tx.id);
    } else if (kind === "move" || kind === "text" || kind === "props") {
      for (const change of nodeChanges) count(pageOfNode(change.id), kind, change.id);
      if (nodeChanges.length === 0) count(SITE, kind, tx.id);
    } else if (kind === "style") {
      const sources = new Set<string>();
      for (const change of tx.changes) {
        if (change.table !== "styles") continue;
        // A style id starts with its source id (see styleDeclId).
        const fromValue = change.op === "put" ? str(change.value.sourceId) : undefined;
        sources.add(fromValue ?? change.id.split("|")[0] ?? change.id);
      }
      for (const source of sources)
        count(nodes.has(source) ? pageOfNode(source) : STYLES, kind, source);
      if (sources.size === 0) count(SITE, kind, tx.id);
    } else {
      const node = nodeChanges.find((c) => nodes.get(c.id)?.pageId !== undefined);
      const page = tx.changes.find((c) => c.table === "pages" && pages.has(c.id));
      count(node ? pageOfNode(node.id) : (page?.id ?? SITE), kind, tx.id);
    }
  }

  /** The phrases of one group; `terse` drops the noun after it has been said once. */
  function phrases(group: Group, terse: boolean): string[] {
    const out: string[] = [];
    let nounSaid = false;
    for (const kind of KINDS) {
      const targets = group.targets.get(kind);
      if (!targets) continue;
      const n = targets.size;
      const verb = VERBS[kind];
      if (kind === "createPage") out.push(n === 1 ? "create page" : `create ${n} pages`);
      else if (kind === "text") out.push(n === 1 ? "edit text" : `edit ${n} texts`);
      else if (kind === "other") out.push(plural(n, ["other change", "other changes"]));
      else if (verb) {
        const [only] = targets;
        const tag = n === 1 && only ? nodes.get(only)?.tag : undefined;
        if (tag && /^[A-Za-z][\w-]*$/.test(tag)) out.push(`${verb} <${tag}>`);
        else if (terse && nounSaid) out.push(`${verb} ${n}`);
        else {
          out.push(`${verb} ${plural(n, group.noun)}`);
          nounSaid = true;
        }
      }
    }
    return out;
  }

  const list = [...groups.values()];
  const agents = new Map<string, { name: string; email: string }>();
  for (const tx of transactions) {
    if (tx.actor.kind !== "agent" || agents.has(tx.actor.id)) continue;
    const local = tx.actor.id.toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "agent";
    agents.set(tx.actor.id, {
      name: oneLine((tx.actor.name ?? tx.actor.id).replace(/[<>]/g, "")) || tx.actor.id,
      email: `${local}@agents.localhost`,
    });
  }
  const coAuthors = [...agents.values()];

  if (list.length === 0) return { subject: EMPTY_SUBJECT, body: "", coAuthors };

  const body = list
    .map((group) => {
      const where = group.path && group.path !== group.title ? ` (${group.path})` : "";
      return `- ${group.title}${where}: ${phrases(group, false).join(", ")}`;
    })
    .join("\n");

  return { subject: subjectFor(list, (group) => phrases(group, true)), body, coAuthors };
}

function subjectFor(groups: Group[], phrasesOf: (group: Group) => string[]): string {
  const leftOut = (from: number) => {
    const rest = groups.slice(from);
    if (rest.length === 0) return "";
    const what = rest.every((g) => g.isPage) ? (rest.length === 1 ? " page" : " pages") : "";
    return ` (+${rest.length} more${what})`;
  };
  const segments = groups.map((group) => `${group.title}: ${phrasesOf(group).join(", ")}`);

  // As many whole pages as fit, then a count of the rest.
  for (let take = groups.length; take >= 1; take--) {
    const subject = segments.slice(0, take).join("; ") + leftOut(take);
    if (subject.length <= MAX_SUBJECT) return subject;
  }

  // Even the first page is too long: keep its leading phrases and count the others.
  const first = groups[0] as Group;
  const all = phrasesOf(first);
  for (const title of [first.title, clip(first.title, 24)]) {
    for (let take = all.length; take >= 1; take--) {
      const more = all.length > take ? `, +${all.length - take} more` : "";
      const subject = `${title}: ${all.slice(0, take).join(", ")}${more}${leftOut(1)}`;
      if (subject.length <= MAX_SUBJECT) return subject;
    }
  }
  return clip(segments[0] ?? EMPTY_SUBJECT, MAX_SUBJECT);
}
