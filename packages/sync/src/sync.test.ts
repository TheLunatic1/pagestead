import { createRegistry } from "@pagestead/commands";
import { apply, children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ClientMessage,
  DocServer,
  type HistoryDepth,
  HistorySnapshot,
  type ServerMessage,
  SyncClient,
  UNDO_LIMIT,
} from "./index.ts";

const registry = createRegistry();
const admin = { actor: { kind: "user", id: "u" }, permissions: "*" } as const;

function seedDoc(): Document {
  return registry.execute(
    "page.create",
    { path: "/", title: "Home" },
    { doc: emptyDocument(), actor: admin.actor, permissions: "*" },
  ).doc;
}

/** A client wired to a server through queues, so tests control message timing. */
function harness(server: DocServer, principal = admin) {
  const up: ClientMessage[] = [];
  const down: ServerMessage[] = [];
  const client = new SyncClient(registry, (m) => up.push(m));
  // What a listener that only ever applies the reported changes ends up holding.
  const mirror = { doc: client.doc, reports: 0 };
  client.onChanges((changes, doc) => {
    expect(changes.length).toBeGreaterThan(0);
    mirror.doc = apply(mirror.doc, changes);
    mirror.reports++;
    expect(doc).toBe(client.doc);
  });
  // The depth the Engine last told this client, in the order the client hears it.
  let told: HistoryDepth | undefined;
  const connection = server.connect(principal, (m) => down.push(structuredClone(m)));
  return {
    client,
    mirror,
    sent: up,
    told: () => told,
    /** Deliver one queued message in each direction; returns whether anything moved. */
    step(direction: "up" | "down"): boolean {
      const message = direction === "up" ? up.shift() : down.shift();
      if (!message) return false;
      if (direction === "up") connection.receive(structuredClone(message));
      else {
        const heard = message as ServerMessage;
        if ("history" in heard && heard.history) told = heard.history;
        client.receive(heard);
      }
      return true;
    },
    flush() {
      while (this.step("up") || this.step("down")) {
        /* drain */
      }
    },
  };
}

const rootOf = (doc: Document) => Object.values(doc.pages)[0]!.rootNodeId;

describe("sync", () => {
  it("shows an edit at once and confirms it with the same ids", async () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    a.flush();
    const root = rootOf(a.client.doc);
    const { confirmed, result } = a.client.dispatch("node.insert", {
      parentId: root,
      node: { tag: "h1", text: "Hi" },
    });
    expect(children(a.client.doc, root)).toHaveLength(1);
    expect(a.client.pendingCount).toBe(1);
    a.flush();
    expect(await confirmed).toEqual(result);
    expect(a.client.pendingCount).toBe(0);
    expect(a.client.doc).toEqual(server.doc);
  });

  it("rolls back an edit the Engine refuses", async () => {
    const server = new DocServer(registry, seedDoc());
    const viewer = harness(server, {
      actor: { kind: "user", id: "v" },
      permissions: new Set(["design.read"]),
    } as never);
    viewer.flush();
    const root = rootOf(viewer.client.doc);
    const { confirmed } = viewer.client.dispatch("node.insert", {
      parentId: root,
      node: { tag: "p" },
    });
    expect(children(viewer.client.doc, root)).toHaveLength(1);
    viewer.flush();
    await expect(confirmed).rejects.toThrow(/design.write/);
    expect(children(viewer.client.doc, root)).toHaveLength(0);
    expect(viewer.client.doc).toEqual(server.doc);
  });

  it("undoes and redoes per client", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    const root = rootOf(a.client.doc);
    a.client.dispatch("node.insert", { parentId: root, node: { tag: "h1" } });
    a.flush();
    b.flush();
    b.client.dispatch("node.insert", { parentId: root, node: { tag: "p" } });
    b.flush();
    a.flush();
    a.client.undo(); // removes only A's h1
    a.flush();
    b.flush();
    expect(children(server.doc, root).map((n) => n.tag)).toEqual(["p"]);
    a.client.redo();
    a.flush();
    b.flush();
    expect(
      children(server.doc, root)
        .map((n) => n.tag)
        .sort(),
    ).toEqual(["h1", "p"]);
    expect(b.client.doc).toEqual(server.doc);
  });

  it("applies changes from outside (a file edit) and broadcasts them", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    a.flush();
    const page = Object.values(server.doc.pages)[0]!;
    server.applyChanges(
      { kind: "system", id: "files" },
      [{ op: "patch", table: "pages", id: page.id, set: { title: "Edited" }, unset: [] }],
      "files.sync",
    );
    a.flush();
    expect(a.client.doc.pages[page.id]!.title).toBe("Edited");
  });

  it("ignores malformed messages", () => {
    const server = new DocServer(registry, seedDoc());
    const sent: ServerMessage[] = [];
    const connection = server.connect(admin, (m) => sent.push(m));
    connection.receive({ type: "command", id: "x", name: 5 });
    connection.receive("garbage");
    expect(sent.filter((m) => m.type === "reject")).toHaveLength(2);
  });
});

