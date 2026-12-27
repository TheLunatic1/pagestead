import { apply, children, subtree, validate } from "@pagestead/doc";
import { type Document, emptyDocument, Id, leafNodeId } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BatchError,
  type BatchStep,
  CommandError,
  createRegistry,
  type ExecuteResult,
} from "./index.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function run(doc: Document, name: string, input: unknown): ExecuteResult {
  return registry.execute(name, input, { doc, actor, permissions: "*" });
}

function withPage(): { doc: Document; root: string } {
  const r = run(emptyDocument(), "page.create", { path: "/", title: "Home" });
  return { doc: r.doc, root: (r.result as { rootNodeId: string }).rootNodeId };
}

describe("commands", () => {
  it("builds a nested section with styles", () => {
    const { doc, root } = withPage();
    const r = run(doc, "node.insert", {
      parentId: root,
      node: {
        tag: "section",
        styles: { display: "grid", gap: "2rem" },
        children: [
          { tag: "h1", text: "Hello" },
          { tag: "p", text: "World" },
        ],
      },
    });
    const section = children(r.doc, root)[0]!;
    expect(section.tag).toBe("section");
    expect(children(r.doc, section.id).map((n) => n.tag)).toEqual(["h1", "p"]);
    expect(
      Object.values(r.doc.styles)
        .map((s) => s.property)
        .sort(),
    ).toEqual(["display", "gap"]);
    expect(validate(r.doc)).toEqual([]);
  });

  it("inserts at an index and reorders", () => {
    let { doc, root } = withPage();
    for (const tag of ["a", "b", "c"])
      doc = run(doc, "node.insert", { parentId: root, node: { tag } }).doc;
    doc = run(doc, "node.insert", { parentId: root, index: 1, node: { tag: "x" } }).doc;
    expect(children(doc, root).map((n) => n.tag)).toEqual(["a", "x", "b", "c"]);
    const c = children(doc, root)[3]!;
    doc = run(doc, "node.move", { id: c.id, parentId: root, index: 0 }).doc;
    expect(children(doc, root).map((n) => n.tag)).toEqual(["c", "a", "x", "b"]);
  });

  it("refuses to move a node into its own descendant", () => {
    const { doc, root } = withPage();
    const r = run(doc, "node.insert", {
      parentId: root,
      node: { tag: "div", children: [{ tag: "span" }] },
    });
    const div = children(r.doc, root)[0]!;
    const span = children(r.doc, div.id)[0]!;
    expect(() => run(r.doc, "node.move", { id: div.id, parentId: span.id, index: 0 })).toThrow(
      CommandError,
    );
  });

  it("removes a subtree and its styles, and undo restores it", () => {
    const { doc, root } = withPage();
    const built = run(doc, "node.insert", {
      parentId: root,
      node: { tag: "div", styles: { color: "red" }, children: [{ tag: "p", text: "hi" }] },
    }).doc;
    const div = children(built, root)[0]!;
    const removed = run(built, "node.remove", { id: div.id });
    expect(Object.keys(removed.doc.nodes)).toEqual([root]);
    expect(removed.doc.styles).toEqual({});
    expect(apply(removed.doc, removed.inverse)).toEqual(built);
  });

  it("sets text on an element with a single text child", () => {
    const { doc, root } = withPage();
    const built = run(doc, "node.insert", { parentId: root, node: { tag: "h1", text: "Old" } }).doc;
    const h1 = children(built, root)[0]!;
    const next = run(built, "node.setText", { id: h1.id, text: "New" }).doc;
    expect(children(next, h1.id)[0]!.text).toBe("New");
  });

  it("enforces permissions and input validation", () => {
    const { doc, root } = withPage();
    expect(() =>
      registry.execute(
        "node.insert",
        { parentId: root, node: { tag: "div" } },
        { doc, actor, permissions: new Set(["content.write"]) },
      ),
    ).toThrow(/design.write/);
    expect(() => run(doc, "node.insert", { parentId: 42 })).toThrow(/invalid input/);
    expect(() => run(doc, "page.create", { path: "/" })).toThrow(/already exists/);
  });
});

