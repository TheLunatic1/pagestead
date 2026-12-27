import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { main } from "./cli.ts";
import { FormInbox } from "./form-inbox.ts";
import { Members } from "./members.ts";
import { People } from "./people.ts";
import { forgetPostgres, Postgres, TakenOver } from "./postgres.ts";
import { openSite } from "./site.ts";
import { cleanup, isolateGit, tempDir } from "./testing.ts";

/** Needs a Postgres to try it on: CMS_TEST_POSTGRES=postgres://user:password@host/name */
const url = process.env.CMS_TEST_POSTGRES ?? "";
const schemas: string[] = [];
const fresh = () => {
  const schema = `t${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  schemas.push(schema);
  return schema;
};

beforeAll(isolateGit);
afterAll(async () => {
  await cleanup();
  if (!url) return;
  const sql = new Bun.SQL(url, { max: 1 });
  for (const schema of schemas)
    for (const { name } of (await sql.unsafe(
      "SELECT schema_name AS name FROM information_schema.schemata WHERE left(schema_name, 13) = $1",
      [schema],
    )) as { name: string }[])
      await sql.unsafe(`DROP SCHEMA "${name}" CASCADE`);
  await sql.close();
});

/** Everything in a database but what the mirror adds. */
function dump(file: string): unknown {
  const db = new Database(file, { readonly: true });
  try {
    const all = db
      .query<{ name: string; sql: string }, []>(
        "SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_mirror%' ORDER BY name",
      )
      .all();
    return all.map(({ name, sql }) => [
      name,
      sql,
      /^CREATE TABLE/i.test(sql)
        ? db
            .query(`SELECT * FROM "${name}"`)
            .values()
            .map((row) => JSON.stringify(row))
            .sort()
        : [],
    ]);
  } finally {
    db.close();
  }
}

describe.skipIf(!url)("Postgres", () => {
  test("a server without the disk of the one before has everything again", async () => {
    const schema = fresh();
    const [first, second] = [await tempDir(), await tempDir()];
    const cms = join(first, ".cms");
    // From before there was a Postgres: it goes over too.
    const inbox = new FormInbox(join(cms, "forms.db"));
    const message = (id: string) => ({
      id,
      formId: "f1",
      formName: "Contact",
      receivedAt: "2026-01-01T00:00:00Z",
      status: "unread" as const,
      page: "/",
      values: [{ name: "a", label: "A", value: "Ünï “quoted” \\ ' \u0000 😀" }],
    });
    inbox.add(message("m1"));
    const postgres = await Postgres.open(url, first, { schema });
    inbox.add(message("m2"));
    inbox.add(message("m3"));
    inbox.setStatus("m2", "spam");
    inbox.remove("m3");
    const members = new Members(join(cms, "members.db"));
    const ann = (await members.add({
      name: "Ann",
      email: "ann@example.com",
      password: "a long password",
      status: "active",
      confirmed: true,
    }))!;
    const { token } = members.signIn(ann.id);
    const people = new People(join(cms, "people.db"));
    await people.createOwner({ name: "Olga", email: "o@example.com", password: "long enough one" });
    await writeFile(join(cms, "webhooks.json"), '{"a":1}');
    await mkdir(join(cms, "store"));
    await writeFile(join(cms, "store", "abc"), new Uint8Array([0, 1, 255]));
    await postgres.close();
    for (const open of [inbox, members, people]) open.close();

    const again = await Postgres.open(url, second, { schema });
    for (const name of ["forms", "members", "people"])
      expect(dump(join(second, ".cms", `${name}.db`))).toEqual(dump(join(cms, `${name}.db`)));
    expect(await readFile(join(second, ".cms", "webhooks.json"), "utf8")).toBe('{"a":1}');
    expect([...(await readFile(join(second, ".cms", "store", "abc")))]).toEqual([0, 1, 255]);
    const there = new Members(join(second, ".cms", "members.db"));
    expect(there.who(token)?.email).toBe("ann@example.com");
    // A cascade is a change like any other.
    there.remove(ann.id);
    await again.flush();
    const sql = new Bun.SQL(url, { max: 1 });
    expect((await sql.unsafe(`SELECT * FROM "${schema}_members".sessions`)).length).toBe(0);
    await sql.close();
    there.close();
    await again.close();
  }, 60_000);

  test("any run of changes, in any shape of table, ends the same on both sides", async () => {
    const schema = fresh();
    const [first, second] = [await tempDir(), await tempDir()];
    await mkdir(join(first, ".cms"));
    const file = join(first, ".cms", "odd.db");
    const db = new Database(file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run(
      "CREATE TABLE pair (a TEXT, b INTEGER, n REAL, raw BLOB, day date, PRIMARY KEY (a, b)) WITHOUT ROWID",
    );
    db.run('CREATE TABLE "bare one" (v TEXT)');
    const postgres = await Postgres.open(url, first, { schema });
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let i = 0; i < 400; i++) {
      const [a, b] = [`k'"${random(6)}`, random(5)];
      const what = random(6);
      if (what < 3)
        db.query(
          "INSERT INTO pair (a, b, n, raw, day) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = excluded.n, raw = excluded.raw",
        ).run(
          a,
          b,
          random(100) / 7,
          random(2) ? new Uint8Array([random(256), 0]) : null,
          random(2) ? "2026-01-01" : 1_700_000_000_000,
        );
      else if (what === 3) db.query("DELETE FROM pair WHERE a = ?").run(a);
      else if (what === 4) db.query("UPDATE OR IGNORE pair SET b = b + 1 WHERE a = ?").run(a);
      else db.query('INSERT INTO "bare one" VALUES (?)').run(a);
      if (i === 200) db.run("ALTER TABLE pair ADD COLUMN late TEXT DEFAULT 'x'");
      if (i === 300) db.run("CREATE INDEX by_n ON pair (n)");
      if (random(40) === 0) await postgres.flush();
      // Part of what happened, while more goes on happening.
      if (random(40) === 0) void postgres.flush();
    }
    await postgres.close();
    const again = await Postgres.open(url, second, { schema });
    expect(dump(join(second, ".cms", "odd.db"))).toEqual(dump(file));
    await again.close();
    db.close();
  }, 60_000);

  test("whoever starts last has the data, and the one before is told", async () => {
    const schema = fresh();
    const [first, second] = [await tempDir(), await tempDir()];
    const old = await Postgres.open(url, first, { schema });
    const inbox = new FormInbox(join(first, ".cms", "forms.db"));
    const fine = { id: "a", formId: "f", formName: "F", receivedAt: "", status: "read" as const };
    inbox.add({ ...fine, page: "/", values: [] });
    await old.saved();
    const now = await Postgres.open(url, second, { schema });
    inbox.add({ ...fine, id: "late", page: "/", values: [] });
    await expect(old.saved()).rejects.toThrow(TakenOver);
    const there = new FormInbox(join(second, ".cms", "forms.db"));
    expect(there.list({}).map(({ id }) => id)).toEqual(["a"]);
    there.close();
    inbox.close();
    await old.close();
    await now.close();
    // Back in the first folder: what it kept to itself is set aside, not mixed in.
    const back = await Postgres.open(url, first, { schema });
    const mine = new FormInbox(join(first, ".cms", "forms.db"));
    expect(mine.list({}).map(({ id }) => id)).toEqual(["a"]);
    expect(existsSync(join(first, ".cms", "forms.before-postgres"))).toBe(true);
    mine.close();
    await back.close();
    await forgetPostgres(first);
    const db = new Database(join(first, ".cms", "forms.db"), { readonly: true });
    expect(db.query("SELECT name FROM sqlite_master WHERE name LIKE '_mirror%'").all()).toEqual([]);
    db.close();
  }, 60_000);

  test("a server started without what it kept beside the site has it back", async () => {
    const schema = fresh();
    const dir = await tempDir();
    const site = await openSite(dir, { watch: false });
    await site.close();
    const start = async () => {
      const stop = new AbortController();
      let listening!: (url: string) => void;
      const ready = new Promise<string>((done) => {
        listening = done;
      });
      const code = main(["start", dir, "--port", "0"], {
        env: {
          CMS_TOKEN: "owner-token-owner-token",
          CMS_DATABASE_URL: url,
          CMS_DATABASE_SCHEMA: schema,
        },
        stdout: () => {},
        stderr: () => {},
        signal: stop.signal,
        onListening: ({ url }) => listening(url),
      });
      const at = await ready;
      const call = async (path: string, body?: unknown) => {
        const response = await fetch(at + path, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            Authorization: "Bearer owner-token-owner-token",
            "Content-Type": "application/json",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: response.status, body: (await response.json()) as any };
      };
      return { call, stop: () => (stop.abort(), code) };
    };
    const one = await start();
    const hook = await one.call("/_api/webhooks", {
      url: "https://example.com/x",
      events: ["form"],
    });
    expect(hook.status).toBeLessThan(300);
    await one.stop();
    rmSync(join(dir, ".cms"), { recursive: true });
    const two = await start();
    expect(JSON.stringify((await two.call("/_api/webhooks")).body)).toContain(
      "https://example.com/x",
    );
    await two.stop();
  }, 90_000);
});
