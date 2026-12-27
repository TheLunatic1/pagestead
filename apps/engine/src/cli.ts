import { writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { CommandError } from "@pagestead/commands";
import { contentTypes, siteUrl } from "@pagestead/doc";
import { clone, GitError, openRepo } from "@pagestead/git";
import { serveStdio } from "@pagestead/mcp";
import pkg from "../package.json" with { type: "json" };
import { AgentKeys } from "./agents.ts";
import { AiSettings } from "./ai-settings.ts";
import { mcpHostFor, serveEngine } from "./app.ts";
import { bundledAssets } from "./assets.ts";
import { authFromEnv, type EnginePrincipal } from "./auth.ts";
import { Automations } from "./automations.ts";
import {
  type BuildTarget,
  build,
  dynamicPagesWarning,
  type HostConfig,
  type ServerArch,
} from "./build/index.ts";
import { siteBase } from "./build/sitemap.ts";
import { ComponentHost } from "./components/index.ts";
import { Drafts } from "./drafts.ts";
import { Follow, gitTokenEnv } from "./follow.ts";
import { FormInbox } from "./form-inbox.ts";
import { Functions, functionEnv } from "./functions/index.ts";
import { findLocalAgents, LocalAgents } from "./local-agents.ts";
import { mailFromEnv } from "./mail.ts";
import { Members } from "./members.ts";
import { Newsletter } from "./newsletter.ts";
import { installPackages } from "./packages.ts";
import { People } from "./people.ts";
import { forgetPostgres, Postgres } from "./postgres.ts";
import { dynamicPages } from "./preview.ts";
import { loadSite, openSite, type Problem } from "./site.ts";
import { Stats } from "./stats.ts";
import { Store } from "./store.ts";
import { Webhooks } from "./webhooks.ts";

export const VERSION: string = pkg.version;

const HELP = `pagestead ${VERSION} - build, edit and serve a site that lives in a Git repo

Usage
  pagestead dev [dir]                 Open the site (creating a starter in an empty folder),
                                      serve it with the Studio, and print the Studio link.
  pagestead start [dir]               Serve an existing site for production, without a starter.
                                      The API and MCP stay available behind the token. With
                                      --studio the Studio is there too, for people with accounts.
  pagestead build [dir] --target static|server|vercel|react --out <dir>
                                      Write deployable output. "server" is a folder that
                                      builds into a Docker image (see the DEPLOY.md in it).
  pagestead check [dir]               Read and validate the site files. Exits 1 and prints
                                      file:line problems when something is wrong (for CI).
  pagestead mcp [dir]                 Serve the site to an AI agent over stdio (MCP).
  pagestead run <command> [dir] --input '<json>'
                                      Run one command, e.g. pagestead run page.create --input '{"path":"/about"}'
  pagestead types [dir] --out <file>  Write TypeScript types for the site's collections, for a program
                                      that reads its content (without --out they are printed).
  pagestead init [dir]                Create a starter site and exit.
  pagestead clone <url> [dir]         Clone a site's Git repo (dir defaults to the repo's name).
  pagestead health                    Ask the Engine on this machine whether it is up; exits 0
                                      or 1. For container health checks.

Options
  --port <n>          Port for dev and start (default 4321; 0 picks a free one)
  --host <name>       Address to listen on (default 127.0.0.1, this machine only)
                      Any other address, such as 0.0.0.0, also needs --allow-host.
  --allow-host <name> Extra host name the server answers to (repeatable), e.g. your domain
  --studio            Let start serve the Studio at /_studio/. People sign in with an
                      account; the first one is made there with the owner token.
  --repo <url>        Let start follow a Git repo: cloned into the folder when it is empty,
                      then kept in step both ways. What is pushed appears on the site,
                      and versions saved on the site are pushed.
  --trust-proxy       Believe X-Forwarded-Proto and X-Forwarded-For. Only when the server
                      can be reached through your reverse proxy alone.
  --drafts-only       Let mcp change only drafts of the site, which a person puts on it
  --exit-on-stdin-close
                      Stop when standard input ends, for a program that runs cms as a
                      child and must not leave it behind.
  --arch x64|arm64    Processor of the server, for build --target server (default x64)
  --engine <file>     The Linux cms executable to put in a server build
  --site-url <url>    Public address of the site, for sitemap.xml (build; start uses the
                      address of each request when this is not given)
  --with <list>       Also write host files next to a static build:
                      netlify,render,vercel,cloudflare,aws
  --force             Let build empty an output folder it did not create
  -h, --help          Show this help
  -v, --version       Show the version

Environment
  CMS_TOKEN            Owner token (otherwise a new one is made and printed at each start)
  CMS_READONLY_TOKEN   Optional token that may read but not change
  CMS_AGENT_TOKEN      Optional token for an agent: design and content, no publishing
  CMS_ALLOWED_HOSTS    Comma-separated extra host names (same as --allow-host)
  CMS_TRUST_PROXY      Set to 1 for --trust-proxy
  CMS_STUDIO           Set to 1 for --studio
  CMS_GIT_URL          Same as --repo
  CMS_GIT_BRANCH       Branch to clone, when it is not the repo's default
  CMS_GIT_TOKEN        Access token for the repo (HTTPS), allowed to read and write contents
  CMS_GIT_WEBHOOK_SECRET  Secret of a webhook to /_hooks/git, so a push shows at once
                       (without one the repo is looked at every minute)
  CMS_SITE_URL         Same as --site-url
  CMS_SMTP_URL         Mail server, smtps://user:password@host:465, to email people about
                       messages sent with the site's forms
  CMS_MAIL_FROM        The address that mail is from
  CMS_DATABASE_URL     A Postgres database, postgres://user:password@host/name, to keep what
                       start keeps in .cms/ (accounts, messages, orders, members), for a host
                       without a disk of its own. The site itself belongs in Git: --repo
  CMS_DATABASE_SCHEMA  What its schemas are called, when sites share one (default pagestead)
  CMS_ALLOW_PRIVATE_HOOKS  Set to 1 to let webhooks call addresses inside this network
  CMS_BROWSER          Path of the Chrome, Edge or Chromium that agents look at pages with,
                       when it is not where it usually is
  CMS_AI_KEY           Key of the AI provider for the assistant in the Studio. With this,
                       CMS_AI_PROVIDER or CMS_AI_URL set, the Studio cannot change them.
  CMS_AI_PROVIDER      anthropic, openai, gemini, openrouter, ollama, lmstudio or custom
  CMS_AI_MODEL         The model, when it is not the provider's usual one
  CMS_AI_URL           Address of the AI server, for custom or a local one on another port
  PORT                 Port, when --port is not given
`;

const VALUE_FLAGS = new Set([
  "port",
  "host",
  "allow-host",
  "site-url",
  "with",
  "target",
  "out",
  "input",
  "arch",
  "engine",
  "repo",
]);
const BOOLEAN_FLAGS = new Set([
  "force",
  "help",
  "version",
  "trust-proxy",
  "studio",
  "exit-on-stdin-close",
  "drafts-only",
]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

interface Args {
  positional: string[];
  flags: Map<string, string[]>;
}

class UsageError extends Error {}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  const add = (name: string, value: string) => flags.set(name, [...(flags.get(name) ?? []), value]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-h") add("help", "true");
    else if (arg === "-v") add("version", "true");
    else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (BOOLEAN_FLAGS.has(name)) add(name, "true");
      else if (!VALUE_FLAGS.has(name)) throw new UsageError(`unknown option --${name}`);
      else if (eq !== -1) add(name, arg.slice(eq + 1));
      else {
        const value = argv[++i];
        if (value === undefined) throw new UsageError(`--${name} needs a value`);
        add(name, value);
      }
    } else positional.push(arg);
  }
  return { positional, flags };
}

