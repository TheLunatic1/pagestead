import type { Document, JsonValue } from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { entryTitle } from "./content.ts";

/**
 * What a site knows about the images in its `public/uploads`: what each shows, and which
 * point of it has to stay in view when it is cropped. Kept in the site's settings by file
 * name. The files themselves are not part of the document.
 */

export const MEDIA_SETTING = "media";
export const UPLOADS_URL = "/uploads/";

/** A name the Engine gives an uploaded image. */
export const MEDIA_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export interface MediaInfo {
  /** What the image shows, offered wherever it is used. */
  alt?: string;
  /** The point to keep in view, in percent from the left and the top. */
  focus?: [number, number];
}

const percent = (value: JsonValue | undefined): value is number =>
  typeof value === "number" && value >= 0 && value <= 100;

/** Everything known, by file name. What a hand-edited file got wrong is left out. */
export function siteMedia(doc: Pick<Document, "site">): Map<string, MediaInfo> {
  const out = new Map<string, MediaInfo>();
  const raw = getRecord(doc.site.site?.settings ?? {}, MEDIA_SETTING);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const name of Object.keys(raw).sort()) {
    const value = raw[name];
    if (!MEDIA_NAME.test(name) || typeof value !== "object" || value === null) continue;
    if (Array.isArray(value)) continue;
    const info: MediaInfo = {};
    if (typeof value.alt === "string" && value.alt !== "") info.alt = value.alt;
    const { focus } = value;
    if (Array.isArray(focus) && focus.length === 2 && percent(focus[0]) && percent(focus[1]))
      info.focus = [focus[0], focus[1]];
    if (info.alt !== undefined || info.focus) out.set(name, info);
  }
  return out;
}

export interface MediaUse {
  kind: "page" | "component" | "entry" | "class" | "site";
  id: string;
  /** What a person calls it. */
  label: string;
}

const URLS = /\/uploads\/([a-z0-9][a-z0-9._-]*)/g;

/** Where each uploaded image is used, by file name. */
export function mediaUses(doc: Document): Map<string, MediaUse[]> {
  const out = new Map<string, MediaUse[]>();
  const add = (value: unknown, use: () => MediaUse | undefined) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (!text?.includes(UPLOADS_URL)) return;
    const found = use();
    if (!found) return;
    for (const match of text.matchAll(URLS)) {
      const list = out.get(match[1]!) ?? [];
      if (!list.some((other) => other.kind === found.kind && other.id === found.id))
        list.push(found);
      out.set(match[1]!, list);
    }
  };
  // A node is on a page or in a component's master; both are named by its `pageId`.
  const place = (id: string | undefined): MediaUse | undefined => {
    if (id === undefined) return undefined;
    const page = getRecord(doc.pages, id);
    if (page) return { kind: "page", id, label: page.title || page.path };
    const component = getRecord(doc.components, id);
    return component && { kind: "component", id, label: component.name };
  };
  for (const node of Object.values(doc.nodes))
    add([node.props, node.text], () => place(node.pageId));
  for (const decl of Object.values(doc.styles))
    add(decl.value, () => {
      const source = getRecord(doc.styleSources, decl.sourceId);
      if (source) return { kind: "class", id: source.id, label: source.name };
      // A variant's styles belong to "<node>.<variant>".
      const node =
        getRecord(doc.nodes, decl.sourceId) ??
        getRecord(doc.nodes, decl.sourceId.replace(/\.[^.]*$/, ""));
      return place(node?.pageId);
    });
  for (const page of Object.values(doc.pages)) add(page.meta, () => place(page.id));
  for (const entry of Object.values(doc.entries ?? {}))
    add(entry.values, () => ({ kind: "entry", id: entry.id, label: entryTitle(doc, entry) }));
  const site = doc.site.site;
  add([site?.settings, site?.customCss], () => ({ kind: "site", id: "site", label: "" }));
  return out;
}
