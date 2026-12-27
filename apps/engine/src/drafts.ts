import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ChangeTrail } from "@pagestead/ai";
import { CommandError } from "@pagestead/commands";
import { diff, getPath, getRecord, invert, styleOwner } from "@pagestead/doc";
import { GitError, type Identity } from "@pagestead/git";
import type { Actor, Change, Document } from "@pagestead/schema";
import { canonicalize, isSiteFile } from "@pagestead/source";
import { type Asset, folderAssets } from "./assets.ts";
import { changeHeld, type Held, heldFiles } from "./components/index.ts";
import { toFsPath, writeAtomic } from "./files.ts";
import { publishableRoutes, renderPage } from "./preview.ts";
import { markSaved, saveVersion } from "./save-version.ts";
import { loadSite, openSite, type Site } from "./site.ts";

/**
 * Drafts: whole copies of the site to work in, by an AI agent or by a person, that nobody
 * sees until somebody has looked at them and put them on the site.
 *
 * A draft is a work tree of the site's own repo under `.cms/drafts/`, on a branch of its
 * own, opened as a second `Site`. Everything that works on a site therefore works in a
 * draft: the Studio, commands, MCP, versions. Putting it on the site is not a Git merge of
 * lines: what the draft changed since it was made is worked out on the document and applied
 * to the live one, property by property, as one transaction and one version.
 */
export interface Draft {
  id: string;
  name: string;
  /** In the address of its preview. Whoever has the address can look, so it is not guessable. */
  key: string;
  branch: string;
  /** The version of the site it started from. */
  base: string;
  by: string;
  createdAt: string;
  /** Set when whoever works in it says it is ready to be looked at. */
  review?: { at: string; note: string };
}

export interface DraftPage {
  path: string;
  title: string;
  state: "added" | "changed" | "removed";
}

export interface DraftChanges {
  pages: DraftPage[];
  /** Pages that were not compared because there are too many. */
  uncompared: number;
  /** Changes to things pages share: colors, classes, components, settings. In words. */
  shared: string[];
  /** Files that are not part of the document: code, uploads, fonts. */
  files: string[];
  /** Done differently on the site in the meantime. Somebody has to say which one counts. */
  conflicts: string[];
}

export type DraftErrorCode = "not_found" | "invalid_input" | "too_many" | "conflict";

export class DraftError extends Error {
  constructor(
    readonly code: DraftErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DraftError";
  }
}

export interface DraftsOptions {
  /** Extra environment for Git, as the site itself has it. */
  gitEnv?: Record<string, string>;
}

const FILE = "drafts.json";
const FOLDER = "drafts";
const MAX_DRAFTS = 20;
const MAX_NAME = 80;
/** Each page is drawn twice to compare it. */
const MAX_COMPARED = 400;

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-$/, "") || "draft";

type Rec = Record<string, unknown>;
const recordOf = (doc: Document, change: Change): Rec | undefined =>
  getRecord((doc[change.table] ?? {}) as unknown as Record<string, Rec>, change.id);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What two sets of changes to one document did to the same thing, and not alike. */
function clashes(
  ours: readonly Change[],
  theirs: readonly Change[],
  after: { ours: Document; theirs: Document },
): Set<Change> {
  const known = new Map(ours.map((change) => [`${change.table}/${change.id}`, change]));
  const found = new Set<Change>();
  for (const change of theirs) {
    const other = known.get(`${change.table}/${change.id}`);
    if (!other) continue;
    const left = recordOf(after.ours, change);
    const right = recordOf(after.theirs, change);
    if (same(left, right)) continue;
    if (change.op !== "patch" || other.op !== "patch") {
      found.add(change);
      continue;
    }
    const paths = new Set([...Object.keys(other.set), ...other.unset]);
    const touched = [...Object.keys(change.set), ...change.unset].filter((path) => paths.has(path));
    const at = (record: Rec | undefined, path: string) => record && getPath(record as never, path);
    if (touched.some((path) => !same(at(left, path), at(right, path)))) found.add(change);
  }
  return found;
}

