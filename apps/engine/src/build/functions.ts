import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { contentList } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { bundleFunctions, functionFiles, parseCron } from "../functions/index.ts";

/**
 * Server functions for hosts that run code but are no server of ours. The same functions
 * with the same way to answer (`createFunctions`), wrapped as each host wants it. They read
 * the content as it was when the site was built; to change content or keep values they would
 * need the Engine, and say so.
 */
export type FunctionHost = "vercel" | "netlify" | "cloudflare" | "aws";

const services = (doc: Document) => `
const CONTENT = ${JSON.stringify(
  Object.fromEntries(
    Object.values(doc.collections).map((collection) => [
      collection.id,
      contentList(doc, collection).entries,
    ]),
  ),
)};
const needsEngine = (what) => async () => {
  throw new Error(what + " needs the site to run as a server (pagestead start); this host only runs functions");
};
const servicesFor = (env) => ({
  env,
  content: {
    list: async (id) => {
      if (!Object.hasOwn(CONTENT, id)) throw new Error('there is no collection "' + id + '"');
      return structuredClone(CONTENT[id]);
    },
    create: needsEngine("content.create"),
    update: needsEngine("content.update"),
    remove: needsEngine("content.remove"),
  },
  email: { send: needsEngine("email.send") },
  store: Object.fromEntries(["get", "set", "remove", "keys", "add"].map((key) => [key, needsEngine("store." + key)])),
});
const none = () => Response.json({ error: "not found" }, { status: 404 });
`;

const GLUE: Record<FunctionHost, string> = {
  vercel: `
import { Readable } from "node:stream";
const set = functions(servicesFor(process.env));
export default async function handler(req, res) {
  const url = new URL(req.url, "https://" + (req.headers["x-forwarded-host"] ?? req.headers.host));
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    for (const each of [value].flat()) if (each !== undefined) headers.append(name, each);
  let answer;
  if (url.pathname === "/api/_scheduled") {
    const secret = process.env.CRON_SECRET;
    if (!secret || headers.get("authorization") !== "Bearer " + secret) answer = none();
    else {
      await set.scheduled(url.searchParams.get("route"));
      answer = new Response(null, { status: 204 });
    }
  } else {
    const plain = req.method === "GET" || req.method === "HEAD";
    const request = new Request(url, { method: req.method, headers, ...(plain ? {} : { body: Readable.toWeb(req), duplex: "half" }) });
    const ip = headers.get("x-real-ip");
    answer = (await set.fetch(request, ip)) ?? none();
  }
  res.statusCode = answer.status;
  answer.headers.forEach((value, name) => { if (name !== "set-cookie") res.setHeader(name, value); });
  const cookies = answer.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  if (answer.body) Readable.fromWeb(answer.body).pipe(res);
  else res.end();
}
`,
  netlify: `
const set = functions(servicesFor(process.env));
export default async (request, context) => (await set.fetch(request, context?.ip ?? null)) ?? none();
export const scheduled = (route) => set.scheduled(route);
export const config = { path: "/api/*" };
`,
  cloudflare: `
export default {
  async fetch(request, env) {
    const set = functions(servicesFor(env));
    const { pathname } = new URL(request.url);
    const answer = pathname.startsWith("/api/") ? await set.fetch(request, request.headers.get("cf-connecting-ip")) : null;
    return answer ?? env.ASSETS.fetch(request);
  },
  async scheduled(event, env) {
    const set = functions(servicesFor(env));
    for (const [route, schedule] of SCHEDULES) if (schedule === event.cron) await set.scheduled(route);
  },
};
`,
  aws: `
const set = functions(servicesFor(process.env));
export async function handler(event) {
  // A rule of EventBridge with {"scheduled": "/api/name"} as its input.
  if (event.scheduled) return void (await set.scheduled(event.scheduled));
  const { method, sourceIp } = event.requestContext.http;
  const headers = new Headers(event.headers);
  if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
  const body = event.body === undefined || method === "GET" || method === "HEAD"
    ? undefined
    : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
  const url = "https://" + event.requestContext.domainName + event.rawPath + (event.rawQueryString ? "?" + event.rawQueryString : "");
  const answer = (await set.fetch(new Request(url, { method, headers, body }), sourceIp ?? null)) ?? none();
  const cookies = answer.headers.getSetCookie();
  const out = Object.fromEntries([...answer.headers].filter(([name]) => name !== "set-cookie"));
  return {
    statusCode: answer.status,
    headers: out,
    cookies,
    body: Buffer.from(await answer.arrayBuffer()).toString("base64"),
    isBase64Encoded: true,
  };
}
`,
};

