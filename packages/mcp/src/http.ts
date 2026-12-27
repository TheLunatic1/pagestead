import { createMcpHandler } from "@modelcontextprotocol/server";
import { type McpHost, ToolError } from "./host.ts";
import { createMcpServer } from "./server.ts";

/**
 * A web-standard handler for MCP over Streamable HTTP, for any fetch-style router
 * (Hono: `app.all("/_mcp", (c) => handler(c.req.raw))`).
 *
 * Stateless: every request gets a fresh server from `getHost`, and nothing is kept
 * between requests, so it needs no session store. Authenticate the request, and check
 * its Origin and Host, before it reaches this handler; `getHost` then returns a host
 * that acts as that caller.
 */
export function createMcpHttpHandler(
  getHost: (request: Request) => McpHost | Promise<McpHost>,
): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(async ({ requestInfo }) => {
    if (!requestInfo) throw new ToolError("the MCP handler was called without a request");
    return createMcpServer(await getHost(requestInfo));
  });
  return (request) => handler.fetch(request);
}
