import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AiSettings } from "../src/ai-settings.ts";
import { FormInbox } from "../src/form-inbox.ts";
import { Auth, openSite, serveEngine } from "../src/index.ts";
import { findLocalAgents, LocalAgents } from "../src/local-agents.ts";
import { look } from "../src/look.ts";
import { publishableRoutes } from "../src/preview.ts";
import { score, TASKS, type Task } from "./tasks.ts";

/**
 * How well does an AI build here? Every task starts from a new site and goes through the same
 * chat as in the Studio; what comes out is measured, not judged.
 *
 *   CMS_AI_KEY=... bun apps/engine/evals/run.ts                    the provider of the environment
 *   bun apps/engine/evals/run.ts --agent gemini --task pricing     an agent on this computer
 *
 * It uses the key or the sign-in of whoever runs it, so it is never part of the checks.
 */
const { values } = parseArgs({
  options: {
    agent: { type: "string" },
    task: { type: "string", multiple: true },
    out: { type: "string", default: "test-results/evals" },
  },
});
const WIDTHS = [1280, 768, 390];
const TASK_MS = 15 * 60_000;

const tasks = values.task ? TASKS.filter(({ id }) => values.task!.includes(id)) : TASKS;
if (tasks.length === 0)
  throw new Error(`no such task; there are ${TASKS.map(({ id }) => id).join(", ")}`);
const out = resolve(values.out);

async function run(task: Task) {
  const dir = await mkdtemp(join(tmpdir(), "cms-eval-"));
  const site = await openSite(join(dir, "site"), { scaffold: true });
  const auth = new Auth({ ownerToken: crypto.randomUUID() });
  const localAgents = new LocalAgents(findLocalAgents(undefined, process.env));
  const engine = serveEngine({
    sites: [site],
    auth,
    inbox: new FormInbox(join(site.dir, ".cms", "forms.db")),
    ai: new AiSettings(join(site.dir, ".cms", "ai.json"), process.env),
    localAgents,
    version: "eval",
    port: 0,
  });
  try {
    const before = site.server.doc;
    const home = Object.values(before.pages).find(({ path }) => path === "/")!;
    // What was wrong with the starter is not the AI's doing.
    const old = new Set(
      task.look.includes("/")
        ? (await look(engine.url, WIDTHS)).flatMap(({ issues }) => issues)
        : [],
    );
    const started = Date.now();
    const response = await fetch(`${engine.url}/_api/ai/chat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.ownerToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(TASK_MS),
      body: JSON.stringify({
        messages: [{ role: "user", text: task.ask }],
        context: {
          pageId: home.id,
          breakpointId: "base",
          selection: [],
          mentions: [],
          images: [],
        },
        mode: "build",
        ...(values.agent ? { agent: { id: values.agent, chat: task.id } } : {}),
      }),
    });
    const said = await response.text();
    if (!response.ok) throw new Error(said);
    const events = said
      .split("\n\n")
      .filter((part) => part.startsWith("data: "))
      .map(
        (part) => JSON.parse(part.slice(6)) as { type: string; message?: string; status?: string },
      );
    const seconds = Math.round((Date.now() - started) / 1000);

    const { doc } = site.server;
    const pages: Record<string, string> = {};
    for (const { path } of publishableRoutes(doc))
      pages[path] = await (await fetch(engine.url + encodeURI(path))).text();
    const folder = join(out, task.id);
    await mkdir(folder, { recursive: true });
    const issues: Record<string, string[]> = {};
    for (const path of task.look.filter((each) => pages[each] !== undefined)) {
      const looks = await look(engine.url + path, WIDTHS);
      issues[path] = looks.flatMap(({ width, issues: found }) =>
        found.filter((issue) => !old.has(issue)).map((issue) => `${width}px: ${issue}`),
      );
      for (const { width, picture } of looks)
        await writeFile(
          join(
            folder,
            `${path.slice(1).replaceAll("/", "-") || "home"}-${width}.${picture.mediaType.split("/")[1]}`,
          ),
          Buffer.from(picture.data, "base64"),
        );
    }
    return {
      task: task.id,
      ...score(task, { before, doc, pages }, issues),
      seconds,
      steps: events.filter(({ type, status }) => type === "tool" && status === "done").length,
      errors: events.flatMap(({ type, message }) => (type === "error" ? [message] : [])),
    };
  } finally {
    localAgents.close();
    await engine.stop();
    await site.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

const results = [];
for (const task of tasks) {
  const result = await run(task).catch((error: unknown) => ({
    task: task.id,
    points: 0,
    of: 1,
    failed: ["it did not run"],
    seconds: 0,
    steps: 0,
    errors: [String(error)],
  }));
  results.push(result);
  const percent = Math.round((100 * result.points) / result.of);
  console.log(
    `${task.id.padEnd(10)} ${String(percent).padStart(3)}%  ${result.steps} steps, ${result.seconds} s`,
  );
  for (const line of [...result.failed, ...result.errors]) console.log(`             - ${line}`);
}
await mkdir(out, { recursive: true });
await writeFile(
  join(out, "results.json"),
  `${JSON.stringify({ at: new Date().toISOString(), with: values.agent ?? process.env.CMS_AI_MODEL ?? "provider", results }, null, 2)}\n`,
);
console.log(`\nPictures and results: ${out}`);
process.exit(0);
