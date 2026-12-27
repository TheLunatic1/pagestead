import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openSite } from "./site.ts";
import { cleanup, isolateGit, tempDir, until } from "./testing.ts";

/**
 * MCP as another program sees it.
 *
 * Every other MCP test here talks through the SDK's own client, which would agree with
 * the SDK's server about a mistake they share. These start the real command-line tool as
 * a child process and write the protocol by hand: JSON-RPC 2.0 messages, one per line on
 * stdin and stdout for `pagestead mcp`, and one per POST for the Engine's `/_mcp`. Nothing from
 * `@modelcontextprotocol/*` or `@pagestead/mcp` is imported.
 */

beforeAll(isolateGit);
afterAll(cleanup);

const MAIN = join(import.meta.dir, "main.ts");
const PROTOCOL = "2025-06-18";

interface Reply {
  jsonrpc: "2.0";
  id?: string | number | null;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
  method?: string;
}

/** A site folder with the starter page in it, and the id of that page's body. */
async function starterSite(): Promise<{ dir: string; root: string }> {
  const dir = await tempDir("mcp wire");
  const site = await openSite(dir, { watch: false });
  const root = Object.values(site.doc.pages)[0]!.rootNodeId;
  await site.close();
  return { dir, root };
}

const pageFile = (dir: string) => readFile(join(dir, "pages", "index.page.html"), "utf8");

/** What every answer to a request must look like, whatever it says. */
function expectResponse(reply: Reply, id: string | number): void {
  expect(reply.jsonrpc).toBe("2.0");
  expect(reply.id).toBe(id);
  // Exactly one of the two.
  expect("result" in reply !== "error" in reply).toBe(true);
  if (reply.error) {
    expect(Number.isInteger(reply.error.code)).toBe(true);
    expect(typeof reply.error.message).toBe("string");
  }
}

/** A tool as `tools/list` describes it: enough for a client to call it without guessing. */
function expectTool(tool: any): void {
  expect(typeof tool.name).toBe("string");
  expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,64}$/);
  expect(typeof tool.description).toBe("string");
  expect(tool.description.length).toBeGreaterThan(0);
  expect(tool.inputSchema.type).toBe("object");
}

function expectInitialized(result: any): void {
  expect(typeof result.protocolVersion).toBe("string");
  expect(result.serverInfo.name).toBe("pagestead");
  expect(typeof result.serverInfo.version).toBe("string");
  expect(result.capabilities.tools).toBeDefined();
  expect(typeof result.instructions).toBe("string");
}

