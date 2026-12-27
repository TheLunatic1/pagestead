import type { Permission } from "@pagestead/commands";
import {
  CONTENT_PATH,
  collectionOf,
  contentEntry,
  contentList,
  type EntryQuery,
  openCollections,
} from "@pagestead/doc";
import type { Collection, Document } from "@pagestead/schema";
import type { Context, Hono, MiddlewareHandler } from "hono";

/**
 * Content for other programs, read only. `/_content/<collection>.json` is public, for the
 * collections that are open; `/_api/content/<collection>` needs a token and gives any of
 * them, with drafts when asked. Writing is what the `entry.*` commands are for.
 */

const MAX_LIMIT = 1000;
const OWN = new Set(["sort", "limit", "offset", "drafts", "site"]);

/** `?sort=-date&limit=10&offset=20`, and any field's name to keep only what matches it. */
function queryOf(collection: Collection, params: URLSearchParams): EntryQuery | string {
  const query: EntryQuery = {};
  const known = (name: string) =>
    name === "slug" || collection.fields.some((field) => field.name === name);
  for (const name of ["limit", "offset"] as const) {
    const text = params.get(name);
    if (text === null) continue;
    if (!/^\d{1,9}$/.test(text)) return `${name} must be a whole number`;
    query[name] = name === "limit" ? Math.min(MAX_LIMIT, Number(text)) : Number(text);
  }
  const sort = params.get("sort");
  if (sort) {
    if (!known(sort.replace(/^-/, ""))) return `there is no field "${sort.replace(/^-/, "")}"`;
    query.sort = sort;
  }
  const where = [];
  for (const [field, value] of params) {
    if (OWN.has(field)) continue;
    if (!collection.fields.some(({ name }) => name === field))
      return `there is no field "${field}"`;
    where.push({ field, op: "is" as const, value });
  }
  if (where.length > 0) query.where = where;
  return query;
}

export interface ContentRoutesEnv {
  Variables: { site: { readonly doc: Document } };
}

export interface ContentRouteDeps<E extends ContentRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  /** The site a public request is about. */
  siteOf(c: Context<E>): { readonly doc: Document } | undefined;
}

export function registerContentRoutes<E extends ContentRoutesEnv>(
  host: Hono<E>,
  deps: ContentRouteDeps<E>,
): void {
  const app = host as unknown as Hono<ContentRoutesEnv>;
  const { need, errorBody, siteOf } = deps as unknown as ContentRouteDeps<ContentRoutesEnv>;

  const list = (
    c: Context<ContentRoutesEnv>,
    doc: Document,
    collection: Collection,
    drafts: boolean,
  ) => {
    const query = queryOf(collection, new URL(c.req.url).searchParams);
    if (typeof query === "string") return c.json(errorBody("invalid_input", query), 400);
    return c.json(contentList(doc, collection, { ...query, drafts }));
  };

  app.get(`${CONTENT_PATH}:file`, (c) => {
    const doc = siteOf(c)?.doc;
    const id = /^(.+)\.json$/.exec(c.req.param("file"))?.[1];
    c.header("Access-Control-Allow-Origin", "*");
    const collection = doc && id && openCollections(doc).includes(id) && collectionOf(doc, id);
    if (!collection)
      return c.json(errorBody("not_found", "there is no open collection at this address"), 404);
    c.header("Cache-Control", "public, max-age=60");
    return list(c, doc, collection, false);
  });

  app.get("/_api/content/:collection", need("design.read"), (c) => {
    const { doc } = c.var.site;
    const collection = collectionOf(doc, c.req.param("collection"));
    if (!collection) return c.json(errorBody("not_found", "no such collection"), 404);
    return list(c, doc, collection, c.req.query("drafts") === "1");
  });

  app.get("/_api/content/:collection/:slug", need("design.read"), (c) => {
    const { doc } = c.var.site;
    const { collection, slug } = c.req.param();
    const entry = Object.values(doc.entries).find(
      (each) => each.collectionId === collection && each.slug === slug,
    );
    if (!entry) return c.json(errorBody("not_found", "no such entry"), 404);
    return c.json(contentEntry(doc, entry, true));
  });
}