const localStyles = (doc: Document, id: string) =>
  Object.values(doc.styles)
    .filter((d) => d.sourceId === id)
    .map((d) => `${d.breakpointId}${d.state} ${d.property}: ${d.value}`)
    .sort();

describe("site.update", () => {
  it("changes the name, settings, custom CSS and free config keys, and undo is exact", () => {
    const { doc } = withPage();
    const out = run(doc, "site.update", {
      name: "Acme",
      set: { locale: "en", "a.b": [1, { c: null }] },
      customCss: { classes: "* { box-sizing: border-box }", tokens: "@import url(x.css);" },
      config: { siteName: "Acme Inc" },
    });
    expect(validate(out.doc)).toEqual([]);
    expect(out.doc.site.site).toEqual({
      id: "site",
      name: "Acme",
      settings: { locale: "en", "a.b": [1, { c: null }] },
      customCss: { classes: "* { box-sizing: border-box }", tokens: "@import url(x.css);" },
      config: { siteName: "Acme Inc" },
    });
    expect(apply(out.doc, out.inverse)).toEqual(doc);

    const next = run(out.doc, "site.update", {
      unset: ["locale"],
      customCss: { tokens: null },
      config: { siteName: null },
    }).doc;
    expect(next.site.site).toMatchObject({
      name: "Acme",
      settings: { "a.b": [1, { c: null }] },
      customCss: { classes: "* { box-sizing: border-box }" },
      config: {},
    });
    expect(next.site.site!.customCss).not.toHaveProperty("tokens");
  });

  it("needs the admin permission, something to change, and a free config key", () => {
    const { doc } = withPage();
    expect(() =>
      registry.execute(
        "site.update",
        { name: "x" },
        { doc, actor, permissions: new Set(["design.write", "content.write"]) },
      ),
    ).toThrow(/admin/);
    expect(() => run(doc, "site.update", {})).toThrow(/nothing to change/);
    for (const key of ["version", "name", "settings", "breakpoints", "customCss"])
      expect(() => run(doc, "site.update", { config: { [key]: 1 } })).toThrow(/meaning of its own/);
  });
});

describe("style rules on a new node", () => {
  it("sets local styles at other breakpoints and in states with the one insert", () => {
    const { doc, root } = withPage();
    const out = run(doc, "node.insert", {
      parentId: root,
      node: {
        tag: "a",
        styles: { color: "blue" },
        styleRules: [
          { state: ":hover", declarations: { color: "navy" } },
          { breakpointId: "mobile", declarations: { display: "block", color: "black" } },
          { breakpointId: "tablet", state: ":focus", declarations: { outline: "none" } },
        ],
        children: [{ tag: "b", styleRules: [{ declarations: { "font-weight": "900" } }] }],
      },
    });
    const { id } = out.result as { id: string };
    expect(validate(out.doc)).toEqual([]);
    expect(localStyles(out.doc, id)).toEqual([
      "base color: blue",
      "base:hover color: navy",
      "mobile color: black",
      "mobile display: block",
      "tablet:focus outline: none",
    ]);
    expect(localStyles(out.doc, children(out.doc, id)[0]!.id)).toEqual(["base font-weight: 900"]);
    expect(apply(out.doc, out.inverse)).toEqual(doc);
  });

  it("refuses a rule for a breakpoint the site does not have", () => {
    const { doc, root } = withPage();
    expect(() =>
      run(doc, "node.insert", {
        parentId: root,
        node: { styleRules: [{ breakpointId: "watch", declarations: { color: "red" } }] },
      }),
    ).toThrow(/watch/);
  });
});

