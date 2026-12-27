import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandError, createRegistry } from "@pagestead/commands";
import { type Document, emptyDocument, type Transaction } from "@pagestead/schema";
import type { DocServer, Principal } from "@pagestead/sync";
import * as fc from "fast-check";

export const registry = createRegistry();

export const principals: Principal[] = [
  { actor: { kind: "user", id: "ada", name: "Ada \u{1F469}\u200D\u{1F4BB}" }, permissions: "*" },
  { actor: { kind: "user", id: "bob" }, permissions: "*" },
  { actor: { kind: "agent", id: "agent-1", name: "Agent" }, permissions: "*" },
  { actor: { kind: "system", id: "files" }, permissions: "*" },
];
export const admin = principals[0]!;

export function seedDoc(): Document {
  return registry.execute(
    "page.create",
    { path: "/", title: "Home" },
    { doc: emptyDocument(), actor: admin.actor, permissions: "*" },
  ).doc;
}

/** A temp directory whose path contains a space, as on many Windows machines. */
export async function tempDir(): Promise<{ dir: string; remove(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "cms db test "));
  return {
    dir,
    remove: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
  };
}

/** One abstract edit; picks are resolved against the document at the time it runs. */
export type Op =
  | { type: "page"; path: string; title: string; who: number }
  | { type: "insert"; parent: number; index: number; tag: string; text?: string; who: number }
  | { type: "move"; node: number; parent: number; index: number; who: number }
  | { type: "remove"; node: number; who: number }
  | { type: "props"; node: number; key: string; value: unknown; unset: boolean; who: number }
  | { type: "text"; node: number; text: string; who: number }
  | {
      type: "style";
      node: number;
      breakpoint: string;
      state: string;
      property: string;
      value: string;
      who: number;
    }
  | { type: "unstyle"; node: number; property: string; who: number };

const who = fc.nat(principals.length - 1);
const text = fc.string({ unit: "binary", maxLength: 12 });
const property = fc.constantFrom("color", "margin-top", "--accent", "display");

export const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc.record({
      type: fc.constant("page" as const),
      path: fc.constantFrom("/a", "/b", "/c/[slug]"),
      title: text,
      who,
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record(
      {
        type: fc.constant("insert" as const),
        parent: fc.nat(),
        index: fc.nat(4),
        tag: fc.constantFrom("div", "p", "section", "span"),
        text,
        who,
      },
      { requiredKeys: ["type", "parent", "index", "tag", "who"] },
    ),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      type: fc.constant("move" as const),
      node: fc.nat(),
      parent: fc.nat(),
      index: fc.nat(4),
      who,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ type: fc.constant("remove" as const), node: fc.nat(), who }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant("props" as const),
      node: fc.nat(),
      key: fc.constantFrom("id", "href", "data-x", "title"),
      value: fc.jsonValue({ maxDepth: 2 }),
      unset: fc.boolean(),
      who,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ type: fc.constant("text" as const), node: fc.nat(), text, who }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      type: fc.constant("style" as const),
      node: fc.nat(),
      breakpoint: fc.constantFrom("base", "tablet", "mobile"),
      state: fc.constantFrom("", ":hover"),
      property,
      value: fc.string({ unit: "binary", minLength: 1, maxLength: 8 }),
      who,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ type: fc.constant("unstyle" as const), node: fc.nat(), property, who }),
  },
);

/** Run one op against the server. Returns whether it produced a transaction. */
export function runOp(server: DocServer, op: Op): boolean {
  const ids = Object.keys(server.doc.nodes);
  const pick = (n: number) => ids[n % ids.length]!;
  const principal = principals[op.who]!;
  const input = (): [string, unknown] => {
    switch (op.type) {
      case "page":
        return ["page.create", { path: op.path, title: op.title }];
      case "insert":
        return [
          "node.insert",
          { parentId: pick(op.parent), index: op.index, node: { tag: op.tag, text: op.text } },
        ];
      case "move":
        return ["node.move", { id: pick(op.node), parentId: pick(op.parent), index: op.index }];
      case "remove":
        return ["node.remove", { id: pick(op.node) }];
      case "props":
        return [
          "node.setProps",
          op.unset
            ? { id: pick(op.node), unset: [op.key] }
            : { id: pick(op.node), set: { [op.key]: op.value } },
        ];
      case "text":
        return ["node.setText", { id: pick(op.node), text: op.text }];
      case "style":
        return [
          "style.set",
          {
            sourceId: pick(op.node),
            breakpointId: op.breakpoint,
            state: op.state,
            declarations: { [op.property]: op.value },
          },
        ];
      case "unstyle":
        return ["style.unset", { sourceId: pick(op.node), properties: [op.property] }];
    }
  };
  const [name, value] = input();
  try {
    server.execute(principal, name, value);
    return true;
  } catch (error) {
    // Plenty of random edits are illegal (moving a node into itself, ...); those are not persisted.
    if (error instanceof CommandError) return false;
    throw error;
  }
}

/** A transaction that sets one style on the root, for tests that need many cheap edits. */
export function styleTx(doc: Document, n: number, actor = admin.actor): Transaction {
  const root = Object.values(doc.pages)[0]!.rootNodeId;
  return registry.execute(
    "style.set",
    { sourceId: root, declarations: { "--n": String(n) } },
    { doc, actor, permissions: "*", now: () => 1_000 + n },
  ).transaction;
}