test("pagestead mcp over stdio speaks JSON-RPC a line at a time, and its edits reach the files", async () => {
  const { dir, root } = await starterSite();
  const untouched = await pageFile(dir);
  const child = Bun.spawn([process.execPath, MAIN, "mcp", dir], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = new Response(child.stderr).text();

  // Every line the server writes to stdout, parsed. One that is not JSON fails the test:
  // stdout belongs to the protocol.
  const received: Reply[] = [];
  let garbage: string | undefined;
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line === "") continue;
        try {
          received.push(JSON.parse(line) as Reply);
        } catch {
          garbage ??= line;
        }
      }
    }
    if (buffer.trim() !== "") garbage ??= buffer;
  })();
  const write = (text: string) => {
    child.stdin.write(`${text}\n`);
    child.stdin.flush();
  };
  const notify = (method: string, params?: unknown) =>
    write(JSON.stringify({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) }));
  const request = async (id: string | number, method: string, params?: unknown): Promise<Reply> => {
    write(
      JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }),
    );
    const reply = await until(() => received.find((message) => message.id === id), 15_000);
    if (!reply) throw new Error(`no answer to request ${id}`);
    expectResponse(reply, id);
    return reply;
  };

  try {
    // A version this server has never heard of: it answers with one it does speak.
    const init = await request(1, "initialize", {
      protocolVersion: "1999-01-01",
      capabilities: {},
      clientInfo: { name: "wire-test", version: "1" },
    });
    expectInitialized(init.result);
    expect(init.result.protocolVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(init.result.protocolVersion).not.toBe("1999-01-01");
    notify("notifications/initialized");

    expect((await request(2, "ping")).result).toEqual({});
    // Ids may be strings, and come back as they were sent.
    expect((await request("three", "no/such/method")).error?.code).toBe(-32601);

    // A line that is not JSON does not stop the server.
    write("{this is not json");
    expect((await request(4, "ping")).result).toEqual({});

    const list = await request(5, "tools/list");
    const tools = list.result.tools as any[];
    expect(tools.length).toBeGreaterThan(5);
    for (const tool of tools) expectTool(tool);
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("insert_html");
    expect(names).toContain("get_site_overview");

    // A read tool: text content, no error.
    const overview = await request(6, "tools/call", { name: "get_site_overview", arguments: {} });
    expect(overview.result.isError).toBeFalsy();
    expect(overview.result.content[0].type).toBe("text");
    expect(overview.result.content[0].text).toContain("/");

    // A tool that does not exist, and arguments that do not fit: said in the protocol's
    // own two ways, and nothing is changed.
    expect(
      (await request(7, "tools/call", { name: "no_such_tool", arguments: {} })).error?.code,
    ).toBe(-32602);
    const invalid = await request(8, "tools/call", {
      name: "insert_html",
      arguments: { parentId: root, html: 5 },
    });
    expect(invalid.result.isError).toBe(true);
    expect(invalid.result.content[0].text).toContain("html");
    expect(await pageFile(dir)).toBe(untouched);

    // The write.
    const called = await request(9, "tools/call", {
      name: "insert_html",
      arguments: {
        parentId: root,
        html: '<section id="wire" style="padding: 24px"><h2>Sent over a pipe</h2></section>',
      },
    });
    expect(called.result.isError).toBeFalsy();
    expect(called.result.content[0].type).toBe("text");
    await until(async () => (await pageFile(dir)).includes("Sent over a pipe"), 10_000);
    expect(await pageFile(dir)).toMatch(/<section[^>]*id="wire"/);
    expect(await readFile(join(dir, "pages", "index.page.css"), "utf8")).toContain("padding: 24px");

    // No answer was ever sent to a notification, and nothing arrived that was not asked for
    // by id (a server may send notifications of its own; they carry a method and no id).
    for (const message of received) {
      expect(message.jsonrpc).toBe("2.0");
      if (message.id === undefined) expect(typeof message.method).toBe("string");
    }
  } finally {
    // Closing the pipe is how a client says goodbye.
    child.stdin.end();
  }
  expect(await child.exited).toBe(0);
  await reading;
  expect(garbage).toBeUndefined();
  // Everything a person might want to read went to stderr.
  expect(await stderr).toContain("over stdio");

  // The process is gone and the site folder is whole: a new Engine reads the edit back.
  const reopened = await openSite(dir, { watch: false });
  try {
    expect(Object.values(reopened.doc.nodes).some((node) => node.text === "Sent over a pipe")).toBe(
      true,
    );
    expect(reopened.problems.filter((problem) => problem.kind !== "info")).toEqual([]);
  } finally {
    await reopened.close();
  }
}, 60_000);

