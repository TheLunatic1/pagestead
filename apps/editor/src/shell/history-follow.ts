import { styleOwner } from "@pagestead/doc";
import type { Change, Document } from "@pagestead/schema";
import { client, getDoc, setPage, ui } from "../session.ts";

/**
 * Undo and redo are one history for the whole site, not one per page. Stepping back over
 * an edit made on another page would change something nobody is looking at, so when an
 * undo or a redo lands on another page, the Studio goes to that page.
 *
 * The sync client does not say which changes came from an undo. It does say how deep the
 * history is: a request to undo moves a step from "undo" to "redo" (and a redo the other
 * way) the moment it is made, and the changes it causes are the next ones to arrive.
 */

/** The pages a set of changes touches: through their nodes, the styles of those nodes, or the page record. */
export function pagesTouched(
  changes: readonly Change[],
  before: Document,
  after: Document,
): Set<string> {
  const pages = new Set<string>();
  const ofNode = (id: string) => (after.nodes[id] ?? before.nodes[id])?.pageId;
  for (const change of changes) {
    let pageId: string | undefined;
    if (change.table === "pages") pageId = change.id;
    else if (change.table === "nodes") pageId = ofNode(change.id);
    else if (change.table === "styles") {
      const decl = after.styles[change.id] ?? before.styles[change.id];
      // A variant's style belongs to the master node it restyles.
      const owner =
        decl &&
        (styleOwner(after, decl.sourceId) ?? styleOwner(before, decl.sourceId) ?? decl.sourceId);
      pageId = owner ? ofNode(owner) : undefined;
    }
    if (pageId !== undefined) pages.add(pageId);
  }
  return pages;
}

/** Where to go after an undo or redo with these changes; undefined to stay. */
export function pageToFollow(
  changes: readonly Change[],
  before: Document,
  after: Document,
  current: string,
): string | undefined {
  const touched = pagesTouched(changes, before, after);
  if (touched.size === 0 || touched.has(current)) return undefined;
  for (const id of touched) if (after.pages[id]) return id;
  return undefined;
}

/** The component to open instead, when the step changed only a component's master. */
export function componentToFollow(
  changes: readonly Change[],
  before: Document,
  after: Document,
  current: string,
): string | undefined {
  const touched = pagesTouched(changes, before, after);
  if (touched.size === 0 || touched.has(current)) return undefined;
  for (const id of touched) if (after.pages[id]) return undefined;
  for (const id of touched) if (Object.hasOwn(after.components, id)) return id;
  return undefined;
}

let started = false;

export function startHistoryFollow(): void {
  if (started) return;
  started = true;
  let depth = client.history;
  let view = getDoc();
  let stepping = 0;
  client.onChanges((changes, doc) => {
    const before = view;
    view = doc;
    if (stepping === 0) return;
    stepping--;
    const target = pageToFollow(changes, before, doc, ui.get().pageId);
    // After the session has dealt with the change itself (a page that is gone, say).
    if (target) queueMicrotask(() => setPage(target));
  });
  client.subscribe(() => {
    const next = client.history;
    view = getDoc();
    // One step went from undo to redo, or back: a request to undo or redo was just made.
    const undone = next.undo === depth.undo - 1 && next.redo === depth.redo + 1;
    const redone = next.undo === depth.undo + 1 && next.redo === depth.redo - 1;
    if (undone || redone) stepping++;
    depth = next;
  });
}