/** Where a change is, for a person: a page, or the thing pages share. */
function placeOf(docs: readonly Document[], change: Change): { page?: string; shared?: string } {
  for (const doc of docs) {
    const record = recordOf(doc, change);
    if (!record) continue;
    const name = String(record.name ?? record.title ?? record.slug ?? change.id);
    const ofNode = (id: string) => {
      const scope = getRecord(doc.nodes, id)?.pageId ?? "";
      const page = getRecord(doc.pages, scope);
      if (page) return { page: page.title || page.path };
      return { shared: `Component ${getRecord(doc.components, scope)?.name ?? ""}`.trim() };
    };
    switch (change.table) {
      case "nodes":
        return ofNode(change.id);
      case "styles": {
        const source = String(record.sourceId);
        const node = styleOwner(doc, source);
        if (node !== undefined) return ofNode(node);
        return { shared: `Style ${getRecord(doc.styleSources, source)?.name ?? source}` };
      }
      case "pages":
        return { page: name };
      case "tokens":
        return { shared: `Theme: ${name}` };
      case "styleSources":
        return { shared: `Style ${name}` };
      case "components":
        return { shared: `Component ${name}` };
      case "collections":
        return { shared: `Collection ${name}` };
      case "entries":
        return { shared: `Entry ${name}` };
      case "breakpoints":
        return { shared: "Screen sizes" };
      case "site":
        return { shared: "Site settings" };
    }
  }
  return {};
}

const unique = (list: readonly (string | undefined)[]) =>
  [...new Set(list.filter((item): item is string => item !== undefined && item !== ""))].sort();

