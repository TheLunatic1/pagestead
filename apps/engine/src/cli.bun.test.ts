import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { openRepo } from "@pagestead/git";
import { main } from "./cli.ts";
import { openSite } from "./site.ts";
import { cleanup, isolateGit, tempDir, until } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

interface Run {
  code: Promise<number>;
  out: () => string;
  err: () => string;
  listening: Promise<{ url: string; token: string; studioUrl?: string }>;
  stop: () => void;
  stdin: PassThrough;
}

function run(argv: string[], env: Record<string, string | undefined> = {}): Run {
  let out = "";
  let err = "";
  const abort = new AbortController();
  const stdin = new PassThrough();
  let ready!: (info: { url: string; token: string; studioUrl?: string }) => void;
  const listening = new Promise<{ url: string; token: string; studioUrl?: string }>((done) => {
    ready = done;
  });
  const code = main(argv, {
    env: { CMS_TOKEN: "owner-token", ...env },
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    signal: abort.signal,
    stdin,
    onListening: ready,
  });
  return { code, out: () => out, err: () => err, listening, stop: () => abort.abort(), stdin };
}

async function starter(): Promise<string> {
  const dir = await tempDir();
  const site = await openSite(dir, { watch: false });
  await site.close();
  return dir;
}

test("pagestead start refuses to listen beyond this machine without knowing its host names", async () => {
  const dir = await starter();
  for (const host of ["0.0.0.0", "::", "192.168.1.20"]) {
    const refused = run(["start", dir, "--port", "0", "--host", host]);
    expect(await refused.code).toBe(2);
    expect(refused.err()).toContain("--allow-host");
    expect(refused.err()).toContain("CMS_ALLOWED_HOSTS");
  }
  // Nothing was opened: the folder is not locked.
  expect(await readdir(join(dir, ".cms"))).not.toContain("engine.lock");

  for (const how of [
    { argv: ["--allow-host", "example.com"], env: {} },
    { argv: [], env: { CMS_ALLOWED_HOSTS: "example.com, www.example.com" } },
  ]) {
    const server = run(["start", dir, "--port", "0", "--host", "0.0.0.0", ...how.argv], how.env);
    const { url } = await server.listening;
    const port = new URL(url).port;
    const named = await fetch(`${url}/`, { headers: { Host: `example.com:${port}` } });
    expect(named.status).toBe(200);
    expect(named.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    await named.arrayBuffer();
    expect((await fetch(`${url}/`, { headers: { Host: "other.example" } })).status).toBe(403);
    server.stop();
    expect(await server.code).toBe(0);
  }
});

test("pagestead start: health, request log lines, no Studio, dynamic pages named, graceful stop", async () => {
  const dir = await starter();
  const site = await openSite(dir, { watch: false });
  site.server.execute(
    { actor: { kind: "user", id: "t", name: "T" }, permissions: "*" },
    "page.create",
    { path: "/blog/[slug]", title: "Post" },
  );
  await site.close();

  const server = run(["start", dir, "--port", "0"]);
  const { url, studioUrl } = await server.listening;
  expect(studioUrl).toBeUndefined();
  expect(server.err()).toContain("1 dynamic page is not published: /blog/[slug]");
  expect(server.err()).toContain("collection");

  const port = new URL(url).port;
  expect(await main(["health", "--port", port], { stdout: () => {}, stderr: () => {} })).toBe(0);
  expect(await main(["health"], { env: { PORT: port }, stdout: () => {}, stderr: () => {} })).toBe(
    0,
  );
  expect((await fetch(`${url}/_studio/`)).status).toBe(404);
  expect((await fetch(`${url}/blog/x`)).status).toBe(404);
  expect((await fetch(`${url}/`)).status).toBe(200);

  const lines = server
    .out()
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(lines.map((line) => [line.method, line.path, line.status])).toEqual([
    ["GET", "/_health", 200],
    ["GET", "/_health", 200],
    ["GET", "/_studio/", 404],
    ["GET", "/blog/x", 404],
    ["GET", "/", 200],
  ]);
  expect(server.out()).not.toContain("owner-token");

  server.stop();
  expect(await server.code).toBe(0);
  expect(server.out()).toContain('"event":"stopping"');
  // Stopped means stopped: the port is closed and the folder can be opened again.
  expect(await main(["health", "--port", port], { stdout: () => {}, stderr: () => {} })).toBe(1);
  expect(await readdir(join(dir, ".cms"))).not.toContain("engine.lock");
});

test("--exit-on-stdin-close: the Engine stops when its parent's end of the pipe is closed", async () => {
  const dir = await tempDir();
  const quiet = run(["dev", dir, "--port", "0"]);
  await quiet.listening;
  // Without the flag, standard input ending means nothing.
  quiet.stdin.end();
  await new Promise((done) => setTimeout(done, 150));
  expect((await fetch(`${(await quiet.listening).url}/_health`)).status).toBe(200);
  quiet.stop();
  expect(await quiet.code).toBe(0);

  const child = run(["dev", dir, "--port", "0", "--exit-on-stdin-close"]);
  const { url } = await child.listening;
  expect((await fetch(`${url}/_health`)).status).toBe(200);
  child.stdin.end();
  expect(await child.code).toBe(0);
  expect(await readdir(join(dir, ".cms"))).not.toContain("engine.lock");
});

test("--exit-on-stdin-close in a real process: closing the pipe, and killing nothing, ends it cleanly", async () => {
  const dir = await tempDir();
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "main.ts"),
      "dev",
      dir,
      "--port",
      "0",
      "--exit-on-stdin-close",
    ],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CMS_TOKEN: "owner-token" },
    },
  );
  let output = "";
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  const url = await (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`the Engine exited early:\n${output}`);
      output += decoder.decode(value);
      const match = /Site\s+(http:\/\/127\.0\.0\.1:\d+)\//.exec(output);
      if (match) return match[1]!;
    }
  })();
  reader.releaseLock();
  expect((await fetch(`${url}/_health`)).status).toBe(200);
  const ticket = await fetch(`${url}/_auth/ticket`, {
    method: "POST",
    headers: { Authorization: "Bearer owner-token" },
  });
  expect(ticket.status).toBe(200);

  const started = performance.now();
  child.stdin.end();
  expect(await child.exited).toBe(0);
  expect(performance.now() - started).toBeLessThan(5000);
  expect(await readdir(join(dir, ".cms"))).not.toContain("engine.lock");
  await expect(fetch(`${url}/_health`)).rejects.toThrow();
}, 30_000);

