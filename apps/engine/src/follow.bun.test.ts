import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { clone, openRepo } from "@pagestead/git";
import { main } from "./cli.ts";
import { Follow, type FollowEvent, gitTokenEnv } from "./follow.ts";
import { saveVersion } from "./save-version.ts";
import { openSite } from "./site.ts";
import { cleanup, isolateGit, startEngine, tempDir, until } from "./testing.ts";

const SLOW = 120_000;
const PAGE = "pages/index.page.html";

beforeAll(isolateGit);
afterAll(cleanup);

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/** A bare remote with one saved site, a server that follows it, and somebody else's clone. */
async function following(options: { webhookSecret?: string; restMs?: number } = {}) {
  const origin = await tempDir("origin");
  await (await openSite(origin, { watch: false })).close();
  const first = openRepo(origin);
  await first.init();
  await first.commit({ message: "Start" });
  const remote = join(await tempDir("remote"), "site.git");
  execFileSync("git", ["clone", "--quiet", "--bare", origin, remote]);
  const work = join(await tempDir("other"), "work");
  await clone(remote, work);
  const dir = join(await tempDir("server"), "site");
  await clone(remote, dir);

  const events: FollowEvent[] = [];
  const run = await startEngine(dir);
  const follow = new Follow(run.site, { ...options, onEvent: (event) => events.push(event) });

  const heading = async (folder: string, text: string) => {
    const file = join(folder, PAGE);
    const html = await readFile(file, "utf8");
    await writeFile(file, html.replace(/(<h1[^>]*>)[^<]*/, `$1${text}`));
  };
  return {
    ...run,
    follow,
    events,
    remote,
    async push(text: string) {
      git(work, "pull", "--quiet");
      await heading(work, text);
      git(work, "commit", "--quiet", "-am", text);
      git(work, "push", "--quiet");
    },
    async edit(text: string) {
      const h1 = Object.values(run.site.doc.nodes).find((node) => node.tag === "h1")!;
      await run.command("node.setText", { id: h1.id, text });
    },
    published: () => git(remote, "show", `HEAD:${PAGE}`),
    shown: async () => (await fetch(`${run.url}/`)).text(),
  };
}

test(
  "what is pushed appears on the site, and what is saved on the site is pushed",
  async () => {
    const it = await following();
    await it.push("From the repo");
    await it.follow.check();
    expect(await it.shown()).toContain("From the repo");
    expect(it.events.map((event) => event.event)).toEqual(["updated"]);

    await it.edit("From the server");
    // Work in progress is left alone while there is no hurry.
    await it.follow.check();
    expect(it.published()).toContain("From the repo");
    await it.follow.check(true);
    expect(it.published()).toContain("From the server");
    expect(it.events.slice(1).map((event) => event.event)).toEqual(["saved", "pushed"]);
    // Nothing new: nothing is said and nothing is made.
    await it.follow.check(true);
    expect(it.events).toHaveLength(3);
  },
  SLOW,
);

test(
  "changes in different places are combined; a clash is left for somebody to settle",
  async () => {
    const it = await following();
    await it.push("Theirs");
    await it.edit("Mine");
    await it.follow.check(true);
    await it.follow.check(true);
    // Said once, and neither side has lost anything.
    expect(it.events.filter((event) => event.event === "conflict")).toEqual([
      { event: "conflict", files: [PAGE] },
    ]);
    expect(await it.shown()).toContain("Mine");
    expect(it.published()).toContain("Theirs");

    const settled = await it.api("/_api/git/pull/resolve", {
      method: "POST",
      body: JSON.stringify({ keep: "mine" }),
    });
    expect(settled.status).toBe(200);
    await it.follow.check(true);
    expect(it.published()).toContain("Mine");
  },
  SLOW,
);

test(
  "work that has come to rest is saved by itself",
  async () => {
    const it = await following({ restMs: 0 });
    await it.edit("Left alone");
    await it.follow.check();
    expect(it.published()).toContain("Left alone");
  },
  SLOW,
);

