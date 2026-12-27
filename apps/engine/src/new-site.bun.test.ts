import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TEMPLATES } from "@pagestead/library";
import { folderName, listTemplates } from "./new-site.ts";
import { loadSite } from "./site.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const json = (response: Response) => response.json() as Promise<any>;
const send = (method: string, body: unknown, token?: string) => ({
  method,
  body: JSON.stringify(body),
  ...(token === undefined ? {} : { token }),
});
const SCOPED = { readonlyToken: "reader-token", agentToken: "agent-token" };

/** A site in its own parent folder, so the sites made beside it are cleaned up with it. */
async function engineIn(label: string) {
  const parent = await tempDir(label);
  return startEngine(join(parent, "first"), { auth: SCOPED });
}

test("folder names are plain and safe on every platform", () => {
  expect(folderName("My Café Site!")).toBe("my-cafe-site");
  expect(folderName("  ../../etc  ")).toBe("etc");
  expect(folderName("...")).toBe("");
  expect(folderName("CON")).toBe("con");
  expect(folderName("a".repeat(80)).length).toBe(48);
});

test("the template list starts with Blank and names every built-in template", async () => {
  const engine = await engineIn("templates-list");
  const body = await json(await engine.api("/_api/templates"));
  expect(body.templates[0]).toEqual({
    id: "blank",
    name: "Blank",
    description: "One empty page to build on.",
    pages: ["/"],
  });
  expect(body.templates.map((t: { id: string }) => t.id)).toEqual([
    "blank",
    ...TEMPLATES.map((template) => template.id),
  ]);
  expect(body.templates).toEqual(listTemplates());
  expect((await engine.api("/_api/templates", { token: null })).status).toBe(401);
});

test("a new site from a template is a folder of site files beside the first, opened and listed", async () => {
  const engine = await engineIn("new-site");
  const template = TEMPLATES[0]!;
  const made = await engine.api(
    "/_api/sites",
    send("POST", { name: "Corner Shop", template: template.id }),
  );
  expect(made.status).toBe(201);
  const { site } = await json(made);
  expect(site).toEqual({ id: "corner-shop", name: "Corner Shop", pages: template.pages.length });

  const dir = join(dirname(engine.site.dir), "corner-shop");
  expect((await readdir(join(dir, "pages"))).some((name) => name === "index.page.html")).toBe(true);
  expect(JSON.parse(await readFile(join(dir, "cms.config.json"), "utf8")).name).toBe("Corner Shop");
  // The folder is a valid site on its own: what `pagestead check` reads.
  const loaded = await loadSite(dir);
  expect(loaded.problems).toEqual([]);
  expect(Object.keys(loaded.doc!.pages).length).toBe(template.pages.length);

  // The running Engine serves it at once, under its own id.
  const sites = await json(await engine.api("/_api/sites"));
  expect(sites.sites.map((entry: { id: string }) => entry.id)).toEqual([
    engine.site.id,
    "corner-shop",
  ]);
  const info = await json(await engine.api("/_api/site?site=corner-shop"));
  expect(info.name ?? info.site?.name).toBe("Corner Shop");
  const page = await engine.api("/?site=corner-shop");
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("<h1");
});

test("Blank makes the starter page", async () => {
  const engine = await engineIn("new-blank");
  const made = await engine.api("/_api/sites", send("POST", { name: "Notes", template: "blank" }));
  expect(made.status).toBe(201);
  expect((await json(made)).site).toEqual({ id: "notes", name: "Notes", pages: 1 });
  const dir = join(dirname(engine.site.dir), "notes");
  expect(await readFile(join(dir, "pages", "index.page.html"), "utf8")).toContain("Notes");
});

test("it never writes over a folder that has something in it, and refuses what it cannot name", async () => {
  const engine = await engineIn("new-refused");
  const post = (body: unknown, token?: string) =>
    engine.api("/_api/sites", send("POST", body, token));

  // The Engine's own first site.
  const own = await post({ name: "First", template: "blank" });
  expect(own.status).toBe(409);
  expect((await json(own)).error.code).toBe("folder_taken");

  // Someone's folder beside it.
  const other = join(dirname(engine.site.dir), "mine");
  await (await import("node:fs/promises")).mkdir(other);
  await writeFile(join(other, "notes.txt"), "keep me", "utf8");
  expect((await post({ name: "Mine", template: "blank" })).status).toBe(409);
  expect(await readdir(other)).toEqual(["notes.txt"]);

  const unknown = await post({ name: "Shop", template: "no-such-template" });
  expect(unknown.status).toBe(400);
  expect((await json(unknown)).error.code).toBe("unknown_template");
  expect((await json(await post({ name: "!!!", template: "blank" }))).error.code).toBe(
    "invalid_name",
  );
  expect((await post({ name: "Shop" })).status).toBe(400);
  expect((await post({ name: "Shop", template: "blank", dir: "C:/elsewhere" })).status).toBe(400);
  // Nothing was made by any of those.
  expect((await readdir(dirname(engine.site.dir))).sort()).toEqual(["first", "mine"]);

  // Making a site is the owner's to do.
  expect((await post({ name: "Shop", template: "blank" }, SCOPED.agentToken)).status).toBe(403);
  expect((await post({ name: "Shop", template: "blank" }, SCOPED.readonlyToken)).status).toBe(403);
});

test("library categories are a site setting: kept in order, synced through a command", async () => {
  const engine = await engineIn("categories");
  expect(await json(await engine.api("/_api/library/categories"))).toEqual({ categories: [] });
  const saved = await engine.api(
    "/_api/library/categories",
    send("PUT", { categories: ["Heroes", " Cards ", "Heroes"] }),
  );
  expect(await json(saved)).toEqual({ categories: ["Heroes", "Cards"] });
  expect(engine.site.doc.site.site?.settings.libraryCategories).toEqual(["Heroes", "Cards"]);
  expect(await json(await engine.api("/_api/library/categories"))).toEqual({
    categories: ["Heroes", "Cards"],
  });
  await engine.api("/_api/library/categories", send("PUT", { categories: [] }));
  expect(engine.site.doc.site.site?.settings.libraryCategories).toBeUndefined();

  expect(
    (await engine.api("/_api/library/categories", send("PUT", { categories: "x" }))).status,
  ).toBe(400);
  expect(
    (
      await engine.api(
        "/_api/library/categories",
        send("PUT", { categories: ["A"] }, SCOPED.readonlyToken),
      )
    ).status,
  ).toBe(403);
});