describe("node.duplicate", () => {
  function card() {
    const { doc, root } = withPage();
    const out = run(doc, "node.insert", {
      parentId: root,
      node: {
        tag: "article",
        props: { title: "Card" },
        styles: { padding: "8px" },
        styleRules: [{ breakpointId: "mobile", state: ":hover", declarations: { padding: "0" } }],
        children: [
          { tag: "h2", text: "Title", styles: { margin: "0" } },
          { kind: "comment", text: " body " },
          { tag: "p", text: "Body" },
        ],
      },
    });
    const after = run(out.doc, "node.insert", { parentId: root, node: { tag: "footer" } });
    return { doc: after.doc, root, id: (out.result as { id: string }).id };
  }

  /** A subtree without its ids: what a copy must share with its original. */
  const shape = (doc: Document, id: string): unknown => {
    const { id: _id, parentId: _parent, order: _order, ...node } = doc.nodes[id]!;
    return {
      node,
      styles: localStyles(doc, id),
      children: children(doc, id).map((kid) => shape(doc, kid.id)),
    };
  };

  it("copies a node, everything in it and all their local styles, right after the original", () => {
    const { doc, root, id } = card();
    const out = run(doc, "node.duplicate", { id });
    const copy = (out.result as { id: string }).id;
    expect(validate(out.doc)).toEqual([]);
    expect(children(out.doc, root).map((n) => n.id)).toEqual([
      id,
      copy,
      children(doc, root)[1]!.id,
    ]);
    expect(shape(out.doc, copy)).toEqual(shape(doc, id));
    expect(localStyles(out.doc, copy)).toEqual(["base padding: 8px", "mobile:hover padding: 0"]);
    // Nothing is shared: every node of the copy is new, and the original is untouched.
    const copied = subtree(out.doc, copy).map((n) => n.id);
    expect(copied).toHaveLength(subtree(doc, id).length);
    for (const nodeId of copied) expect(doc.nodes[nodeId]).toBeUndefined();
    for (const node of subtree(doc, id)) expect(out.doc.nodes[node.id]).toBe(node);
    // Text and comments in the copy have the ids their place gives them.
    for (const node of subtree(out.doc, copy))
      if (node.kind === "text" || node.kind === "comment")
        expect(node.id).toBe(leafNodeId(node.parentId!, node.order));
    expect(apply(out.doc, out.inverse)).toEqual(doc);
  });

  it("copies the node alone when deep is false", () => {
    const { doc, id } = card();
    const out = run(doc, "node.duplicate", { id, deep: false });
    const copy = (out.result as { id: string }).id;
    expect(children(out.doc, copy)).toEqual([]);
    expect(out.doc.nodes[copy]!.props).toEqual({ title: "Card" });
    expect(localStyles(out.doc, copy)).toEqual(["base padding: 8px", "mobile:hover padding: 0"]);
  });

  it("puts the copy where it is told to, on the same page only", () => {
    const { doc, root, id } = card();
    const footer = children(doc, root)[1]!.id;
    const heading = children(doc, id)[0]!.id;
    const out = run(doc, "node.duplicate", { id: heading, parentId: footer, index: 0 });
    const copy = (out.result as { id: string }).id;
    expect(children(out.doc, footer).map((n) => n.id)).toEqual([copy]);
    expect(localStyles(out.doc, copy)).toEqual(["base margin: 0"]);

    const first = run(doc, "node.duplicate", { id: footer, parentId: root, index: 0 });
    expect(children(first.doc, root)[0]!.id).toBe((first.result as { id: string }).id);

    const other = run(doc, "page.create", { path: "/b" });
    const otherRoot = (other.result as { rootNodeId: string }).rootNodeId;
    expect(() => run(other.doc, "node.duplicate", { id, parentId: otherRoot })).toThrow(
      CommandError,
    );
  });

  it("refuses the page root, a missing node, and a place inside a text node", () => {
    const { doc, root, id } = card();
    expect(() => run(doc, "node.duplicate", { id: root })).toThrow(/root/);
    expect(() => run(doc, "node.duplicate", { id: "ghost" })).toThrow(/does not exist/);
    const text = children(doc, children(doc, id)[0]!.id)[0]!.id;
    expect(() => run(doc, "node.duplicate", { id, parentId: text })).toThrow(CommandError);
  });
});

