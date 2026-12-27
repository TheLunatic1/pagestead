import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { deviceOf, isBot, Stats } from "./stats.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const visit = { path: "/", ip: "1.2.3.4", userAgent: CHROME, host: "me.example" };

test("counts people once a day, where they come from, and nothing that names them", async () => {
  const file = join(await tempDir("stats"), "stats.db");
  let now = Date.parse("2026-03-01T10:00:00Z");
  let stats = new Stats(file, () => now);
  stats.count({ ...visit, referer: "https://www.search.example/?q=me" });
  stats.count({ ...visit, path: "/about", referer: "https://me.example/" });
  stats.count({ ...visit, ip: "5.6.7.8", userAgent: IPHONE, campaign: "newsletter" });
  stats.count({ ...visit, userAgent: "Googlebot/2.1 (+http://www.google.com/bot.html)" });
  stats.count({ ...visit, path: "/old", missing: true });
  stats.form("Contact");
  // A restart on the same day knows them still.
  stats.close();
  stats = new Stats(file, () => now);
  stats.count({ ...visit, path: "/about", referer: "https://me.example/" });
  const view = stats.view(7);
  expect(view.days).toHaveLength(7);
  expect(view.days.at(-1)).toEqual({ day: "2026-03-01", visitors: 2, views: 4 });
  expect(view.pages).toEqual([
    { name: "/", count: 2 },
    { name: "/about", count: 2 },
  ]);
  expect(view.sources).toEqual([
    { name: "newsletter", count: 1 },
    { name: "search.example", count: 1 },
  ]);
  expect(view.devices).toEqual([
    { name: "computer", count: 1 },
    { name: "phone", count: 1 },
  ]);
  expect(view.missing).toEqual([{ name: "/old", count: 1 }]);
  expect(view.forms).toEqual([{ name: "Contact", count: 1 }]);
  now += 86_400_000;
  stats.count(visit);
  expect(stats.view(2).days.map(({ visitors }) => visitors)).toEqual([2, 1]);
  stats.close();
  const db = new Database(file);
  expect(db.query("SELECT * FROM today").all()).toHaveLength(1);
  expect(JSON.stringify(db.query("SELECT * FROM sums").all())).not.toContain("1.2.3.4");
  db.close();
});

test("a flood of made-up addresses stays small", async () => {
  const stats = new Stats(join(await tempDir("stats"), "stats.db"));
  for (let i = 0; i < 1500; i++) stats.count({ ...visit, path: `/x${i}`, missing: true });
  stats.view(1);
  stats.count({ ...visit, path: "/another", missing: true });
  expect(stats.view(1).missing.find(({ name }) => name === "…")?.count).toBe(501);
  stats.close();
});

test("tells devices and programs apart", () => {
  expect([CHROME, IPHONE, "Mozilla/5.0 (iPad; CPU OS 17)"].map(deviceOf)).toEqual([
    "computer",
    "phone",
    "tablet",
  ]);
  expect([isBot(CHROME), isBot("curl/8.4.0"), isBot("")]).toEqual([false, true, true]);
});

test("a visitor is counted by the public server; the people of the site and files are not", async () => {
  const stats = new Stats(join(await tempDir("stats"), "stats.db"));
  const run = await startEngine(await tempDir("site"), {
    engine: { stats, sandboxPreview: false },
  });
  const get = (path: string, headers = {}) =>
    fetch(`${run.url}${path}`, { headers: { "User-Agent": CHROME, ...headers } });
  await get("/?utm_source=card");
  await get("/nothing-here");
  await get("/robots.txt");
  await get("/", { "Sec-Purpose": "prefetch" });
  await get("/", { Cookie: "cms_session=x" });
  const answer = await run.api("/_api/stats?days=1");
  expect(answer.status).toBe(200);
  const view = await answer.json();
  expect(view.days[0]).toMatchObject({ visitors: 1, views: 1 });
  expect(view.sources).toEqual([{ name: "card", count: 1 }]);
  expect(view.missing).toEqual([{ name: "/nothing-here", count: 1 }]);
  expect((await fetch(`${run.url}/_api/stats`)).status).toBe(401);
  stats.close();
});