describe("batches", () => {
  it("is one transaction and one undo step, shown at once", async () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    const root = rootOf(a.client.doc);
    const seen: (string | undefined)[] = [];
    server.onTransaction((entry) => seen.push(entry.tx.command));
    const { confirmed, result } = a.client.dispatchBatch([
      { name: "node.insert", input: { parentId: root, node: { tag: "main" } } },
      {
        name: "node.insert",
        input: { parentId: { $ref: "steps[0].result.id" }, node: { tag: "h1", text: "Hi" } },
      },
      {
        name: "style.set",
        input: { sourceId: { $ref: "steps[1].result.id" }, declarations: { color: "navy" } },
      },
    ]);
    expect(a.client.pendingCount).toBe(1);
    expect(children(a.client.doc, root).map((n) => n.tag)).toEqual(["main"]);
    a.flush();
    b.flush();
    expect(await confirmed).toEqual(result);
    expect(seen).toEqual(["batch"]);
    expect(a.client.doc).toEqual(server.doc);
    expect(b.client.doc).toEqual(server.doc);
    expect(Object.keys(server.doc.styles)).toHaveLength(1);
    expect(a.client.history).toEqual({ undo: 1, redo: 0 });

    a.client.undo();
    a.flush();
    b.flush();
    expect(children(server.doc, root)).toEqual([]);
    expect(server.doc.styles).toEqual({});
    expect(a.client.history).toEqual({ undo: 0, redo: 1 });
    a.client.redo();
    a.flush();
    expect(children(server.doc, root).map((n) => n.tag)).toEqual(["main"]);
    expect(Object.keys(server.doc.styles)).toHaveLength(1);
    expect(seen).toEqual(["batch", "history.undo", "history.redo"]);
  });

  it("is refused whole: nothing is sent for a batch that fails here, nothing kept for one that fails there", async () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    const root = rootOf(a.client.doc);
    const sent = a.sent.length;
    expect(() =>
      a.client.dispatchBatch([
        { name: "node.insert", input: { parentId: root, node: { tag: "p" } } },
        { name: "node.remove", input: { id: "ghost" } },
      ]),
    ).toThrow(/step 1 \(node.remove\)/);
    expect(a.sent.length).toBe(sent);
    expect(children(a.client.doc, root)).toEqual([]);

    // B removes a node; A, not having heard, batches an edit of it with an insert.
    const made = a.client.dispatch("node.insert", { parentId: root, node: { tag: "div" } });
    a.flush();
    b.flush();
    const div = (made.result as { id: string }).id;
    b.client.dispatch("node.remove", { id: div });
    b.step("up");
    const before = server.doc;
    const { confirmed } = a.client.dispatchBatch([
      { name: "node.insert", input: { parentId: root, node: { tag: "p" } } },
      { name: "node.setProps", input: { id: div, set: { title: "x" } } },
    ]);
    expect(children(a.client.doc, root).map((n) => n.tag)).toEqual(["div", "p"]);
    a.flush();
    await expect(confirmed).rejects.toThrow(/step 1 \(node.setProps\)/);
    expect(server.doc).toBe(before);
    expect(a.client.doc).toEqual(server.doc);
    expect(a.mirror.doc).toEqual(a.client.doc);
    // The refused batch left no undo step behind: only the first insert is A's to undo.
    expect(a.client.history).toEqual({ undo: 1, redo: 0 });
  });

  it("runs for callers that are not sync clients, with the ids they rehearsed", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    a.flush();
    const root = rootOf(server.doc);
    const done = server.executeBatch(
      admin,
      [
        { name: "node.insert", input: { parentId: root, node: { tag: "ul" } } },
        { name: "node.insert", input: { parentId: { $ref: "steps[0].result.id" }, node: {} } },
      ],
      ["list1", "item1"],
    );
    expect(done.results).toEqual([{ id: "list1" }, { id: "item1" }]);
    expect(done.tx).toMatchObject({ command: "batch", steps: ["node.insert", "node.insert"] });
    expect(done.seq).toBe(server.seq);
    expect(apply(server.doc, done.inverse).nodes).not.toHaveProperty("list1");
    a.flush();
    expect(a.client.doc).toEqual(server.doc);
    // Not this client's edit, so not this client's to undo.
    expect(a.client.canUndo).toBe(false);
    const seq = server.seq;
    expect(() =>
      server.executeBatch(admin, [
        { name: "node.insert", input: { parentId: root, node: {} } },
        { name: "node.remove", input: { id: "ghost" } },
      ]),
    ).toThrow(/step 1/);
    expect(server.seq).toBe(seq);
  });

  it("refuses a batch too long to be one edit", () => {
    const server = new DocServer(registry, seedDoc());
    const sent: ServerMessage[] = [];
    const connection = server.connect(admin, (m) => sent.push(m));
    const steps = Array.from({ length: 501 }, () => ({ name: "node.remove", input: {} }));
    connection.receive({ type: "batch", id: "big", steps, ids: [] });
    expect(sent.at(-1)).toMatchObject({ type: "reject", id: "big", code: "invalid_message" });
  });
});