describe("ids", () => {
  it("gives text and comments the id their parent and order key spell", () => {
    const { doc, root } = withPage();
    const out = run(doc, "node.insert", {
      parentId: root,
      node: { tag: "p", text: "a", children: [{ kind: "comment", text: "c" }, { text: "b" }] },
    });
    const { id } = out.result as { id: string };
    expect(children(out.doc, id).map((n) => [n.id, n.kind])).toEqual([
      [`${id}.a0`, "text"],
      [`${id}.a1`, "comment"],
      [`${id}.a2`, "text"],
    ]);
    // The id stays when the node moves or its neighbours change.
    const moved = run(out.doc, "node.move", { id: `${id}.a2`, parentId: id, index: 0 }).doc;
    expect(children(moved, id).map((n) => n.id)).toEqual([`${id}.a2`, `${id}.a0`, `${id}.a1`]);
    const removed = run(moved, "node.remove", { id: `${id}.a0` }).doc;
    expect(children(removed, id).map((n) => n.id)).toEqual([`${id}.a2`, `${id}.a1`]);
  });

  it("falls back to a fresh id when the natural one is taken or too long", () => {
    const { doc, root } = withPage();
    const first = run(doc, "node.insert", { parentId: root, node: { tag: "p", text: "a" } });
    const p = (first.result as { id: string }).id;
    // Move the text away and insert another at the same place: its natural id is in use.
    const div = run(first.doc, "node.insert", { parentId: root, node: { tag: "div" } });
    const moved = run(div.doc, "node.move", {
      id: `${p}.a0`,
      parentId: (div.result as { id: string }).id,
      index: 0,
    }).doc;
    const again = run(moved, "node.insert", { parentId: p, node: { text: "b" } });
    const fresh = (again.result as { id: string }).id;
    expect(fresh).not.toBe(`${p}.a0`);
    expect(again.doc.nodes[`${p}.a0`]!.text).toBe("a");
    expect(validate(again.doc)).toEqual([]);

    let counter = 0;
    const long = registry.execute(
      "node.insert",
      { parentId: root, node: { tag: "p", text: "x" } },
      { doc, actor, permissions: "*", newId: () => `${"x".repeat(38)}${++counter}` },
    );
    const longId = (long.result as { id: string }).id;
    expect(longId).toHaveLength(39);
    expect(children(long.doc, longId)[0]!.id).toHaveLength(39);
    expect(validate(long.doc)).toEqual([]);
  });

  it("never hands out an id that a class, page or token already has", () => {
    const { doc, root } = withPage();
    doc.styleSources.c1 = { id: "c1", kind: "class", name: "card" };
    doc.tokens.t1 = { id: "t1", kind: "color", name: "brand", value: "red", modes: {} };
    const offered = ["c1", "t1", Object.keys(doc.pages)[0]!, root, "free"];
    const out = registry.execute(
      "node.insert",
      { parentId: root, node: { tag: "div" } },
      { doc, actor, permissions: "*", newId: () => offered.shift() ?? "spare" },
    );
    expect(out.result).toEqual({ id: "free" });
  });

  it("rejects ids that name members of every object", () => {
    for (const bad of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty", ""])
      expect(Id.safeParse(bad).success, bad).toBe(false);
    for (const good of ["a", "n1.a0", "x-y_Z", "0", "a.b.c"])
      expect(Id.safeParse(good).success, good).toBe(true);
    for (const bad of [".a", "a.", "a..b", "a b", "x".repeat(41)])
      expect(Id.safeParse(bad).success, bad).toBe(false);
    const { doc, root } = withPage();
    expect(() => run(doc, "node.remove", { id: "__proto__" })).toThrow(/invalid input/);
    expect(() =>
      run(doc, "node.insert", { parentId: root, node: { classes: ["constructor"] } }),
    ).toThrow(/invalid input/);
  });

  it("validate refuses a node and a class with the same id", () => {
    const { doc, root } = withPage();
    const bad = structuredClone(doc);
    bad.styleSources[root] = { id: root, kind: "class", name: "clash" };
    expect(validate(bad).map((issue) => issue.message)).toContainEqual(
      expect.stringContaining("a class has the same id"),
    );
  });
});

describe("batches", () => {
  const options = (doc: Document) => {
    let counter = 0;
    return { doc, actor, permissions: "*" as const, newId: () => `b${++counter}`, now: () => 5 };
  };

  it("runs steps in order as one transaction, with references to earlier results", () => {
    const { doc, root } = withPage();
    const out = registry.executeBatch(
      [
        { name: "node.insert", input: { parentId: root, node: { tag: "main" } } },
        {
          name: "node.insert",
          input: { parentId: { $ref: "steps[0].result.id" }, node: { tag: "h1", text: "Hi" } },
        },
        {
          name: "style.set",
          input: { sourceId: { $ref: "steps[1].result.id" }, declarations: { color: "navy" } },
        },
        { name: "node.duplicate", input: { id: { $ref: "steps[1].result.id" } } },
      ],
      options(doc),
    );
    expect(out.result).toEqual([{ id: "b1" }, { id: "b2" }, null, { id: "b3" }]);
    expect(validate(out.doc)).toEqual([]);
    expect(children(out.doc, "b1").map((n) => n.id)).toEqual(["b2", "b3"]);
    expect(localStyles(out.doc, "b3")).toEqual(["base color: navy"]);
    expect(out.transaction).toMatchObject({
      command: "batch",
      steps: ["node.insert", "node.insert", "style.set", "node.duplicate"],
      actor,
      time: 5,
    });
    expect(apply(doc, out.transaction.changes)).toEqual(out.doc);
    // One inverse takes the whole batch back.
    expect(apply(out.doc, out.inverse)).toEqual(doc);
  });

  it("applies nothing when a step fails, and says which", () => {
    const { doc, root } = withPage();
    const steps: BatchStep[] = [
      { name: "node.insert", input: { parentId: root, node: { tag: "div" } } },
      { name: "node.remove", input: { id: "ghost" } },
      { name: "node.insert", input: { parentId: root, node: { tag: "p" } } },
    ];
    const before = structuredClone(doc);
    let thrown: unknown;
    try {
      registry.executeBatch(steps, options(doc));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BatchError);
    expect(thrown).toMatchObject({ index: 1, command: "node.remove", code: "rejected" });
    expect((thrown as BatchError).message).toBe("step 1 (node.remove): node ghost does not exist");
    expect(doc).toEqual(before);
  });

  it("checks every step's permission and input, and its references", () => {
    const { doc, root } = withPage();
    const insert = { name: "node.insert", input: { parentId: root, node: {} } };
    expect(() =>
      registry.executeBatch([insert, { name: "site.update", input: { name: "x" } }], {
        doc,
        actor,
        permissions: new Set(["design.write"]),
      }),
    ).toThrow(/step 1 \(site.update\).*admin/);
    expect(() => registry.executeBatch([], options(doc))).toThrow(/at least one step/);
    expect(() => registry.executeBatch([{ name: "nope", input: {} }], options(doc))).toThrow(
      /unknown command/,
    );
    for (const [ref, message] of [
      ["steps[0].result.id", /can only refer to earlier steps/],
      ["steps[1].result.id", /can only refer to earlier steps/],
      ["result.id", /write it as steps\[N\]/],
    ] as const)
      expect(() =>
        registry.executeBatch(
          [{ name: "node.remove", input: { id: { $ref: ref } } }, insert],
          options(doc),
        ),
      ).toThrow(message);
    expect(() =>
      registry.executeBatch(
        [insert, { name: "node.remove", input: { id: { $ref: "steps[0].result.constructor" } } }],
        options(doc),
      ),
    ).toThrow(/found nothing/);
  });

  it("cannot be shadowed by a command named batch", () => {
    const fresh = createRegistry();
    expect(() => fresh.register({ ...fresh.get("node.remove")!, name: "batch" })).toThrow(/batch/);
  });
});

/** A random command against whatever the document currently holds. */
interface Step {
  kind: string;
  a: number;
  b: number;
  index: number;
  value: string;
}
const step: fc.Arbitrary<Step> = fc.record({
  kind: fc.constantFrom(
    "insert",
    "insert",
    "leaf",
    "move",
    "remove",
    "duplicate",
    "copyTo",
    "props",
    "text",
    "style",
    "unstyle",
    "site",
  ),
  a: fc.nat(),
  b: fc.nat(),
  index: fc.nat(6),
  value: fc.string({ minLength: 1, maxLength: 6 }),
});

function command(doc: Document, s: Step): BatchStep {
  const ids = Object.keys(doc.nodes);
  const a = ids[s.a % ids.length]!;
  const b = ids[s.b % ids.length]!;
  const input: Record<string, [string, unknown]> = {
    insert: [
      "node.insert",
      {
        parentId: a,
        index: s.index,
        node: {
          tag: "div",
          text: s.value,
          styleRules: [{ breakpointId: "mobile", state: ":hover", declarations: { top: s.value } }],
        },
      },
    ],
    leaf: [
      "node.insert",
      { parentId: a, index: s.index, node: { kind: s.b % 2 ? "comment" : "text", text: s.value } },
    ],
    move: ["node.move", { id: a, parentId: b, index: s.index }],
    remove: ["node.remove", { id: a }],
    duplicate: ["node.duplicate", { id: a, deep: s.b % 3 !== 0 }],
    copyTo: ["node.duplicate", { id: a, parentId: b, index: s.index }],
    props: ["node.setProps", { id: a, set: { title: s.value }, unset: ["hidden"] }],
    text: ["node.setText", { id: a, text: s.value }],
    style: ["style.set", { sourceId: a, state: ":hover", declarations: { color: s.value } }],
    unstyle: ["style.unset", { sourceId: a, state: ":hover", properties: ["color"] }],
    site: ["site.update", { name: s.value, set: { [s.value]: s.index } }],
  };
  const [name, payload] = input[s.kind]!;
  return { name, input: payload };
}

function attempt(doc: Document, s: Step): ExecuteResult | undefined {
  const { name, input } = command(doc, s);
  try {
    return run(doc, name, input);
  } catch (error) {
    if (error instanceof CommandError && error.code === "rejected") return undefined;
    throw error;
  }
}

describe("properties", () => {
  it("any command sequence keeps the document valid, and undo is exact", async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let { doc } = withPage();
        const history: { before: Document; result: ExecuteResult }[] = [];
        for (const s of steps) {
          const result = attempt(doc, s);
          if (!result) continue;
          history.push({ before: doc, result });
          doc = result.doc;
          expect(validate(doc)).toEqual([]);
        }
        // Undo everything, newest first: every intermediate state must come back exactly.
        for (const { before, result } of history.reverse()) {
          doc = apply(doc, result.inverse);
          expect(doc).toEqual(before);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("a batch is its steps run one by one: same document, same changes, one exact undo", async () => {
    await fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 25 }), (steps) => {
        const start = withPage().doc;
        // Run one by one first; that also decides which steps make a batch that succeeds.
        let counter = 0;
        const newId = () => `s${++counter}`;
        let doc = start;
        const accepted: BatchStep[] = [];
        const changes = [];
        const results = [];
        for (const s of steps) {
          const next = command(doc, s);
          try {
            const done = registry.execute(next.name, next.input, {
              doc,
              actor,
              permissions: "*",
              newId,
            });
            doc = done.doc;
            accepted.push(next);
            changes.push(...done.transaction.changes);
            results.push(done.result ?? null);
          } catch (error) {
            if (!(error instanceof CommandError && error.code === "rejected")) throw error;
          }
        }
        if (accepted.length === 0) return;
        counter = 0;
        const batch = registry.executeBatch(accepted, {
          doc: start,
          actor,
          permissions: "*",
          newId,
        });
        expect(batch.doc).toEqual(doc);
        expect(batch.transaction.changes).toEqual(changes);
        expect(batch.transaction.steps).toEqual(accepted.map((s) => s.name));
        expect(batch.result).toEqual(results);
        expect(validate(batch.doc)).toEqual([]);
        expect(apply(batch.doc, batch.inverse)).toEqual(start);

        // With a step that cannot run anywhere in it, nothing is applied at all.
        const at = steps[0]!.a % (accepted.length + 1);
        const broken = [...accepted];
        broken.splice(at, 0, { name: "node.remove", input: { id: "ghost" } });
        const before = structuredClone(start);
        expect(() =>
          registry.executeBatch(broken, { doc: start, actor, permissions: "*" }),
        ).toThrow(BatchError);
        expect(start).toEqual(before);
      }),
      { numRuns: 300 },
    );
  });

  it("replaying the change log on a fresh replica gives the same document", async () => {
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let { doc } = withPage();
        const start = doc;
        const log = [];
        for (const s of steps) {
          const result = attempt(doc, s);
          if (!result) continue;
          log.push(...result.transaction.changes);
          doc = result.doc;
        }
        expect(apply(start, log)).toEqual(doc);
      }),
      { numRuns: 200 },
    );
  });
});
