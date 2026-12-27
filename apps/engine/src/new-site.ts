import { mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Permission } from "@pagestead/commands";
import { buildTemplate, getTemplate, pictureFile, picturesOf, TEMPLATES } from "@pagestead/library";
import { serializeSite } from "@pagestead/source";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { ArchiveError, type FileSet } from "./archive.ts";
import { templatePicture } from "./assets.ts";
import { writeAtomic } from "./files.ts";
import type { Given } from "./import-routes.ts";
import { CATEGORIES_SETTING, CategoriesInput, categoriesOf } from "./library.ts";
import { openSite, type Site } from "./site.ts";
import { writeTemplate } from "./template-files.ts";
import { WebhookError } from "./webhooks.ts";

/**
 * Two things the Studio's Add panel and start screen need from the Engine, kept out of
 * app.ts: the person's own library categories, and making a new site from a template.
 *
 * A new site is a new folder NEXT TO the site the Engine was started on, named from the
 * site's name. The Engine never takes a path from the browser, so a page that reached
 * this route could at worst make one more site folder there, never write anywhere else.
 * The templates are the ones `@pagestead/library` builds, written out with `@pagestead/source`, so
 * they need no files of their own beside the Engine.
 */

/** The id of the starter the Engine makes in an empty folder. */
export const BLANK_TEMPLATE = "blank";

export const NewSiteInput = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    template: z.string().min(1).max(40).optional(),
    /** In place of a template: files sent before (`/_api/files`), or a Git repository. */
    from: z
      .union([z.strictObject({ key: z.string() }), z.strictObject({ url: z.string() })])
      .optional(),
  })
  .refine(({ template, from }) => (template === undefined) !== (from === undefined), {
    message: "either a template or where the site comes from",
  });

export class NewSiteError extends Error {
  constructor(
    readonly code: "unknown_template" | "invalid_name" | "folder_taken",
    message: string,
  ) {
    super(message);
  }
}

/** A folder name for a site name: lower-case letters, digits and single dashes. */
export function folderName(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** What the start screen lists. The pages are there so a card can say how big a template is. */
export function listTemplates(): {
  id: string;
  name: string;
  description: string;
  pages: string[];
}[] {
  return [
    {
      id: BLANK_TEMPLATE,
      name: "Blank",
      description: "One empty page to build on.",
      pages: ["/"],
    },
    ...TEMPLATES.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      pages: template.pages.map((page) => page.path),
    })),
  ];
}

/**
 * Make the folder of a new site inside `parent` and open it. The folder must not hold
 * anything yet: an existing site is never written over.
 */
export async function createSite(
  parent: string,
  input: { name: string; template: string },
  taken: ReadonlySet<string>,
): Promise<Site> {
  const template = input.template === BLANK_TEMPLATE ? undefined : getTemplate(input.template);
  if (input.template !== BLANK_TEMPLATE && !template)
    throw new NewSiteError("unknown_template", `there is no template named "${input.template}"`);
  return createSiteFrom(parent, input.name, taken, async (dir) => {
    if (!template) return;
    const files = serializeSite(buildTemplate(template, { name: input.name }).doc);
    for (const [path, text] of Object.entries(files))
      await writeAtomic(join(dir, ...path.split("/")), text);
    for (const name of picturesOf(template)) {
      const file = pictureFile(name);
      const bytes = await templatePicture(file);
      if (bytes) await writeAtomic(join(dir, "public", "uploads", file), bytes);
    }
  });
}

/** Make the folder, let `fill` write the files, and open what is there. */
async function createSiteFrom(
  parent: string,
  name: string,
  taken: ReadonlySet<string>,
  fill: (dir: string) => Promise<void>,
): Promise<Site> {
  const folder = folderName(name);
  if (folder === "")
    throw new NewSiteError("invalid_name", "the name needs at least one letter or digit");
  const dir = join(parent, folder);
  const existing = await readdir(dir).catch(() => undefined);
  if ((existing && existing.length > 0) || taken.has(folder))
    throw new NewSiteError(
      "folder_taken",
      `there is already something in the folder "${folder}"; choose another name`,
    );
  await mkdir(dir, { recursive: true });
  try {
    await fill(dir);
    // With files in place this reads them; without, it makes the blank starter.
    return await openSite(dir, { id: folder, name });
  } catch (error) {
    // The folder was empty or not there, so everything in it is from here.
    await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    throw error;
  }
}