describe("undo and redo availability", () => {
  it("follows this client's own steps, at once and after the Engine answers", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    expect(a.client.canUndo).toBe(false);
    a.flush();
    b.flush();
    expect(a.client.history).toEqual({ undo: 0, redo: 0 });
    const root = rootOf(a.client.doc);

    a.client.dispatch("node.insert", { parentId: root, node: { tag: "h1" } });
    // Before the Engine has said anything: the button is already right.
    expect(a.client.history).toEqual({ undo: 1, redo: 0 });
    a.client.dispatch("node.insert", { parentId: root, node: { tag: "p" } });
    a.client.undo();
    expect(a.client.history).toEqual({ undo: 1, redo: 1 });
    a.flush();
    expect(a.client.history).toEqual({ undo: 1, redo: 1 });
    expect(a.client.canUndo && a.client.canRedo).toBe(true);

    // Someone else's edits are not this client's to undo, and take nothing away.
    b.flush();
    expect(b.client.history).toEqual({ undo: 0, redo: 0 });
    b.client.dispatch("node.insert", { parentId: root, node: { tag: "footer" } });
    b.flush();
    a.flush();
    expect(a.client.history).toEqual({ undo: 1, redo: 1 });
    expect(b.client.history).toEqual({ undo: 1, redo: 0 });

    // A new edit drops what could be redone.
    a.client.dispatch("node.insert", { parentId: root, node: { tag: "nav" } });
    expect(a.client.history).toEqual({ undo: 2, redo: 0 });
    a.flush();
    expect(a.client.history).toEqual({ undo: 2, redo: 0 });
    a.client.undo();
    a.client.undo();
    a.client.undo();
    expect(a.client.history).toEqual({ undo: 0, redo: 2 });
    a.flush();
    expect(a.client.history).toEqual({ undo: 0, redo: 2 });
  });

  it("stays right when an edit, an undo or a redo is refused", async () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    const root = rootOf(a.client.doc);
    const made = a.client.dispatch("node.insert", { parentId: root, node: { tag: "div" } });
    const div = (made.result as { id: string }).id;
    a.flush();
    b.flush();

    // A's second edit loses a race with B and is refused: one step, not two.
    b.client.dispatch("node.remove", { id: div });
    b.step("up");
    const lost = a.client.dispatch("node.setProps", { id: div, set: { title: "x" } });
    expect(a.client.history).toEqual({ undo: 2, redo: 0 });
    a.flush();
    await expect(lost.confirmed).rejects.toThrow();
    expect(a.client.history).toEqual({ undo: 1, redo: 0 });

    // The next edit that is accepted counts again.
    b.flush();
    a.client.dispatch("style.set", { sourceId: root, declarations: { color: "red" } });
    a.flush();
    expect(a.client.history).toEqual({ undo: 2, redo: 0 });

    // An undo with nothing behind it is refused and changes nothing.
    const fresh = harness(server);
    fresh.flush();
    fresh.client.undo();
    expect(fresh.client.history).toEqual({ undo: 0, redo: 0 });
    fresh.flush();
    expect(fresh.client.history).toEqual({ undo: 0, redo: 0 });
    expect(fresh.client.pendingCount).toBe(0);
  });

  it("drops a step that no longer applies, and says so in the depth", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    const root = rootOf(a.client.doc);
    const section = a.client.dispatch("node.insert", { parentId: root, node: { tag: "section" } });
    const sectionId = (section.result as { id: string }).id;
    a.flush();
    b.flush();
    // B builds inside A's section; undoing A's insert would orphan B's node.
    b.client.dispatch("node.insert", { parentId: sectionId, node: { tag: "p" } });
    b.flush();
    a.flush();
    expect(a.client.history).toEqual({ undo: 1, redo: 0 });
    const before = server.doc;
    a.client.undo();
    expect(a.client.history).toEqual({ undo: 0, redo: 1 });
    a.flush();
    expect(server.doc).toBe(before);
    expect(a.client.history).toEqual({ undo: 0, redo: 0 });
    expect(a.client.doc).toEqual(server.doc);
  });

  it("keeps no more steps than the limit", () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    a.flush();
    const root = rootOf(a.client.doc);
    for (let i = 0; i < UNDO_LIMIT + 5; i++)
      a.client.dispatch("node.setProps", { id: root, set: { title: String(i) } });
    expect(a.client.history).toEqual({ undo: UNDO_LIMIT, redo: 0 });
    a.flush();
    expect(a.client.history).toEqual({ undo: UNDO_LIMIT, redo: 0 });
  });
});

