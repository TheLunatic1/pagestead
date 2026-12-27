import { randomUUID } from "node:crypto";
import type { Permission } from "@pagestead/commands";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  ArchiveError,
  type FileSet,
  MAX_ARCHIVE_BYTES,
  readRepo,
  readZip,
  writeZip,
} from "./archive.ts";
import type { EnginePrincipal } from "./auth.ts";
import { CodeError } from "./code-routes.ts";
import { fetchOutside } from "./fetch-outside.ts";
import { LibraryError } from "./library.ts";
import { Market, MarketError } from "./market.ts";
import { MediaError } from "./media.ts";
import {
  installedPacks,
  installPack,
  lookAtPack,
  makePack,
  PACK_FILE,
  PackError,
  PackRequest,
  readPack,
  removePack,
} from "./packs.ts";
import type { Site } from "./site.ts";
import { TEMPLATE_MARKS, templateOf } from "./template-files.ts";
import { WebhookError } from "./webhooks.ts";
import { importWordPress, lookAtWordPress } from "./wordpress.ts";
import { WordPressError } from "./wordpress-file.ts";

/** A file sent before, or the address of a Git repository or a zip. */
export type Given = { key: string } | { url: string };
const Given = z.union([z.strictObject({ key: z.string() }), z.strictObject({ url: z.string() })]);

type Env = { Variables: { site: Site; principal: EnginePrincipal } };

export interface ImportRoutesContext {
  need: (permission: Permission) => MiddlewareHandler;
  readJson: (c: Context) => Promise<unknown>;
  errorBody: (code: string, message: string) => unknown;
  codeChanged: (site: Site) => Promise<void>;
}

const KEEP_MS = 30 * 60_000;
const MAX_KEPT = 4;
const MARKS = [PACK_FILE, ...TEMPLATE_MARKS];

const SAID = [
  ArchiveError,
  MarketError,
  PackError,
  WordPressError,
  WebhookError,
  CodeError,
  LibraryError,
  MediaError,
];