export interface HostedFunctions {
  files: Map<string, string>;
  /** Route -> cron line. */
  schedules: [route: string, schedule: string][];
  warnings: string[];
}

/** Read from the source: a build runs none of the site's server code. */
async function schedulesOf(dir: string, files: { route: string; file: string }[]) {
  const found: [string, string][] = [];
  for (const { route, file } of files) {
    const text = await readFile(join(dir, ...file.split("/")), "utf8");
    const schedule =
      /^\s*export\s+const\s+schedule\s*(?::\s*string\s*)?=\s*(["'`])([^"'`]+)\1/m.exec(text)?.[2];
    if (schedule && parseCron(schedule)) found.push([route, schedule]);
  }
  return found;
}

/** How many functions the site has, for a build that cannot take them along. */
export const countFunctions = async (dir: string) => (await functionFiles(dir)).length;

export async function hostedFunctions(
  dir: string,
  doc: Document,
  host: FunctionHost,
): Promise<HostedFunctions | undefined> {
  const found = await functionFiles(dir);
  if (found.length === 0) return undefined;
  const schedules = await schedulesOf(dir, found);
  const glue = `${services(doc)}const SCHEDULES = ${JSON.stringify(schedules)};${GLUE[host]}`;
  const result = await bundleFunctions(
    dir,
    found,
    glue,
    host === "cloudflare" ? "browser" : "node",
  );
  if (!result.ok)
    throw new Error(
      `the server functions do not build: ${result.problems
        .map(({ file, line, message }) => `${file ? `${file}:${line}: ` : ""}${message}`)
        .join("; ")}`,
    );
  const files = new Map<string, string>();
  const warnings: string[] = [];
  if (host === "vercel") {
    files.set("functions/api.func/index.mjs", result.code);
    files.set(
      "functions/api.func/.vc-config.json",
      `${JSON.stringify(
        {
          runtime: "nodejs22.x",
          handler: "index.mjs",
          launcherType: "Nodejs",
          shouldAddHelpers: false,
          supportsResponseStreaming: true,
        },
        null,
        2,
      )}\n`,
    );
    if (schedules.length > 0)
      warnings.push("functions on a schedule run on Vercel once CRON_SECRET is set there");
  } else if (host === "netlify") {
    files.set("netlify/functions/api.mjs", result.code);
    for (const [i, [route, schedule]] of schedules.entries())
      files.set(
        `netlify/functions/scheduled-${i + 1}.mjs`,
        `import { scheduled } from "./api.mjs";\nexport default () => scheduled(${JSON.stringify(route)});\nexport const config = { schedule: ${JSON.stringify(schedule)} };\n`,
      );
  } else if (host === "cloudflare") {
    files.set("_worker.js", result.code);
    files.set(
      "_routes.json",
      `${JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }, null, 2)}\n`,
    );
    if (schedules.length > 0)
      warnings.push(
        "Cloudflare Pages has no schedules: deploy _worker.js as a Worker with cron triggers for them",
      );
  } else {
    files.set("aws/index.mjs", result.code);
    warnings.push(
      "aws/index.mjs is the Lambda function (Node 22, handler index.handler, with a function URL): " +
        "send /api/* to it in CloudFront and everything else to the bucket. Do not upload aws/ to the bucket",
    );
  }
  return { files, schedules, warnings };
}