describe("change reports", () => {
  it("give the exact changes of a local edit, a remote one, and a refusal", async () => {
    const server = new DocServer(registry, seedDoc());
    const a = harness(server);
    const b = harness(server);
    a.flush();
    b.flush();
    // The welcome itself is reported: from nothing to the whole document.
    expect(a.mirror.doc).toEqual(server.doc);
    const root = rootOf(a.client.doc);

    const reports: number[] = [];
    a.client.onChanges((changes) => reports.push(changes.length));
    a.client.dispatch("node.setProps", { id: root, set: { title: "a" } });
    expect(reports).toEqual([1]);
    expect(a.mirror.doc).toEqual(a.client.doc);
    // Confirmation moves nothing, so nothing is reported.
    a.flush();
    expect(reports).toEqual([1]);

    b.flush();
    b.client.dispatch("node.insert", { parentId: root, node: { tag: "p", text: "hi" } });
    b.flush();
    a.flush();
    expect(reports).toEqual([1, 2]);
    expect(a.mirror.doc).toEqual(server.doc);

    const viewer = harness(server, {
      actor: { kind: "user", id: "v" },
      permissions: new Set(["design.read"]),
    } as never);
    viewer.flush();
    const refused = viewer.client.dispatch("node.setProps", { id: root, set: { title: "v" } });
    expect(viewer.mirror.doc).toEqual(viewer.client.doc);
    viewer.flush();
    await expect(refused.confirmed).rejects.toThrow();
    expect(viewer.mirror.doc).toEqual(server.doc);
  });
});