type Env = { Variables: { site: Site; principal: { actor: unknown } } };

export interface StudioRoutesContext {
  need: (permission: Permission) => MiddlewareHandler;
  readJson: (c: Context) => Promise<unknown>;
  errorBody: (code: string, message: string) => unknown;
  /** The Engine's sites; a new one is added to both. */
  sites: Map<string, Site>;
  list: Site[];
  given: (c: Context, from: Given) => Promise<FileSet>;
}

const created = new WeakMap<Site[], Site[]>();

/** Close the sites this Engine made while running. The ones it was started with belong to the caller. */
export async function closeCreatedSites(list: Site[]): Promise<void> {
  for (const site of created.get(list) ?? []) await site.close().catch(() => {});
  created.delete(list);
}

// The Engine's own Env type is private to app.ts; these routes use only `site` and `principal` from it.
export function registerStudioRoutes(app: Hono<any>, ctx: StudioRoutesContext): void {
  app.get("/_api/library/categories", (c: Context<Env>) =>
    c.json({ categories: categoriesOf(c.var.site.doc.site.site?.settings ?? {}) }),
  );

  app.put("/_api/library/categories", ctx.need("design.write"), async (c: Context<Env>) => {
    const parsed = CategoriesInput.safeParse(await ctx.readJson(c));
    if (!parsed.success)
      return c.json(ctx.errorBody("invalid_input", "the body must be {categories: string[]}"), 400);
    const { site, principal } = c.var;
    const categories = [...new Set(parsed.data.categories)];
    if (
      JSON.stringify(categories) !==
      JSON.stringify(categoriesOf(site.doc.site.site?.settings ?? {}))
    )
      // One settings key and nothing else, like the hidden list: a design decision, made
      // as a command by the caller, and theirs to undo.
      site.server.execute(
        { actor: principal.actor as never, permissions: "*" },
        "site.update",
        categories.length > 0
          ? { set: { [CATEGORIES_SETTING]: categories } }
          : { unset: [CATEGORIES_SETTING] },
      );
    return c.json({ categories });
  });

  app.get("/_api/templates", (c) => c.json({ templates: listTemplates() }));

  app.post("/_api/sites", ctx.need("admin"), async (c: Context<Env>) => {
    const parsed = NewSiteInput.safeParse(await ctx.readJson(c));
    if (!parsed.success)
      return c.json(ctx.errorBody("invalid_input", "the body must be {name, template}"), 400);
    const first = ctx.list[0];
    if (!first)
      return c.json(
        ctx.errorBody("no_site", "the Engine has no site to put a new one beside"),
        409,
      );
    try {
      const { name, template, from } = parsed.data;
      const parent = dirname(first.dir);
      const taken = new Set(ctx.sites.keys());
      const got = from ? await ctx.given(c, from) : undefined;
      const site = got
        ? await createSiteFrom(parent, name, taken, (dir) => writeTemplate(dir, got, name))
        : await createSite(parent, { name, template: template ?? BLANK_TEMPLATE }, taken);
      ctx.sites.set(site.id, site);
      ctx.list.push(site);
      created.set(ctx.list, [...(created.get(ctx.list) ?? []), site]);
      return c.json(
        { site: { id: site.id, name: site.name, pages: Object.keys(site.doc.pages).length } },
        201,
      );
    } catch (error) {
      if (error instanceof ArchiveError || error instanceof WebhookError)
        return c.json(ctx.errorBody("not_a_site", error.message), 400);
      if (error instanceof NewSiteError)
        return c.json(
          ctx.errorBody(error.code, error.message),
          error.code === "folder_taken" ? 409 : 400,
        );
      throw error;
    }
  });
}