async function bytesOf(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
const sameBytes = (a: Buffer | null, b: Buffer | null) =>
  a === null || b === null ? a === b : a.equals(b);

interface Comparison {
  draft: Site;
  before: Document;
  theirs: Change[];
  clashing: Set<Change>;
  /** Files outside the document: what the site had, has, and would get. */
  files: { path: string; was: Buffer | null; is: Buffer | null; next: Buffer | null }[];
}

export class Drafts {
  private readonly open = new Map<string, Promise<Site>>();
  private readonly running = new Map<string, Site>();
  private list: Draft[] | undefined;
  /** One thing at a time: Git and the list of drafts have one writer. */
  private queue: Promise<unknown> = Promise.resolve();
  private lastMerge:
    | {
        name: string;
        trail: ChangeTrail;
        files: Comparison["files"];
        held: Record<string, Held>;
        by: string;
      }
    | undefined;

  constructor(
    readonly site: Site,
    private readonly options: DraftsOptions = {},
  ) {}

  private folder(id: string): string {
    return join(this.site.dir, ".cms", FOLDER, id);
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private async read(): Promise<Draft[]> {
    if (this.list) return this.list;
    const text = await readFile(join(this.site.dir, ".cms", FILE), "utf8").catch(() => "[]");
    let found: Draft[];
    try {
      found = JSON.parse(text) as Draft[];
    } catch {
      // The branches are still in the repo; only the list is lost.
      found = [];
    }
    // Another caller may have read, and changed, the list in the meantime.
    this.list ??= Array.isArray(found) ? found : [];
    return this.list;
  }

  private async write(list: Draft[]): Promise<void> {
    this.list = list;
    await writeAtomic(join(this.site.dir, ".cms", FILE), `${JSON.stringify(list, null, 2)}\n`);
  }

  async all(): Promise<Draft[]> {
    return [...(await this.read())];
  }

  async get(id: string): Promise<Draft> {
    const draft = (await this.read()).find((each) => each.id === id);
    if (!draft) throw new DraftError("not_found", `there is no draft ${JSON.stringify(id)}`);
    return draft;
  }

  async byKey(key: string): Promise<Draft | undefined> {
    return (await this.read()).find((each) => each.key === key);
  }

  /** The draft as a site to work on, or undefined when there is no such draft. */
  async siteOf(id: string): Promise<Site | undefined> {
    const draft = (await this.read()).find((each) => each.id === id);
    return draft && this.enter(draft);
  }

  private enter(draft: Draft): Promise<Site> {
    let site = this.open.get(draft.id);
    if (!site) {
      site = (async () => {
        const folder = this.folder(draft.id);
        await this.site.repo.addWorktree(folder, draft.branch);
        return openSite(folder, {
          id: draft.id,
          name: this.site.name,
          scaffold: false,
          registry: this.site.registry,
          gitEnv: this.options.gitEnv,
        });
      })();
      this.open.set(draft.id, site);
      site.then(
        (opened) => this.running.set(draft.id, opened),
        () => this.open.delete(draft.id),
      );
    }
    return site;
  }

  /** The drafts somebody has opened since the Engine started. */
  opened(): Site[] {
    return [...this.running.values()];
  }

  /** A file of an open draft's `public/` folder. */
  async publicFile(pathname: string): Promise<Asset | undefined> {
    for (const site of this.running.values()) {
      const asset = await folderAssets(join(site.dir, "public")).find(pathname);
      if (asset) return asset;
    }
    return undefined;
  }

  create(input: { name: string; by: string }): Promise<Draft> {
    const name = input.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
    if (name === "") return Promise.reject(new DraftError("invalid_input", "a draft needs a name"));
    return this.inTurn(async () => {
      const list = await this.read();
      if (list.length >= MAX_DRAFTS)
        throw new DraftError(
          "too_many",
          `there are ${MAX_DRAFTS} drafts already; put some on the site or delete them first`,
        );
      // A draft starts from a version, so what is on the site now has to be one.
      await saveVersion(this.site);
      const [head] = await this.site.repo.log({ limit: 1 });
      if (!head) throw new DraftError("conflict", "the site has no version to start from yet");
      const id = `${slug(name)}-${randomBytes(3).toString("hex")}`;
      const draft: Draft = {
        id,
        name,
        key: randomBytes(16).toString("base64url"),
        branch: `draft/${id}`,
        base: head.hash,
        by: input.by,
        createdAt: new Date().toISOString(),
      };
      await mkdir(dirname(this.folder(id)), { recursive: true });
      // Before anything of it is built: what waits on the site waits in the copy.
      const held = await heldFiles(this.site.dir);
      if (Object.keys(held).length > 0) {
        await this.site.repo.addWorktree(this.folder(id), draft.branch);
        await mkdir(join(this.folder(id), ".cms"), { recursive: true });
        await changeHeld(this.folder(id), held);
      }
      const site = await this.enter(draft);
      await markSaved(site);
      await this.write([...(await this.read()), draft]);
      return draft;
    });
  }

  /** Say that a draft is ready to be looked at, or take that back. */
  setReview(id: string, note: string | null): Promise<Draft> {
    return this.inTurn(async () => {
      const { review: _, ...draft } = await this.get(id);
      const next: Draft =
        note === null
          ? draft
          : { ...draft, review: { at: new Date().toISOString(), note: note.slice(0, 2000) } };
      await saveVersion(await this.enter(draft));
      await this.write((await this.read()).map((each) => (each.id === id ? next : each)));
      return next;
    });
  }

  remove(id: string): Promise<void> {
    return this.inTurn(async () => this.discard(await this.get(id)));
  }

  private async discard(draft: Draft): Promise<void> {
    // Off the list first: from here on nothing opens it again.
    await this.write((await this.read()).filter((each) => each.id !== draft.id));
    const site = await this.open.get(draft.id)?.catch(() => undefined);
    this.open.delete(draft.id);
    this.running.delete(draft.id);
    await site?.close();
    await this.site.repo.removeWorktree(this.folder(draft.id), draft.branch);
  }

  private async compared(draft: Draft): Promise<Comparison> {
    const site = await this.enter(draft);
    await saveVersion(site);
    await this.site.flush();
    const home = await mkdtemp(join(tmpdir(), "cms-draft-"));
    try {
      await this.site.repo.exportTo(draft.base, home);
      const { doc: before } = await loadSite(home);
      if (!before)
        throw new DraftError("conflict", "the version this draft started from cannot be read");
      // Every side as its files say it, so that only real differences count.
      const after = { ours: canonicalize(this.site.doc), theirs: canonicalize(site.doc) };
      const theirs = diff(before, after.theirs);
      const stats = await site.repo.diffStat(draft.base, "HEAD", { renames: false });
      const files = await Promise.all(
        stats
          .filter(({ path }) => !isSiteFile(path))
          .map(async ({ path }) => ({
            path,
            was: await bytesOf(toFsPath(home, path)),
            is: await bytesOf(toFsPath(this.site.dir, path)),
            next: await bytesOf(toFsPath(site.dir, path)),
          })),
      );
      const clashing = clashes(diff(before, after.ours), theirs, after);
      return { draft: site, before, theirs, clashing, files };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  private conflictsOf({ draft, before, clashing, files }: Comparison): string[] {
    const docs = [draft.doc, this.site.doc, before];
    return unique([
      ...[...clashing].map((change) => {
        const { page, shared } = placeOf(docs, change);
        return page === undefined ? shared : `Page ${page}`;
      }),
      ...files.filter(clashingFile).map(({ path }) => path),
    ]);
  }

  /** What putting the draft on the site would change. Pages are compared as they are drawn. */
  changes(id: string): Promise<DraftChanges> {
    return this.inTurn(async () => {
      const comparison = await this.compared(await this.get(id));
      const { draft, before, theirs, files } = comparison;
      const was = new Map(publishableRoutes(before).map((route) => [route.path, route]));
      const now = new Map(publishableRoutes(draft.doc).map((route) => [route.path, route]));
      const paths = [...new Set([...was.keys(), ...now.keys()])].sort();
      const pages: DraftPage[] = [];
      // The code of components is compared as files; the two sites have theirs built apart.
      const codeMoved = files.some(({ path }) => path.startsWith("code/"));
      for (const path of paths.slice(0, MAX_COMPARED)) {
        const [old, next] = [was.get(path), now.get(path)];
        const title = String((next ?? old)?.entry?.slug ?? (next ?? old)?.page.title ?? path);
        if (!old || !next) {
          pages.push({ path, title, state: next ? "added" : "removed" });
          continue;
        }
        const coded = (route: typeof next, doc: Document) =>
          Object.values(doc.nodes).some(
            (node) => node.pageId === route.page.id && node.kind === "code-component",
          );
        if (
          renderPage(old.doc, old.page.id, undefined, old.entry?.id) !==
            renderPage(next.doc, next.page.id, undefined, next.entry?.id) ||
          (codeMoved && coded(next, draft.doc))
        )
          pages.push({ path, title, state: "changed" });
      }
      const docs = [draft.doc, before];
      return {
        pages,
        uncompared: Math.max(0, paths.length - MAX_COMPARED),
        shared: unique(theirs.map((change) => placeOf(docs, change).shared)),
        files: files.map(({ path }) => path).sort(),
        conflicts: this.conflictsOf(comparison),
      };
    });
  }

  /**
   * Put a draft on the site: one transaction, one version, and the draft is gone. With
   * conflicts nothing is done unless `keep` says whose side counts for those.
   */
  merge(
    id: string,
    by: { actor: Actor; author?: Identity; keep?: "draft" | "site" },
  ): Promise<{ merged: true } | { merged: false; conflicts: string[] }> {
    return this.inTurn(async () => {
      const draft = await this.get(id);
      const comparison = await this.compared(draft);
      const { theirs, clashing } = comparison;
      const conflicts = this.conflictsOf(comparison);
      if (conflicts.length > 0 && by.keep === undefined) return { merged: false, conflicts };

      const wanted = by.keep === "site" ? theirs.filter((change) => !clashing.has(change)) : theirs;
      const files = comparison.files.filter(
        (file) => !sameBytes(file.is, file.next) && (by.keep !== "site" || !clashingFile(file)),
      );
      // What was not saved on the site is not the draft's: it gets a version of its own.
      await saveVersion(this.site);
      const before = this.site.doc;
      try {
        this.site.server.applyChanges(by.actor, wanted, "draft.merge");
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        throw new DraftError(
          "conflict",
          "The draft builds on something that has been removed from the site since, so the two cannot be put together. Bring it back on the site, or do the change there.",
        );
      }
      const trail = new ChangeTrail();
      trail.add(before, this.site.doc, wanted, invert(before, wanted));
      const heldBefore = await heldFiles(this.site.dir);
      await this.putFiles(files, "next", await heldFiles(comparison.draft.dir));

      const credited = (await comparison.draft.repo.log({ limit: 200 })).slice();
      const start = credited.findIndex((commit) => commit.hash === draft.base);
      const coAuthors = unique(credited.slice(0, Math.max(0, start)).flatMap((c) => c.coAuthors));
      await saveVersion(this.site, {
        message: draft.review?.note ? `${draft.name}\n\n${draft.review.note}` : draft.name,
        coAuthors: coAuthors.flatMap((text) => {
          const match = /^(.+?)\s*<([^<>]+)>$/.exec(text);
          return match ? [{ name: match[1]!, email: match[2]! }] : [];
        }),
        ...(by.author ? { author: by.author } : {}),
      });
      this.lastMerge = { name: draft.name, trail, files, held: heldBefore, by: by.actor.id };
      await this.discard(draft);
      return { merged: true };
    });
  }

  /** Take the last merge back, as one more version. */
  undoMerge(by: { actor: Actor; author?: Identity }): Promise<void> {
    return this.inTurn(async () => {
      const last = this.lastMerge;
      if (!last) throw new DraftError("not_found", "there is no draft to take back");
      const changes = last.trail.empty ? [] : last.trail.takeBack(this.site.doc);
      const now = await Promise.all(
        last.files.map(({ path }) => bytesOf(toFsPath(this.site.dir, path))),
      );
      if (!changes || last.files.some((file, i) => !sameBytes(file.next, now[i] ?? null)))
        throw new DraftError(
          "conflict",
          "The same things have been changed since, so the draft cannot be taken back in one step.",
        );
      await saveVersion(this.site);
      this.site.server.applyChanges(by.actor, changes, "draft.undo");
      await this.putFiles(last.files, "is", last.held);
      this.lastMerge = undefined;
      await saveVersion(this.site, {
        message: `Take back: ${last.name}`,
        ...(by.author ? { author: by.author } : {}),
      });
    });
  }

  private async putFiles(
    files: Comparison["files"],
    side: "is" | "next",
    held: Record<string, Held>,
  ): Promise<void> {
    if (files.length === 0) return;
    // Merging says yes to a page, not to code by an AI: that waits here as it did there.
    const holds = files.map(({ path }) => [path, held[path] ?? null] as const);
    await changeHeld(this.site.dir, Object.fromEntries(holds.filter(([, held]) => held)));
    for (const file of files) {
      const target = toFsPath(this.site.dir, file.path);
      const bytes = file[side];
      if (bytes === null) await rm(target, { force: true });
      else {
        await mkdir(dirname(target), { recursive: true });
        await writeAtomic(target, bytes);
      }
    }
    // Only now: until here the old text was in place.
    await changeHeld(this.site.dir, Object.fromEntries(holds));
    await this.site.components.refresh();
  }

  /**
   * Send the draft's branch to the remote, for people who review on their Git host. The
   * address is where GitHub opens a pull request for it; other hosts say it on their own.
   */
  share(id: string): Promise<{ branch: string; url: string | null }> {
    return this.inTurn(async () => {
      const draft = await this.get(id);
      const site = await this.enter(draft);
      await saveVersion(site);
      const remote = (await this.site.repo.remotes()).find(({ name }) => name === "origin");
      if (!remote)
        throw new GitError("rejected", "the site has no repository to send the draft to yet");
      await site.repo.push({ remote: "origin", branch: draft.branch, setUpstream: true });
      const { branch } = await this.site.repo.status();
      const github =
        /^(?:https?:\/\/(?:[^/@]*@)?|(?:ssh:\/\/)?git@)github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
          remote.url,
        );
      if (!github || branch === null) return { branch: draft.branch, url: null };
      const query = new URLSearchParams({ expand: "1", title: draft.name });
      if (draft.review?.note) query.set("body", draft.review.note);
      return {
        branch: draft.branch,
        url: `https://github.com/${github[1]}/${github[2]}/compare/${encodeURIComponent(branch)}...${encodeURIComponent(draft.branch)}?${query}`,
      };
    });
  }

  async close(): Promise<void> {
    await this.queue;
    for (const site of this.open.values()) await (await site.catch(() => undefined))?.close();
    this.open.clear();
    this.running.clear();
  }
}

/** Changed in the draft and, differently, on the site. */
function clashingFile({ was, is, next }: Comparison["files"][number]): boolean {
  return !sameBytes(is, was) && !sameBytes(is, next);
}
