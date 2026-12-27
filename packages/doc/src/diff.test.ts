import { type Change, type Document, emptyDocument, type JsonValue } from "@pagestead/schema";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { apply } from "./apply.ts";
import { diff } from "./diff.ts";
import { validate } from "./invariants.ts";

const RUNS = Number(process.env.CMS_FC_RUNS ?? 1000);

const id = fc.constantFrom("a", "b", "c", "d", "e", "f");
const key = fc.oneof(
  fc.constantFrom("href", "title", "a.b", "", "x"),
  fc.string({ maxLength: 3 }).filter((k) => k !== "__proto__"),
);
const json: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constantFrom<JsonValue>(null, true, false, 0, -0, 1, "", "x"),
  fc.string({ maxLength: 4 }),
  fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 3 }),
  fc.dictionary(key, fc.integer({ min: 0, max: 3 }), { maxKeys: 2, noNullPrototype: true }),
);
const map = fc.dictionary(key, json, { maxKeys: 4, noNullPrototype: true });
const text = fc.constantFrom("", "x", "y", "long text");

function table<T>(record: fc.Arbitrary<T>): fc.Arbitrary<Record<string, T>> {
  return fc
    .uniqueArray(fc.tuple(id, record), { selector: ([k]) => k, maxLength: 5 })
    .map((entries) => Object.fromEntries(entries.map(([k, r]) => [k, { ...r, id: k }])));
}

// Records of the right shape with arbitrary content. They need not form a valid document:
// diff and apply are total.
const document: fc.Arbitrary<Document> = fc
  .record({
    pages: table(
      fc.record(
        {
          path: text.map((t) => `/${t}`),
          title: text,
          meta: map,
          rootNodeId: id,
          collectionId: id,
        },
        { requiredKeys: ["path", "title", "meta", "rootNodeId"] },
      ),
    ),
    nodes: table(
      fc.record(
        {
          pageId: id,
          parentId: fc.option(id),
          order: fc.constantFrom("a0", "a1", "a2"),
          kind: fc.constantFrom("element", "text"),
          tag: fc.constantFrom("div", "p"),
          text,
          props: map,
          bindings: fc.dictionary(key, text, { maxKeys: 2, noNullPrototype: true }),
          classes: fc.array(id, { maxLength: 3 }),
        },
        { requiredKeys: ["pageId", "parentId", "order", "kind", "props", "bindings", "classes"] },
      ),
    ),
    styleSources: table(fc.record({ kind: fc.constant("class"), name: fc.constantFrom("a", "b") })),
    styles: table(
      fc.record({ sourceId: id, breakpointId: id, state: text, property: text, value: text }),
    ),
    breakpoints: table(
      fc.record(
        {
          label: text,
          minWidth: fc.integer({ min: 1, max: 3 }),
          maxWidth: fc.integer({ min: 1, max: 3 }),
        },
        { requiredKeys: ["label"] },
      ),
    ),
    tokens: table(
      fc.record({
        kind: fc.constantFrom("color", "size"),
        name: fc.constantFrom("a", "b"),
        value: text,
        modes: fc.dictionary(fc.constantFrom("dark", "light"), text, { noNullPrototype: true }),
      }),
    ),
  })
  .map((tables) => ({ version: 1, ...tables }) as unknown as Document);

test("apply(from, diff(from, to)) equals to", async () => {
  await fc.assert(
    fc.property(document, document, (from, to) => {
      const changes = diff(from, to);
      expect(apply(from, changes)).toStrictEqual(to);
      // Nothing is said twice: at most one change per record.
      const touched = changes.map((c) => `${c.table}/${c.id}`);
      expect(new Set(touched).size).toBe(touched.length);
    }),
    { numRuns: RUNS },
  );
});

test("the diff of a document with itself, or with an equal copy, is empty", async () => {
  await fc.assert(
    fc.property(document, (doc) => {
      expect(diff(doc, doc)).toEqual([]);
      expect(diff(doc, structuredClone(doc))).toEqual([]);
    }),
    { numRuns: RUNS },
  );
});

test("a diff says no more than the changes that were made", async () => {
  // Apply random patches, then check the diff touches only what they touched.
  const edit = fc.record({
    target: fc.constantFrom(
      { table: "nodes" as const, field: "props" },
      { table: "pages" as const, field: "meta" },
    ),
    id,
    key,
    value: json,
  });
  await fc.assert(
    fc.property(document, fc.array(edit, { maxLength: 4 }), (from, edits) => {
      const made: Change[] = edits.map((e) => ({
        op: "patch",
        table: e.target.table,
        id: e.id,
        set: { [`${e.target.field}.${e.key}`]: e.value },
        unset: [],
      }));
      const to = apply(from, made);
      const changes = diff(from, to);
      expect(apply(from, changes)).toStrictEqual(to);
      const allowed = new Set(
        edits.map((e) => `${e.target.table}/${e.id}/${e.target.field}.${e.key}`),
      );
      for (const change of changes) {
        expect(change.op).toBe("patch");
        if (change.op !== "patch") continue;
        expect(change.unset).toEqual([]);
        for (const path of Object.keys(change.set))
          expect(allowed.has(`${change.table}/${change.id}/${path}`)).toBe(true);
      }
    }),
    { numRuns: RUNS },
  );
});

test("patches name fields and map entries, not whole records", () => {
  const from = emptyDocument();
  from.pages.p = { id: "p", path: "/", title: "Home", meta: { a: 1, b: 2 }, rootNodeId: "r" };
  from.nodes.r = {
    id: "r",
    pageId: "p",
    parentId: null,
    order: "a0",
    kind: "element",
    tag: "body",
    props: { id: "x", lang: "en" },
    bindings: {},
    classes: [],
  };
  const to = structuredClone(from);
  to.pages.p!.title = "Start";
  to.pages.p!.meta = { a: 1, c: 3 };
  to.nodes.r!.props = { id: "y", lang: "en" };
  delete to.nodes.r!.tag;
  to.nodes.r!.classes = ["k"];
  delete to.breakpoints.mobile;
  to.tokens.t = { id: "t", kind: "color", name: "brand", value: "red", modes: {} };

  expect(diff(from, to)).toEqual([
    { op: "put", table: "tokens", id: "t", value: to.tokens.t },
    {
      op: "patch",
      table: "nodes",
      id: "r",
      set: { "props.id": "y", classes: ["k"] },
      unset: ["tag"],
    },
    {
      op: "patch",
      table: "pages",
      id: "p",
      set: { title: "Start", "meta.c": 3 },
      unset: ["meta.b"],
    },
    { op: "del", table: "breakpoints", id: "mobile" },
  ]);
});

test("subtrees go in parents first and come out children first", () => {
  const empty = emptyDocument();
  const full = emptyDocument();
  full.pages.p = { id: "p", path: "/", title: "", meta: {}, rootNodeId: "r" };
  const node = (id: string, parentId: string | null) => ({
    id,
    pageId: "p",
    parentId,
    order: "a0",
    kind: "element" as const,
    tag: "div",
    props: {},
    bindings: {},
    classes: [],
  });
  // Keys deliberately in an order that is neither.
  full.nodes = { leaf: node("leaf", "mid"), r: node("r", null), mid: node("mid", "r") };
  expect(validate(full)).toEqual([]);

  const nodeIds = (changes: Change[]) =>
    changes.filter((c) => c.table === "nodes").map((c) => c.id);
  expect(nodeIds(diff(empty, full))).toEqual(["r", "mid", "leaf"]);
  expect(nodeIds(diff(full, empty))).toEqual(["leaf", "mid", "r"]);
});
