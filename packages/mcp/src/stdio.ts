import { serveStdio as serve } from "@modelcontextprotocol/server/stdio";
import type { McpHost } from "./host.ts";
import { createMcpServer } from "./server.ts";

/**
 * Serve over this process's stdin and stdout (for `pagestead mcp`). Resolves when the client
 * closes the pipe. Nothing else may write to stdout while this runs: it carries the protocol.
 */
export function serveStdio(host: McpHost): Promise<void> {
  return new Promise((resolve, reject) => {
    const handle = serve(() => createMcpServer(host));
    const finish = () => {
      handle.close().then(resolve, reject);
    };
    process.stdin.once("end", finish);
    process.stdin.once("close", finish);
  });
}