export interface MainOptions {
  env?: Record<string, string | undefined>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  /** Stops `dev` and `start` (besides Ctrl+C). */
  signal?: AbortSignal;
  /** Standard input, watched by `--exit-on-stdin-close`. Default `process.stdin`. */
  stdin?: NodeJS.ReadableStream;
  /** Called once `dev` or `start` is listening. */
  onListening?: (info: { url: string; token: string; studioUrl?: string }) => void;
}

function formatProblem(problem: Problem): string {
  const where = problem.file ? `${problem.file}:${problem.line ?? 1}: ` : "";
  return `${where}${problem.message}`;
}

/** The command-line tool. Returns the process exit code. */
export async function main(argv: string[], options: MainOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const out = options.stdout ?? ((text: string) => void process.stdout.write(text));
  const err = options.stderr ?? ((text: string) => void process.stderr.write(text));

  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    err(`${(error as Error).message}\nRun \`pagestead --help\` for usage.\n`);
    return 2;
  }
  const flag = (name: string) => args.flags.get(name)?.at(-1);
  const [command, ...rest] = args.positional;

  if (args.flags.has("version")) {
    out(`${VERSION}\n`);
    return 0;
  }
  if (args.flags.has("help") || command === undefined || command === "help") {
    out(HELP);
    return command === undefined && !args.flags.has("help") ? 2 : 0;
  }

  try {
    switch (command) {
      case "dev":
      case "start": {
        const dev = command === "dev";
        // In a container the clone lives on a volume, not where the image has its own copy.
        const kept = !dev && (flag("repo") || env.CMS_GIT_URL) ? env.CMS_GIT_DIR : undefined;
        const dir = resolve(kept || (rest[0] ?? "."));
        const port = Number(flag("port") ?? env.PORT ?? 4321);
        if (!Number.isInteger(port) || port < 0 || port > 65535)
          throw new UsageError("--port must be a number from 0 to 65535");
        const hostname = flag("host") ?? "127.0.0.1";
        const auth = authFromEnv(env, { allowedHosts: args.flags.get("allow-host") });
        // Loopback names are always answered to, so a server that listens only there
        // needs no list. One that listens wider is reached under a name that has to be
        // given: without it every request would be refused as a possible DNS rebinding,
        // and "allow any host" must be a decision ("*"), not what happens by default.
        if (!LOOPBACK_HOSTS.has(hostname) && !auth.hasAllowedHosts)
          throw new UsageError(
            `--host ${hostname} makes the server reachable from other machines, so it must be told ` +
              "which host names it answers to: add --allow-host <name> (repeatable) or set " +
              "CMS_ALLOWED_HOSTS, e.g. --allow-host example.com",
          );
        const trustProxy =
          args.flags.has("trust-proxy") || /^(1|true|yes)$/i.test(env.CMS_TRUST_PROXY ?? "");
        const studio =
          dev || args.flags.has("studio") || /^(1|true|yes)$/i.test(env.CMS_STUDIO ?? "");
        const gitUrl = dev ? undefined : flag("repo") || env.CMS_GIT_URL || undefined;
        const gitEnv =
          gitUrl && env.CMS_GIT_TOKEN ? gitTokenEnv(gitUrl, env.CMS_GIT_TOKEN) : undefined;
        if (gitUrl && !(await openRepo(dir).isRepo())) {
          out(`Cloning ${gitUrl.replace(/\/\/[^/@]*@/, "//")} into ${dir}\n`);
          await clone(gitUrl, dir, { env: gitEnv, branch: env.CMS_GIT_BRANCH || undefined });
        }
        const databaseUrl = dev ? undefined : env.CMS_DATABASE_URL;
        if (!databaseUrl) await forgetPostgres(dir);
        const postgres = databaseUrl
          ? await Postgres.open(databaseUrl, dir, {
              schema: env.CMS_DATABASE_SCHEMA || undefined,
              log: (postgres) =>
                out(`${JSON.stringify({ time: new Date().toISOString(), postgres })}\n`),
            })
          : undefined;
        // Visitors never see the site without them; on somebody's own computer it opens
        // first and gets them meanwhile.
        if (!dev) {
          const { problem } = await installPackages(dir);
          if (problem !== undefined) err(`npm packages could not be installed: ${problem}\n`);
        }
        const site = await openSite(dir, {
          // A repo with nothing in it yet gets the starter, and is where it is pushed.
          scaffold:
            dev || (gitUrl !== undefined && (await openRepo(dir).log({ limit: 1 })).length === 0),
          gitEnv,
        });
        const functions = new Functions(site, {
          sendMail: mailFromEnv(env),
          // A server that was deployed with its code runs it; a clone somebody opens does not.
          trusted: !dev,
          env: functionEnv(env),
        });
        const allowPrivate = /^(1|true|yes)$/i.test(env.CMS_ALLOW_PRIVATE_HOOKS ?? "");
        const webhooks = new Webhooks(site, join(site.dir, ".cms", "webhooks.json"), {
          allowPrivate,
          onEvent: (event, data) => {
            functions.event(event, data);
            automations?.event(event, data);
          },
        });
        const follow =
          gitUrl === undefined
            ? undefined
            : new Follow(site, {
                webhookSecret: env.CMS_GIT_WEBHOOK_SECRET,
                onEvent: (event) => {
                  out(`${JSON.stringify({ time: new Date().toISOString(), git: event })}\n`);
                  if (event.event === "pushed") webhooks.send("publish", {});
                  if (event.event === "updated")
                    void installPackages(dir).then(() => functions.trust("the Git repo"));
                },
              });
        const people = new People(join(site.dir, ".cms", "people.db"));
        const inbox = new FormInbox(join(site.dir, ".cms", "forms.db"));
        // Whoever builds the site is not a visitor of it.
        const members = dev ? undefined : new Members(join(site.dir, ".cms", "members.db"));
        const newsletter = dev
          ? undefined
          : new Newsletter(join(site.dir, ".cms", "newsletter.db"), {
              site,
              sendMail: mailFromEnv(env),
              homeOf: () => siteBase(flag("site-url") ?? env.CMS_SITE_URL) ?? siteUrl(site.doc),
            });
        // Only the public server acts: a copy on somebody's computer would do it all twice.
        const automations = dev
          ? undefined
          : new Automations(site, join(site.dir, ".cms", "automations.db"), {
              members,
              newsletter,
              sendMail: mailFromEnv(env),
              allowPrivate,
            });
        const store = dev
          ? undefined
          : new Store(join(site.dir, ".cms"), {
              site,
              env,
              sendMail: mailFromEnv(env),
              homeOf: () => siteBase(flag("site-url") ?? env.CMS_SITE_URL) ?? siteUrl(site.doc),
              onOrder: (order) => webhooks.send("order", { order }),
            });
        const stats = dev ? undefined : new Stats(join(site.dir, ".cms", "stats.db"));
        const ai = new AiSettings(join(site.dir, ".cms", "ai.json"), env);
        const engine = serveEngine({
          sites: [site],
          auth,
          people,
          inbox,
          ...(stats ? { stats } : {}),
          ...(members ? { members } : {}),
          ...(newsletter ? { newsletter } : {}),
          ...(automations ? { automations } : {}),
          ...(store ? { store } : {}),
          webhooks,
          functions,
          ai,
          // They are the programs of whoever sits here, so only for them.
          localAgents:
            dev && LOOPBACK_HOSTS.has(hostname)
              ? new LocalAgents(findLocalAgents(undefined, env))
              : undefined,
          drafts: new Drafts(site, { gitEnv }),
          agents: new AgentKeys(join(site.dir, ".cms", "agents.json")),
          sendMail: mailFromEnv(env),
          follow,
          ...(postgres ? { saved: () => postgres.saved() } : {}),
          version: VERSION,
          studio,
          studioAssets: studio ? bundledAssets("studio", env.CMS_STUDIO_DIR) : undefined,
          canvasAssets: studio ? bundledAssets("canvas", env.CMS_CANVAS_DIR) : undefined,
          sandboxPreview: dev,
          trustProxy,
          siteUrl: flag("site-url") ?? env.CMS_SITE_URL,
          // A deployment's log is read by programs; a person running `dev` wants quiet.
          requestLog: dev ? undefined : (line) => out(`${line}\n`),
          hostname,
          port,
        });
        const studioUrl = dev
          ? `${engine.url}/_auth/open?ticket=${auth.createTicket()}`
          : undefined;
        out(`\n  ${site.name}  (${site.dir})\n\n`);
        out(`  Site     ${engine.url}/\n`);
        if (studioUrl) out(`  Studio   ${studioUrl}   (one-time sign-in link)\n`);
        else if (studio) out(`  Studio   ${engine.url}/_studio/\n`);
        out(`  API      ${engine.url}/_api   MCP  ${engine.url}/_mcp\n`);
        // A token the person supplied is theirs to keep; never echo it back.
        if (!env.CMS_TOKEN) out(`  Token    ${auth.ownerToken}\n`);
        for (const problem of site.problems)
          err(`  ${problem.kind === "info" ? "note" : "problem"}: ${formatProblem(problem)}\n`);
        const dynamic = dynamicPages(site.doc);
        if (dynamic.length > 0) err(`  warning: ${dynamicPagesWarning(dynamic)}\n`);
        out("\n  Press Ctrl+C to stop.\n\n");
        follow?.start();
        options.onListening?.({ url: engine.url, token: auth.ownerToken, studioUrl });

        const stdin: NodeJS.ReadableStream = options.stdin ?? process.stdin;
        const watchStdin = args.flags.has("exit-on-stdin-close");
        let stop: () => void = () => {};
        const reason = await new Promise<string>((done) => {
          stop = () => done("stdin closed");
          const signalled = (name: string) => () => done(name);
          process.once("SIGINT", signalled("SIGINT"));
          process.once("SIGTERM", signalled("SIGTERM"));
          options.signal?.addEventListener("abort", () => done("stopped"), { once: true });
          if (options.signal?.aborted) done("stopped");
          if (watchStdin) {
            // The parent holds the other end of this pipe and never writes to it. It
            // ends when the parent closes it or dies, however it dies: the operating
            // system closes the handles of a killed process, which no signal handler
            // and no "on exit" hook of the parent can be relied on to do.
            stdin.on("end", stop);
            stdin.on("close", stop);
            stdin.on("error", stop);
            stdin.resume();
          }
        });
        if (watchStdin) {
          stdin.off("end", stop);
          stdin.off("close", stop);
          stdin.off("error", stop);
          stdin.pause();
        }
        if (!dev)
          out(`${JSON.stringify({ time: new Date().toISOString(), event: "stopping", reason })}\n`);
        await follow?.stop();
        // Open requests are answered and sockets told to reconnect; then the site writes
        // what is pending to its files and database and lets go of the folder.
        await engine.stop();
        await webhooks.close();
        await automations?.close();
        await newsletter?.close();
        await store?.close();
        await site.close();
        inbox.close();
        stats?.close();
        members?.close();
        await postgres?.close();
        return 0;
      }

      case "init": {
        const site = await openSite(resolve(rest[0] ?? "."), { watch: false });
        out(`Site ready in ${site.dir}\n`);
        await site.close();
        return 0;
      }

      case "clone": {
        const url = rest[0];
        if (!url)
          throw new UsageError(
            "clone needs a Git URL, e.g. pagestead clone https://example.com/site.git",
          );
        const name = basename(url.replace(/[\\/]+$/, "").replace(/\.git$/i, "")).replace(
          /^.*:/,
          "",
        );
        const dir = resolve(rest[1] ?? name);
        if (rest[1] === undefined && !/^[A-Za-z0-9._-]+$/.test(name))
          throw new UsageError(
            "cannot tell a folder name from this URL; give one: pagestead clone <url> <dir>",
          );
        await clone(url, dir, { onProgress: (line) => err(`${line}\n`) });
        const loaded = await loadSite(dir);
        out(`Cloned into ${dir}\n`);
        if (!loaded.doc)
          err(
            "note: this repo does not hold a site yet (no cms.config.json and pages/); " +
              "`pagestead dev` will create a starter in it\n",
          );
        return 0;
      }

      case "health": {
        const port = Number(flag("port") ?? env.PORT ?? 4321);
        try {
          const response = await fetch(`http://127.0.0.1:${port}/_health`, {
            signal: AbortSignal.timeout(4000),
          });
          if (response.ok) return 0;
          err(`the Engine on port ${port} answered ${response.status}\n`);
        } catch (error) {
          err(
            `no Engine answers on port ${port}: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
        return 1;
      }

      case "types": {
        const loaded = await loadSite(resolve(rest[0] ?? "."));
        for (const problem of loaded.problems) err(`${formatProblem(problem)}\n`);
        if (!loaded.doc) return 1;
        const text = contentTypes(loaded.doc);
        const file = flag("out");
        if (file) await writeFile(resolve(file), text);
        else out(text);
        return 0;
      }

      case "check": {
        const loaded = await loadSite(resolve(rest[0] ?? "."));
        for (const problem of loaded.problems) err(`${formatProblem(problem)}\n`);
        // Components are checked the only way that proves anything: by building them.
        const dir = resolve(rest[0] ?? ".");
        const host = new ComponentHost(dir, { ephemeral: true });
        await host.refresh();
        const broken = host.problems;
        await host.close();
        for (const problem of broken)
          err(`${formatProblem({ kind: "component", time: 0, ...problem })}\n`);
        if (loaded.problems.length > 0 || broken.length > 0) return 1;
        out(`OK: ${Object.keys(loaded.doc?.pages ?? {}).length} page(s), no problems\n`);
        return 0;
      }

      case "build": {
        const dir = resolve(rest[0] ?? ".");
        const target = flag("target") ?? "static";
        if (!["static", "server", "vercel", "react"].includes(target))
          throw new UsageError("--target must be static, server, vercel or react");
        const outDir = flag("out");
        if (!outDir) throw new UsageError("build needs --out <dir>");
        const arch = flag("arch") ?? "x64";
        if (arch !== "x64" && arch !== "arm64") throw new UsageError("--arch must be x64 or arm64");
        const hostConfigs = (flag("with") ?? "").split(",").filter(Boolean);
        for (const kind of hostConfigs)
          if (!["netlify", "render", "vercel", "cloudflare", "aws"].includes(kind))
            throw new UsageError("--with accepts netlify, render, vercel, cloudflare and aws");
        const loaded = await loadSite(dir);
        if (!loaded.doc) {
          for (const problem of loaded.problems) err(`${formatProblem(problem)}\n`);
          return 1;
        }
        const { problem } = await installPackages(dir);
        if (problem !== undefined)
          err(`warning: npm packages could not be installed: ${problem}\n`);
        const result = await build(
          { dir, doc: loaded.doc },
          {
            target: target as BuildTarget,
            outDir: resolve(outDir),
            siteUrl: flag("site-url") ?? env.CMS_SITE_URL,
            force: args.flags.has("force"),
            hostConfigs: hostConfigs as HostConfig[],
            arch: arch as ServerArch,
            engineBinary: flag("engine") ?? env.CMS_LINUX_ENGINE,
          },
        );
        for (const warning of result.warnings) err(`warning: ${warning}\n`);
        out(`Built ${result.pages} page(s), ${result.files.length} file(s) -> ${result.outDir}\n`);
        return 0;
      }

      case "mcp": {
        // stdout carries the protocol from here on: everything else goes to stderr.
        const site = await openSite(resolve(rest[0] ?? "."), { scaffold: false });
        err(`pagestead mcp: serving ${site.dir} over stdio\n`);
        const drafts = new Drafts(site);
        // Only for this machine and only pages: where the agent looks at what it made.
        const engine = serveEngine({
          sites: [site],
          auth: authFromEnv({}),
          drafts,
          studio: false,
          version: VERSION,
          port: 0,
        });
        const principal: EnginePrincipal = {
          role: "owner",
          actor: { kind: "agent", id: "mcp", name: "MCP agent" },
          permissions: "*",
          ...(args.flags.has("drafts-only") ? { draftsOnly: true } : {}),
        };
        try {
          await serveStdio(mcpHostFor(site, principal, { drafts, url: engine.url }));
        } finally {
          await engine.stop();
          await site.close();
        }
        return 0;
      }

      case "run": {
        const name = rest[0];
        if (!name) throw new UsageError("run needs a command name, e.g. pagestead run page.create");
        let input: unknown = {};
        const text = flag("input");
        if (text !== undefined) {
          try {
            input = JSON.parse(text);
          } catch {
            throw new UsageError("--input is not valid JSON");
          }
        }
        const site = await openSite(resolve(rest[1] ?? "."), { scaffold: false, watch: false });
        try {
          const done = site.server.execute(
            { actor: { kind: "user", id: "cli", name: "Command line" }, permissions: "*" },
            name,
            input,
          );
          await site.flush();
          out(`${JSON.stringify({ seq: done.seq, result: done.result ?? null }, null, 2)}\n`);
          for (const problem of site.problems) err(`problem: ${formatProblem(problem)}\n`);
          return site.problems.length > 0 ? 1 : 0;
        } finally {
          await site.close();
        }
      }

      default:
        throw new UsageError(`unknown command: ${command}`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      err(`${error.message}\nRun \`pagestead --help\` for usage.\n`);
      return 2;
    }
    if (error instanceof GitError) {
      err(`${error.message}\n`);
      return 1;
    }
    if (error instanceof CommandError) {
      err(`${error.code}: ${error.message}\n`);
      if (error.details !== undefined) err(`${JSON.stringify(error.details, null, 2)}\n`);
      return 1;
    }
    err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