interface Action {
  kind: "edit" | "batch" | "up" | "down" | "undo" | "redo";
  who: number;
  op: number;
  a: number;
  b: number;
  value: string;
}

const action: fc.Arbitrary<Action> = fc.record({
  kind: fc.constantFrom("edit", "edit", "batch", "up", "down", "down", "undo", "redo"),
  who: fc.nat(2),
  op: fc.nat(7),
  a: fc.nat(),
  b: fc.nat(),
  value: fc.string({ minLength: 1, maxLength: 5 }),
});

function commandFor(client: SyncClient, s: Action): { name: string; input: unknown } {
  const ids = Object.keys(client.doc.nodes);
  const a = ids[s.a % ids.length]!;
  const b = ids[s.b % ids.length]!;
  const commands: [string, unknown][] = [
    ["node.insert", { parentId: a, index: s.b % 4, node: { tag: "div", text: s.value } }],
    ["node.move", { id: a, parentId: b, index: s.b % 4 }],
    ["node.remove", { id: a }],
    ["node.setProps", { id: a, set: { title: s.value } }],
    ["style.set", { sourceId: a, declarations: { color: s.value } }],
    ["node.setText", { id: a, text: s.value }],
    ["node.duplicate", { id: a }],
    ["node.insert", { parentId: a, node: { kind: s.b % 2 ? "comment" : "text", text: s.value } }],
  ];
  const [name, input] = commands[s.op]!;
  return { name, input };
}

function edit(client: SyncClient, s: Action): void {
  try {
    if (s.kind === "batch") {
      // An insert, something done to what it made, and whatever the dice say.
      const ids = Object.keys(client.doc.nodes);
      client.dispatchBatch([
        {
          name: "node.insert",
          input: { parentId: ids[s.b % ids.length]!, node: { tag: "section" } },
        },
        {
          name: "style.set",
          input: { sourceId: { $ref: "steps[0].result.id" }, declarations: { top: s.value } },
        },
        commandFor(client, s),
      ]);
    } else {
      const { name, input } = commandFor(client, s);
      client.dispatch(name, input);
    }
  } catch {
    // invalid against this client's current view: nothing was sent
  }
}

