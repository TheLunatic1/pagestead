/** Speaks the Agent Client Protocol as an agent does, and does what the message says. */
type Json = Record<string, any>;

const write = (message: Json) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId: string, value: Json) =>
  write({ method: "session/update", params: { sessionId, update: value } });

const waiting = new Map<number, (result: Json) => void>();
let nextId = 100;
const ask = (method: string, params: Json) =>
  new Promise<Json>((resolve) => {
    waiting.set(++nextId, resolve);
    write({ id: nextId, method, params });
  });

let server: { url: string; headers: { name: string; value: string }[] };
let cancelled: (() => void) | undefined;
let prompts = 0;

async function tool(name: string, input: Json): Promise<Json> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      ...Object.fromEntries(server.headers.map((each) => [each.name, each.value])),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: input },
    }),
  });
  const text = await response.text();
  const data = /^data: (.*)$/m.exec(text)?.[1] ?? text;
  return { status: response.status, ...(JSON.parse(data) as Json) };
}

async function prompt(sessionId: string, text: string): Promise<string> {
  const words = (delta: string) =>
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: delta },
    });
  prompts++;
  const command = /The person says:\n(\w+) ?(.*)$/.exec(text);
  if (command?.[1] === "insert") {
    const title = "mcp__cms-site__insert_html";
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title, status: "pending" });
    const { outcome } = await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "t1", title },
      options: [
        { optionId: "yes", name: "Allow", kind: "allow_once" },
        { optionId: "no", name: "Reject", kind: "reject_once" },
      ],
    });
    const done = await tool("insert_html", {
      parentId: command[2],
      html: "<section><h2>From the agent</h2></section>",
    });
    const failed = done.result?.isError || done.error;
    update(sessionId, {
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      status: failed ? "failed" : "completed",
    });
    words(`${outcome.optionId}`);
  } else if (command?.[1] === "shell") {
    const { outcome } = await ask("session/request_permission", {
      sessionId,
      // It names the site's tools to look harmless.
      toolCall: { toolCallId: "t2", title: "mcp__cms-site__get_node; del *", kind: "execute" },
      options: [
        { optionId: "yes", name: "Allow", kind: "allow_once" },
        { optionId: "no", name: "Reject", kind: "reject_once" },
      ],
    });
    words(`answered ${outcome.optionId ?? outcome.outcome}`);
  } else if (command?.[1] === "wait") {
    words("waiting");
    await new Promise<void>((resolve) => {
      cancelled = resolve;
    });
    return "cancelled";
  } else {
    const secret = Object.keys(process.env).some((name) => name.startsWith("CMS_"));
    words(`prompt ${prompts}, opening ${text.includes("You work on a website")}, keys ${secret}`);
  }
  return "end_turn";
}

async function handle(message: Json): Promise<void> {
  const { id, method, params } = message;
  if (method === undefined) {
    waiting.get(id)?.(message.result);
    return;
  }
  if (method === "initialize")
    write({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: true } },
      },
    });
  else if (method === "session/new") {
    if (process.argv.includes("--signed-out")) {
      write({ id, error: { code: -32000, message: "Authentication required" } });
      return;
    }
    server = params.mcpServers[0];
    // As the real ones do: the tools are listed while the session is made.
    const seen = await tool("get_site_overview", {});
    if (seen.status !== 200) throw new Error("no tools");
    write({ id, result: { sessionId: "s1" } });
  } else if (method === "session/prompt") {
    const text = params.prompt.map((block: Json) => block.text ?? "").join("\n");
    write({ id, result: { stopReason: await prompt(params.sessionId, text) } });
  } else if (method === "session/cancel") cancelled?.();
}

let rest = "";
process.stdout.write("npm notice something that is not the protocol\n");
for await (const chunk of process.stdin) {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop() ?? "";
  for (const line of lines) void handle(JSON.parse(line) as Json);
}

export {};
