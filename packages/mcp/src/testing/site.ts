import { type CommandRegistry, createRegistry, type Permission } from "@pagestead/commands";
import { emptyDocument } from "@pagestead/schema";
import { DocServer } from "@pagestead/sync";
import type { McpHost } from "../host.ts";

export interface TestSite {
  registry: CommandRegistry;
  docServer: DocServer;
  host: McpHost;
  /** Root node of the home page. */
  rootId: string;
}

/** A one-page site held by a real DocServer, and a host that edits it as an agent. */
export function createTestSite(permissions: ReadonlySet<Permission> | "*" = "*"): TestSite {
  const registry = createRegistry();
  const seed = registry.execute(
    "page.create",
    { path: "/", title: "Home" },
    { doc: emptyDocument(), actor: { kind: "system", id: "seed" }, permissions: "*" },
  );
  const docServer = new DocServer(registry, seed.doc);
  const principal = { actor: { kind: "agent" as const, id: "mcp-test" }, permissions };
  const host: McpHost = {
    getDoc: () => docServer.doc,
    execute: (name, input) => docServer.execute(principal, name, input),
    executeBatch: (steps, ids) => docServer.executeBatch(principal, steps, ids),
    registry,
    site: { name: "Test site" },
  };
  return { registry, docServer, host, rootId: (seed.result as { rootNodeId: string }).rootNodeId };
}