describe("convergence", () => {
  it("three clients with arbitrary message timing end on the same valid document", async () => {
    await fc.assert(
      fc.property(fc.array(action, { maxLength: 60 }), (actions) => {
        const server = new DocServer(registry, seedDoc());
        const peers = [harness(server), harness(server), harness(server)];
        for (const peer of peers) peer.step("down"); // welcome
        for (const s of actions) {
          const peer = peers[s.who]!;
          if (s.kind === "edit" || s.kind === "batch") edit(peer.client, s);
          else if (s.kind === "undo") peer.client.undo();
          else if (s.kind === "redo") peer.client.redo();
          else peer.step(s.kind);
          // Whatever just happened, the reported changes account for all of it.
          expect(peer.mirror.doc).toEqual(peer.client.doc);
          const { undo, redo } = peer.client.history;
          expect(undo >= 0 && redo >= 0 && undo <= UNDO_LIMIT).toBe(true);
        }
        for (let round = 0; round < 3; round++) for (const peer of peers) peer.flush();
        expect(validate(server.doc)).toEqual([]);
        for (const peer of peers) {
          expect(peer.client.pendingCount).toBe(0);
          expect(peer.client.doc).toEqual(server.doc);
          expect(peer.mirror.doc).toEqual(server.doc);
          // With nothing in flight, the depth is exactly what the Engine last reported.
          expect(peer.client.history).toEqual(peer.told());
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("history across a restart", () => {
  /** A server and its one client, with every message delivered at once. */
  function session(doc: Document, history?: unknown) {
    const server = new DocServer(registry, doc);
    const client = new SyncClient(registry, (m) => queueUp.push(m));
    const queueUp: ClientMessage[] = [];
    const queueDown: ServerMessage[] = [];
    const connection = server.connect(admin, (m) => queueDown.push(structuredClone(m)), {
      history,
    });
    const flush = () => {
      for (;;) {
        const up = queueUp.shift();
        if (up) connection.receive(structuredClone(up));
        const down = queueDown.shift();
        if (down) client.receive(down);
        if (!up && !down) return;
      }
    };
    flush();
    return { server, client, connection, flush };
  }

  /** What a host would write to storage and read back after a reload. */
  const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  it("a restored client can undo and redo what it did before", () => {
    const before = session(seedDoc());
    const root = rootOf(before.client.doc);
    before.client.dispatch("node.insert", { parentId: root, node: { tag: "h1", text: "One" } });
    before.client.dispatch("node.insert", { parentId: root, node: { tag: "p", text: "Two" } });
    before.flush();
    before.client.undo();
    before.flush();
    expect(before.client.history).toEqual({ undo: 1, redo: 1 });

    const after = session(stored(before.server.doc), stored(before.connection.exportHistory()));
    // The buttons are right from the first message.
    expect(after.client.history).toEqual({ undo: 1, redo: 1 });
    after.client.redo();
    after.flush();
    expect(children(after.server.doc, root).map((n) => n.tag)).toEqual(["h1", "p"]);
    after.client.undo();
    after.client.undo();
    after.flush();
    expect(children(after.server.doc, root)).toEqual([]);
    expect(after.client.history).toEqual({ undo: 0, redo: 2 });
    expect(validate(after.server.doc)).toEqual([]);
  });

  it("an export is a copy, and survives being stored as JSON unchanged", () => {
    const one = session(seedDoc());
    const root = rootOf(one.client.doc);
    one.client.dispatch("node.insert", { parentId: root, node: { tag: "h1" } });
    one.flush();
    const snapshot = one.connection.exportHistory();
    expect(HistorySnapshot.parse(stored(snapshot))).toEqual(snapshot);
    one.client.dispatch("node.insert", { parentId: root, node: { tag: "p" } });
    one.client.undo();
    one.flush();
    expect(snapshot.undo).toHaveLength(1);
    expect(snapshot.redo).toHaveLength(0);
  });

  it("starts with no history when the snapshot is not one", () => {
    const tooMany = {
      undo: Array.from({ length: UNDO_LIMIT + 1 }, () => ({ changes: [], label: "x" })),
      redo: [],
    };
    for (const bad of [
      null,
      "history",
      { undo: [] },
      { undo: [{ changes: [{}] }], redo: [] },
      tooMany,
    ]) {
      const one = session(seedDoc(), bad);
      expect(one.client.history).toEqual({ undo: 0, redo: 0 });
      expect(one.connection.exportHistory()).toEqual({ undo: [], redo: [] });
    }
  });

  it("restore, then undo and redo, is the same as undo and redo without the restart", async () => {
    const moves = fc.array(fc.constantFrom("undo", "undo", "redo"), { maxLength: 30 });
    await fc.assert(
      fc.property(fc.array(action, { maxLength: 40 }), moves, (actions, tail) => {
        const live = session(seedDoc());
        for (const s of actions) {
          if (s.kind === "undo") live.client.undo();
          else if (s.kind === "redo") live.client.redo();
          else edit(live.client, s);
          live.flush();
        }

        const restored = session(stored(live.server.doc), stored(live.connection.exportHistory()));
        expect(restored.client.history).toEqual(live.client.history);
        for (const move of tail) {
          for (const side of [live, restored]) {
            if (move === "undo") side.client.undo();
            else side.client.redo();
            side.flush();
          }
          expect(restored.server.doc).toEqual(live.server.doc);
          expect(restored.client.doc).toEqual(live.client.doc);
          expect(restored.client.history).toEqual(live.client.history);
          expect(restored.connection.exportHistory()).toEqual(live.connection.exportHistory());
        }
        expect(validate(restored.server.doc)).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