test("the Engine's /_mcp answers hand-written HTTP requests, and its edits reach the files", async () => {
  const dir = await tempDir("mcp wire http");
  const child = Bun.spawn(
    [process.execPath, MAIN, "dev", dir, "--port", "0", "--exit-on-stdin-close"],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CMS_TOKEN: "wire-owner", CMS_READONLY_TOKEN: "wire-reader" },
    },
  );
  void new Response(child.stderr).text();

  try {
    let output = "";
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    const deadline = Date.now() + 30_000;
    while (!/MCP\s+(http\S+)/.test(output)) {
      if (Date.now() > deadline) throw new Error(`the Engine did not start:\n${output}`);
      const { value, done } = await reader.read();
      if (done) throw new Error(`the Engine exited:\n${output}`);
      output += decoder.decode(value, { stream: true });
    }
    reader.releaseLock();
    const url = /MCP\s+(http\S+)/.exec(output)![1]!;

    const post = (
      body: unknown,
      headers: Record<string, string | null> = {},
    ): Promise<Response> => {
      const all = new Headers({
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer wire-owner",
        "Mcp-Protocol-Version": PROTOCOL,
      });
      for (const [name, value] of Object.entries(headers))
        if (value === null) all.delete(name);
        else all.set(name, value);
      return fetch(url, {
        method: "POST",
        headers: all,
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
    };
    /** The JSON-RPC messages of a response, whether it came as JSON or as an event stream. */
    const messages = async (response: Response): Promise<Reply[]> => {
      const type = response.headers.get("content-type") ?? "";
      const text = await response.text();
      if (type.includes("text/event-stream"))
        return text
          .split(/\r?\n\r?\n/)
          .map((event) =>
            event
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart())
              .join("\n"),
          )
          .filter((data) => data !== "")
          .map((data) => JSON.parse(data) as Reply);
      expect(type).toContain("application/json");
      const parsed = JSON.parse(text) as Reply | Reply[];
      return Array.isArray(parsed) ? parsed : [parsed];
    };
    const request = async (id: number, method: string, params?: unknown): Promise<Reply> => {
      const response = await post({
        jsonrpc: "2.0",
        id,
        method,
        ...(params === undefined ? {} : { params }),
      });
      expect(response.status).toBe(200);
      const [reply, ...rest] = await messages(response);
      expect(rest).toEqual([]);
      expectResponse(reply!, id);
      return reply!;
    };

    // Before the protocol: who is asking.
    expect(
      (await post({ jsonrpc: "2.0", id: 0, method: "ping" }, { Authorization: null })).status,
    ).toBe(401);
    expect(
      (await post({ jsonrpc: "2.0", id: 0, method: "ping" }, { Authorization: "Bearer wrong" }))
        .status,
    ).toBe(401);

    // The first request of a client names no version in a header; the body does.
    const initResponse = await post(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL,
          capabilities: {},
          clientInfo: { name: "wire-test", version: "1" },
        },
      },
      { "Mcp-Protocol-Version": null },
    );
    expect(initResponse.status).toBe(200);
    const [init] = await messages(initResponse);
    expectResponse(init!, 1);
    expectInitialized(init!.result);
    expect(init!.result.protocolVersion).toBe(PROTOCOL);

    // A notification is accepted and gets no body.
    const notified = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(notified.status).toBe(202);
    expect(await notified.text()).toBe("");

    expect((await request(2, "ping")).result).toEqual({});
    expect((await request(3, "no/such/method")).error?.code).toBe(-32601);

    // What HTTP itself can get wrong, each with its own status and a JSON-RPC error body.
    const refusals: [Promise<Response>, number, number][] = [
      [post("{this is not json"), 400, -32700],
      [post({ jsonrpc: "2.0", id: 4, method: "ping" }, { Accept: "text/plain" }), 406, -32000],
      [
        post({ jsonrpc: "2.0", id: 4, method: "ping" }, { "Content-Type": "text/plain" }),
        415,
        -32000,
      ],
      [
        post({ jsonrpc: "2.0", id: 4, method: "ping" }, { "Mcp-Protocol-Version": "1999-01-01" }),
        400,
        -32000,
      ],
    ];
    for (const [pending, status, code] of refusals) {
      const response = await pending;
      expect(response.status).toBe(status);
      const body = (await response.json()) as Reply;
      expect(body.jsonrpc).toBe("2.0");
      expect(body.error?.code).toBe(code);
    }
    // No stream to listen on and no session to end: the server keeps nothing between requests.
    for (const method of ["GET", "DELETE"]) {
      const response = await fetch(url, {
        method,
        headers: { Accept: "text/event-stream", Authorization: "Bearer wire-owner" },
      });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toContain("POST");
      await response.arrayBuffer();
    }

    const list = await request(5, "tools/list");
    const tools = list.result.tools as any[];
    for (const tool of tools) expectTool(tool);
    expect(tools.map((tool) => tool.name)).toContain("insert_html");

    // The page to write to, found the way an agent finds it: by asking.
    const overview = await request(6, "tools/call", { name: "get_site_overview", arguments: {} });
    expect(overview.result.isError).toBeFalsy();
    const root = /<body[^>]*data-n="([^"]+)"/.exec(await pageFile(dir))?.[1];
    expect(root).toBeTruthy();
    expect(overview.result.content[0].text).toContain(root!);

    // A caller that may only read is told so as a tool error, and nothing changes.
    const refused = await post(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "insert_html", arguments: { parentId: root, html: "<p>not allowed</p>" } },
      },
      { Authorization: "Bearer wire-reader" },
    );
    expect(refused.status).toBe(200);
    expect((await messages(refused))[0]!.result.isError).toBe(true);

    const called = await request(8, "tools/call", {
      name: "insert_html",
      arguments: {
        parentId: root,
        html: '<section id="wire" style="margin: 12px"><h2>Sent in a POST</h2></section>',
      },
    });
    expect(called.result.isError).toBeFalsy();
    expect(called.result.content[0].type).toBe("text");
    await until(async () => (await pageFile(dir)).includes("Sent in a POST"), 10_000);
    const html = await pageFile(dir);
    expect(html).toMatch(/<section[^>]*id="wire"/);
    expect(html).not.toContain("not allowed");
    expect(await readFile(join(dir, "pages", "index.page.css"), "utf8")).toContain("margin: 12px");
  } finally {
    child.stdin.end();
    const exited = await Promise.race([
      child.exited,
      new Promise<"late">((done) => setTimeout(() => done("late"), 10_000)),
    ]);
    if (exited === "late") child.kill();
  }
  expect(await child.exited).toBe(0);
}, 90_000);