test("a call from the Git host has to be signed", async () => {
  const dir = await tempDir("hook");
  const site = await openSite(await tempDir("hooked"), { watch: false });
  const follow = new Follow(site, { webhookSecret: "s3cret" });
  let looked = 0;
  follow.check = async () => {
    looked++;
  };
  const run = await startEngine(dir, { engine: { follow } });
  const body = '{"ref":"refs/heads/main"}';
  const call = (headers: Record<string, string>) =>
    fetch(`${run.url}/_hooks/git`, { method: "POST", body, headers });
  const sign = (secret: string) =>
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  expect((await call({})).status).toBe(401);
  expect((await call({ "X-Hub-Signature-256": sign("wrong") })).status).toBe(401);
  expect((await call({ "X-Gitlab-Token": "wrong" })).status).toBe(401);
  expect(looked).toBe(0);
  expect((await call({ "X-Hub-Signature-256": sign("s3cret") })).status).toBe(202);
  expect((await call({ "X-Gitlab-Token": "s3cret" })).status).toBe(202);
  expect(looked).toBe(2);
  await site.close();

  // Without a secret there is nothing to call.
  const open = await startEngine(await tempDir("no hook"));
  expect((await fetch(`${open.url}/_hooks/git`, { method: "POST", body })).status).toBe(404);
});

test("the token goes to the repo's own host only, and never over plain HTTP", async () => {
  expect(() => gitTokenEnv("http://git.example/a.git", "t")).toThrow("HTTPS");
  const env = gitTokenEnv("https://git.example/a/b.git", "t0ken");
  expect(env.GIT_CONFIG_KEY_0).toBe("http.https://git.example/.extraHeader");

  const seen: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization);
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  const ask = (origin: string) =>
    clone(`http://127.0.0.1:${port}/a.git`, join(process.env.TEMP ?? "/tmp", `cms-none-${port}`), {
      env: { ...env, GIT_CONFIG_KEY_0: `http.${origin}/.extraHeader` },
    }).catch(() => undefined);
  await ask("https://git.example");
  expect(seen.every((value) => value === undefined)).toBe(true);
  await ask(`http://127.0.0.1:${port}`);
  expect(seen.at(-1)).toBe(`Basic ${Buffer.from("x-access-token:t0ken").toString("base64")}`);
  await new Promise((done) => server.close(done));
});

test(
  "`pagestead start --repo` clones into an empty folder, and starts a site in an empty repo",
  async () => {
    const remote = join(await tempDir("empty remote"), "site.git");
    execFileSync("git", ["init", "--quiet", "--bare", remote]);
    const dir = join(await tempDir("fresh"), "site");
    const stop = new AbortController();
    let output = "";
    let url = "";
    const done = main(["start", "--repo", remote, "--port", "0"], {
      env: { CMS_TOKEN: "owner-token-for-tests", CMS_GIT_DIR: dir },
      stdout: (text) => {
        output += text;
      },
      stderr: () => {},
      signal: stop.signal,
      onListening: (info) => {
        url = info.url;
      },
    });
    await until(() => url !== "", 30_000);
    expect((await fetch(`${url}/`)).status).toBe(200);
    const saved = await fetch(`${url}/_api/git/commit`, {
      method: "POST",
      headers: { Authorization: "Bearer owner-token-for-tests" },
      body: "{}",
    });
    expect(saved.status).toBe(200);
    await until(() => output.includes('"event":"pushed"'), 30_000);
    expect(git(remote, "log", "--oneline", "--all")).not.toBe("");
    stop.abort();
    expect(await done).toBe(0);
  },
  SLOW,
);

test(
  "a site that asks for it keeps its finished pages on a branch, made from saved versions only",
  async () => {
    const server = await following({ restMs: 0 });
    const branch = (path: string) => git(server.remote, "show", `published:${path}`);
    await server.command("site.update", { set: { staticBranch: "published" } });
    await server.command("redirect.set", { from: "/old", to: "/" });
    await server.edit("First");
    await server.follow.check(true);
    expect(server.events.map(({ event }) => event)).toEqual(["saved", "pushed", "static"]);
    expect(branch("index.html")).toContain("First");
    expect(JSON.parse(branch("vercel.json")).redirects).toEqual([
      { source: "/old", destination: "/", permanent: true },
    ]);
    expect(branch("netlify.toml")).toContain('from = "/old"');

    // Nothing new: nothing built, nothing pushed.
    await server.follow.check(true);
    expect(server.events).toHaveLength(3);

    // Somebody else's push reaches the static hosts through the server.
    await server.push("Pushed");
    await server.follow.check(true);
    expect(branch("index.html")).toContain("Pushed");
    expect(git(server.remote, "rev-list", "--count", "published")).toBe("2");
    await server.follow.stop();
  },
  SLOW,
);

test(
  "versions saved at the same moment wait for each other",
  async () => {
    const site = await openSite(await tempDir("saves"), { watch: false });
    try {
      const saved = await Promise.all([saveVersion(site), saveVersion(site), saveVersion(site)]);
      expect(saved.filter(Boolean)).toHaveLength(1);
      expect((await site.repo.status()).clean).toBe(true);
    } finally {
      await site.close();
    }
  },
  SLOW,
);