test("pagestead clone: a site repo into a new folder, with clear failures", async () => {
  // A site with one saved version, pushed to a bare repo that stands in for a host.
  const source = await starter();
  const repo = openRepo(source);
  await repo.init();
  await repo.commit({ message: "First version" });
  const remoteDir = join(await tempDir("remote"), "my-site.git");
  const bare = Bun.spawnSync(["git", "init", "--bare", "--initial-branch=main", remoteDir]);
  expect(bare.exitCode).toBe(0);
  const url = `file:///${remoteDir.replaceAll("\\", "/").replace(/^\//, "")}`;
  await repo.setRemote("origin", url);
  await repo.push({ setUpstream: true });

  const parent = await tempDir("clones");
  const target = join(parent, "copy");
  const ok = run(["clone", url, target]);
  expect(await ok.code).toBe(0);
  expect(ok.out()).toContain(`Cloned into ${target}`);
  expect(await readFile(join(target, "pages/index.page.html"), "utf8")).toBe(
    await readFile(join(source, "pages/index.page.html"), "utf8"),
  );
  expect((await stat(join(target, ".git"))).isDirectory()).toBe(true);
  // The clone is a site the Engine opens as it is.
  expect(await main(["check", target], { stdout: () => {}, stderr: () => {} })).toBe(0);

  // Not into a folder that has something in it.
  const again = run(["clone", url, target]);
  expect(await again.code).toBe(1);
  expect(again.err()).toContain("not empty");
  // A repo that does not exist: one line, exit 1, and no folder left behind.
  const missing = run(["clone", `${url}-nope`, join(parent, "missing")]);
  expect(await missing.code).toBe(1);
  expect(missing.err().trim().length).toBeGreaterThan(0);
  expect(await readdir(parent)).toEqual(["copy"]);
  // A transport that runs a program is refused before git is started.
  const hostile = run(["clone", "ext::sh -c id", join(parent, "x")]);
  expect(await hostile.code).toBe(1);
  expect(await readdir(parent)).toEqual(["copy"]);
  expect(await run(["clone"]).code).toBe(2);
}, 60_000);

test("the working copy note is printed at start, as a note", async () => {
  const dir = await starter();
  await Bun.write(join(dir, ".cms", "site.db"), "not a database");
  const server = run(["start", dir, "--port", "0"]);
  await server.listening;
  expect(server.err()).toContain("note: The working copy in .cms/site.db could not be used");
  expect(server.err()).not.toContain("problem:");
  server.stop();
  expect(await server.code).toBe(0);
  await until(async () => !(await readdir(join(dir, ".cms"))).includes("engine.lock"));
});
