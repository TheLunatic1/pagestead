import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Permission } from "@pagestead/commands";
import type { Context, Env, Hono, MiddlewareHandler } from "hono";
import { type EnginePrincipal, hasPermission } from "./auth.ts";
import { changeHeld, heldFiles } from "./components/index.ts";
import { TMP_MARK, writeAtomic } from "./files.ts";
import { ENV_NAME, FUNCTION_DIR, type Functions } from "./functions/index.ts";
import { changePackage, packagesOf } from "./packages.ts";
import type { Site } from "./site.ts";

/**
 * The site's code for the Studio's editor: files under `code/`, the npm packages they use,
 * and the server functions among them. Code of components runs in visitors' browsers and is
 * a matter of `code.write`; what runs on the server is an admin's.
 */

const FILE = /^code\/(?:[\w[][\w.[\]-]*\/)*[\w[][\w.[\]-]*\.(?:tsx?|jsx?|mjs|css|json|md|svg|txt)$/;
const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 2000;
const PACKAGE = /^(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*(?:@[a-zA-Z0-9.^~><=*+-]{1,60})?$/;

interface CodeEnv extends Env {
  Variables: { principal: EnginePrincipal; site: Site; inDraft: boolean };
}

export interface CodeRouteDeps<E extends Env> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  /** The server code of the default site. */
  functions: Functions | undefined;
  defaultSite: Site | undefined;
}

export const versionOf = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

export class CodeError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Where a file of the site is, once it is certain that it is one. */
export async function placeOf(dir: string, path: unknown): Promise<string> {
  if (typeof path !== "string" || path.length > 200 || !FILE.test(path) || path.includes(TMP_MARK))
    throw new CodeError(
      400,
      "invalid_path",
      "a file is in code/, with a plain name that ends in .tsx, .ts, .js, .css, .json, .md or .svg",
    );
  const file = join(dir, ...path.split("/"));
  // A link in the folder must not lead out of the site.
  const root = await realpath(dir);
  for (let at = file; ; at = dirname(at)) {
    const real = await realpath(at).catch(() => undefined);
    if (real === undefined) continue;
    if (real !== root && !real.startsWith(root + sep))
      throw new CodeError(400, "invalid_path", "this file is not inside the site");
    return file;
  }
}

export async function listFiles(dir: string): Promise<{ path: string; size: number }[]> {
  const entries = await readdir(join(dir, "code"), { recursive: true, withFileTypes: true }).catch(
    () => [],
  );
  const files: { path: string; size: number }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || files.length >= MAX_FILES) continue;
    const full = join(entry.parentPath, entry.name);
    const path = relative(dir, full).replaceAll(sep, "/");
    if (FILE.test(path) && !path.includes(TMP_MARK))
      files.push({ path, size: (await stat(full).catch(() => undefined))?.size ?? 0 });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export function registerCodeRoutes<E extends Env>(host: Hono<E>, deps: CodeRouteDeps<E>): void {
  const app = host as unknown as Hono<CodeEnv>;
  const { need, errorBody, readJson, functions, defaultSite } =
    deps as unknown as CodeRouteDeps<CodeEnv>;

  const guarded =
    (work: (c: Context<CodeEnv>) => Promise<Response>) =>
    async (c: Context<CodeEnv>): Promise<Response> => {
      try {
        return await work(c);
      } catch (error) {
        if (!(error instanceof CodeError)) throw error;
        return c.json(errorBody(error.code, error.message), error.status);
      }
    };
  const serverCode = (c: Context<CodeEnv>, path: string) => {
    if (path.startsWith(`${FUNCTION_DIR}/`) && !hasPermission(c.var.principal, "admin"))
      throw new CodeError(
        403,
        "forbidden",
        "Server functions run on the server, so only an administrator may change them.",
      );
  };
  const byAgent = (c: Context<CodeEnv>) => ({
    by: c.var.principal.actor.name ?? c.var.principal.actor.id,
    at: new Date().toISOString(),
  });
  /** An admin's own words need nobody's permission to run. */
  const vouch = async (c: Context<CodeEnv>, ...paths: string[]) => {
    const { site, principal } = c.var;
    // A person's text is a person's, also in a file that an AI began.
    if (principal.actor.kind !== "agent" && paths.length > 0) {
      await changeHeld(site.dir, Object.fromEntries(paths.map((path) => [path, null])));
      await site.components.refresh();
    }
    if (
      functions &&
      site === defaultSite &&
      hasPermission(principal, "admin") &&
      principal.actor.kind !== "agent"
    )
      await functions.vouch(paths, principal.actor.name ?? principal.actor.id);
    else if (site === defaultSite) await functions?.refresh();
  };

  app.get("/_api/code", need("code.write"), async (c) =>
    c.json({
      files: await listFiles(c.var.site.dir),
      packages: await packagesOf(c.var.site.dir),
      problems: c.var.site.components.problems,
      held: Object.entries(await heldFiles(c.var.site.dir)).map(([path, { by }]) => ({ path, by })),
    }),
  );

  app.get(
    "/_api/code/file",
    need("code.write"),
    guarded(async (c) => {
      const file = await placeOf(c.var.site.dir, c.req.query("path"));
      const text = await readFile(file, "utf8").catch(() => undefined);
      if (text === undefined) throw new CodeError(404, "not_found", "there is no such file");
      return c.json({ text, version: versionOf(text) });
    }),
  );

  app.put(
    "/_api/code/file",
    need("code.write"),
    guarded(async (c) => {
      const body = ((await readJson(c)) ?? {}) as Record<string, unknown>;
      const { path, text, version } = body;
      const { site } = c.var;
      const file = await placeOf(site.dir, path);
      serverCode(c, path as string);
      if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES)
        throw new CodeError(400, "invalid_input", "the text of a file is at most 1 MB");
      const now = await readFile(file, "utf8").catch(() => undefined);
      // `null`: the file is meant to be new. Another program may have written in between.
      const expected = version ?? null;
      if ((now === undefined ? null : versionOf(now)) !== expected && now !== text)
        throw new CodeError(
          409,
          "changed",
          expected === null
            ? "There is a file with this name already."
            : "This file was changed outside the editor since you opened it.",
        );
      await mkdir(dirname(file), { recursive: true });
      if (c.var.principal.actor.kind === "agent")
        await changeHeld(site.dir, { [path as string]: byAgent(c) });
      await writeAtomic(file, text);
      await site.components.refresh();
      await vouch(c, path as string);
      return c.json({ version: versionOf(text) });
    }),
  );

  app.post(
    "/_api/code/rename",
    need("code.write"),
    guarded(async (c) => {
      const { from, to } = ((await readJson(c)) ?? {}) as { from?: unknown; to?: unknown };
      const { site } = c.var;
      const [old, next] = [await placeOf(site.dir, from), await placeOf(site.dir, to)];
      serverCode(c, from as string);
      serverCode(c, to as string);
      if (!(await stat(old).catch(() => undefined)))
        throw new CodeError(404, "not_found", "there is no such file");
      if (await stat(next).catch(() => undefined))
        throw new CodeError(409, "changed", "There is a file with this name already.");
      await mkdir(dirname(next), { recursive: true });
      // A new name says nothing about who has read it.
      const held = (await heldFiles(site.dir))[from as string];
      if (held) await changeHeld(site.dir, { [to as string]: held });
      await rename(old, next);
      if (held) await changeHeld(site.dir, { [from as string]: null });
      await site.components.refresh();
      await vouch(c, ...(held ? [] : [to as string]));
      return c.json({ renamed: true });
    }),
  );

  app.delete(
    "/_api/code/file",
    need("code.write"),
    guarded(async (c) => {
      const path = c.req.query("path");
      const file = await placeOf(c.var.site.dir, path);
      serverCode(c, path as string);
      await rm(file, { force: true });
      await changeHeld(c.var.site.dir, { [path as string]: null });
      await c.var.site.components.refresh();
      await vouch(c);
      return c.json({ removed: true });
    }),
  );

  // Somebody has read what an AI wrote, as it is now, and lets it run.
  app.post(
    "/_api/code/allow",
    need("code.write"),
    guarded(async (c) => {
      const { path, version } = ((await readJson(c)) ?? {}) as Record<string, unknown>;
      const { site, principal } = c.var;
      const file = await placeOf(site.dir, path);
      serverCode(c, path as string);
      if (principal.actor.kind === "agent")
        throw new CodeError(403, "forbidden", "a person has to allow this");
      const text = await readFile(file, "utf8").catch(() => undefined);
      if (text === undefined || versionOf(text) !== version)
        throw new CodeError(409, "changed", "This file has been changed since you opened it.");
      await vouch(c, path as string);
      return c.json({ allowed: true });
    }),
  );

  for (const action of ["add", "remove"] as const)
    app.post(
      `/_api/code/packages/${action}`,
      need("admin"),
      guarded(async (c) => {
        const name = ((await readJson(c)) as { name?: unknown } | undefined)?.name;
        if (typeof name !== "string" || !PACKAGE.test(name))
          throw new CodeError(400, "invalid_input", "this is not the name of an npm package");
        const { site } = c.var;
        const manifest = join(resolve(site.dir), "package.json");
        if (!(await stat(manifest).catch(() => undefined)))
          await writeAtomic(manifest, `${JSON.stringify({ private: true }, null, 2)}\n`);
        const problem = await changePackage(site.dir, action, name);
        if (problem !== undefined) throw new CodeError(502, "package", problem);
        site.components.touch();
        await vouch(c, "package.json", "bun.lock");
        return c.json({ packages: await packagesOf(site.dir) });
      }),
    );

  if (!functions) return;

  // A draft has server code of its own, which runs once it is on the site.
  app.use("/_api/functions", async (c, next) =>
    c.var.inDraft ? c.json(errorBody("not_found", "drafts run no server functions"), 404) : next(),
  );

  app.get("/_api/functions", need("code.write"), async (c) => c.json(await functions.view()));
  app.get("/_api/functions/log", need("admin"), (c) => c.json({ lines: functions.logs() }));
  app.post("/_api/functions/allow", need("admin"), async (c) => {
    const { actor } = c.var.principal;
    // What the person has read, so that nothing is allowed that came after.
    const seen = ((await readJson(c)) as { seen?: unknown } | undefined)?.seen;
    if (!(await functions.allow(actor.name ?? actor.id, String(seen ?? ""))))
      return c.json(errorBody("changed", "The code has changed since you looked at it."), 409);
    return c.json(await functions.view());
  });
  app.put("/_api/functions/env", need("admin"), async (c) => {
    const { name, value } = ((await readJson(c)) ?? {}) as { name?: unknown; value?: unknown };
    if (typeof name !== "string" || !ENV_NAME.test(name))
      return c.json(errorBody("invalid_input", "a name is capital letters, digits and _"), 400);
    if (value !== null && (typeof value !== "string" || value.length > 20_000))
      return c.json(errorBody("invalid_input", "the value must be text"), 400);
    await functions.setSecret(name, value);
    return c.json(await functions.view());
  });
}