async function readAddress(address: string): Promise<FileSet> {
  if (!/^https?:\/\/[^?#]+\.zip$/i.test(address.trim())) return readRepo(address, MARKS);
  const bytes = await fetchOutside(address.trim(), MAX_ARCHIVE_BYTES).catch((error: unknown) => {
    const why = error instanceof Error ? error.message : String(error);
    throw new ArchiveError(`The file could not be fetched: ${why}`);
  });
  return readZip(bytes, MARKS);
}

/**
 * What comes from elsewhere: a WordPress export, packs, templates. A file is sent once
 * (`/_api/files`) and kept in memory under a key, so it can be looked at and then used, and
 * what is used is what was looked at. All of it is for admins.
 */
export function registerImportRoutes(
  // The Engine's own Env type is private to app.ts.
  host: Hono<any>,
  { need, readJson, errorBody, codeChanged }: ImportRoutesContext,
): (c: Context, from: Given) => Promise<FileSet> {
  const app = host as Hono<Env>;
  const kept = new Map<
    string,
    { of: Site; at: number; bytes?: Uint8Array; files?: FileSet; source?: string }
  >();
  const keep = (what: { of: Site; bytes?: Uint8Array; files?: FileSet; source?: string }) => {
    for (const [key, { at }] of kept) if (Date.now() - at > KEEP_MS) kept.delete(key);
    while (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
    const key = randomUUID();
    kept.set(key, { ...what, at: Date.now() });
    return key;
  };
  const found = (c: Context<Env>, key: string) => {
    const file = kept.get(key);
    if (!file || file.of !== c.var.site)
      throw new ArchiveError("The file is not here any more. Choose it again.");
    return file;
  };
  const given = async (c: Context<Env>, from: Given): Promise<FileSet> => {
    if ("url" in from) return readAddress(from.url);
    const file = found(c, from.key);
    file.files ??= readZip(file.bytes ?? new Uint8Array(), MARKS);
    return file.files;
  };

  const route =
    (work: (c: Context<Env>) => Promise<Response>) =>
    async (c: Context<Env>): Promise<Response> => {
      try {
        return await work(c);
      } catch (error) {
        if (!SAID.some((kind) => error instanceof kind)) throw error;
        return c.json(errorBody("refused", (error as Error).message) as object, 400);
      }
    };
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const parsed = schema.safeParse(await readJson(c));
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    throw new PackError(`${issue?.path.join(".") || "body"}: ${issue?.message ?? "invalid"}`);
  };
  const zip = (name: string, files: FileSet) =>
    new Response(writeZip(files) as Uint8Array<ArrayBuffer>, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${name}.zip"`,
        "Cache-Control": "no-store",
      },
    });

  app.post(
    "/_api/files",
    need("admin"),
    route(async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.byteLength === 0) throw new ArchiveError("This file is empty.");
      return c.json({ key: keep({ of: c.var.site, bytes }) }, 201);
    }),
  );

  const wordpressText = (c: Context<Env>, key: string) =>
    new TextDecoder().decode(found(c, key).bytes ?? new Uint8Array());

  app.post(
    "/_api/import/wordpress/look",
    need("admin"),
    route(async (c) => {
      const { key } = await body(c, z.strictObject({ key: z.string() }));
      return c.json({ found: lookAtWordPress(wordpressText(c, key)) });
    }),
  );

  // Fetching the pictures takes minutes, so it answers with a line for each step.
  app.post(
    "/_api/import/wordpress",
    need("admin"),
    route(async (c) => {
      const { key, collection } = await body(
        c,
        z.strictObject({ key: z.string(), collection: z.string() }),
      );
      const text = wordpressText(c, key);
      lookAtWordPress(text);
      const { site, principal } = c.var;
      const encoder = new TextEncoder();
      let gone = false;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const say = (line: unknown) => {
            if (!gone) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
          };
          // Nothing said for a while looks like a connection that broke.
          const beat = setInterval(() => say({}), 5_000);
          try {
            const report = await importWordPress(site, principal, text, collection, (done, of) =>
              say({ done, of }),
            );
            kept.delete(key);
            say({ report });
          } catch (error) {
            say({ error: error instanceof Error ? error.message : String(error) });
          } finally {
            clearInterval(beat);
            if (!gone) controller.close();
          }
        },
        cancel() {
          gone = true;
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
      });
    }),
  );

  const market = new Market();
  app.get(
    "/_api/market",
    need("admin"),
    route(async (c) => c.json({ from: market.base, items: await market.list() })),
  );

  app.get(
    "/_api/packs",
    need("design.read"),
    route(async (c) => {
      const all = await installedPacks(c.var.site.dir);
      return c.json({
        packs: Object.entries(all).map(([id, { files, ...pack }]) => ({
          ...pack,
          id,
          files: Object.keys(files),
        })),
      });
    }),
  );

  app.post(
    "/_api/packs/look",
    need("admin"),
    route(async (c) => {
      const from = await body(c, Given);
      const files = await given(c, from);
      const source = "url" in from ? from.url : undefined;
      const pack = await lookAtPack(c.var.site, readPack(files, source));
      return c.json({
        pack,
        // A repository can change between looking and installing; what was seen cannot.
        key:
          "key" in from ? from.key : keep({ of: c.var.site, files, ...(source ? { source } : {}) }),
      });
    }),
  );

  app.post(
    "/_api/packs",
    need("admin"),
    route(async (c) => {
      const { key } = await body(c, z.strictObject({ key: z.string() }));
      const pack = readPack(await given(c, { key }), found(c, key).source);
      const { site } = c.var;
      await installPack(site, pack, () => codeChanged(site));
      return c.json({ id: pack.manifest.id, waiting: pack.code.map(({ path }) => path) }, 201);
    }),
  );

  app.delete(
    "/_api/packs/:id",
    need("admin"),
    route(async (c) => {
      const { site } = c.var;
      return c.json({
        kept: await removePack(site, c.req.param("id") ?? "", () => codeChanged(site)),
      });
    }),
  );

  app.post(
    "/_api/packs/make",
    need("admin"),
    route(async (c) => {
      const request = await body(c, PackRequest);
      return zip(request.id, await makePack(c.var.site, request));
    }),
  );

  app.get(
    "/_api/template",
    need("admin"),
    route(async (c) => zip("template", await templateOf(c.var.site.dir))),
  );

  return given as unknown as (c: Context, from: Given) => Promise<FileSet>;
}
