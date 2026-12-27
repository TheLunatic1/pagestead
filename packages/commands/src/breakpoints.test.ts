import { apply, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { createRegistry, type ExecuteResult } from "./index.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function run(doc: Document, name: string, input: unknown): ExecuteResult {
  return registry.execute(name, input, { doc, actor, permissions: "*" });
}

/** A page whose root is styled at base, tablet and mobile. */
function styled(): { doc: Document; root: string } {
  const created = run(emptyDocument(), "page.create", { path: "/" });
  const root = (created.result as { rootNodeId: string }).rootNodeId;
  let doc = created.doc;
  const set = (breakpointId: string, declarations: Record<string, string>, state = "") =>
    run(doc, "style.set", { sourceId: root, breakpointId, state, declarations }).doc;
  doc = set("base", { color: "black", padding: "32px" });
  doc = set("tablet", { padding: "16px", gap: "8px" });
  doc = set("mobile", { padding: "8px", color: "red" });
  doc = set("mobile", { color: "blue" }, ":hover");
  return { doc, root };
}

const declared = (doc: Document) =>
  Object.values(doc.styles)
    .map((d) => `${d.breakpointId}${d.state} ${d.property}: ${d.value}`)
    .sort();

describe("breakpoint.add", () => {
  it("adds a breakpoint with an id made from its label", () => {
    const done = run(emptyDocument(), "breakpoint.add", { label: "Small laptop", maxWidth: 1279 });
    expect(done.result).toEqual({ id: "small-laptop" });
    expect(done.doc.breakpoints["small-laptop"]).toEqual({
      id: "small-laptop",
      label: "Small laptop",
      maxWidth: 1279,
    });
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(emptyDocument());
  });

  it("gives a new id when the label's is taken or cannot be one", () => {
    const doc = emptyDocument();
    const taken = run(doc, "breakpoint.add", { label: "Mobile", maxWidth: 479 });
    expect((taken.result as { id: string }).id).not.toBe("mobile");
    const symbols = run(doc, "breakpoint.add", { label: "☎", minWidth: 1600 });
    expect(Object.keys(symbols.doc.breakpoints)).toHaveLength(4);
    const named = run(doc, "breakpoint.add", { label: "Wide", minWidth: 1600, id: "xl" });
    expect(named.doc.breakpoints.xl).toEqual({ id: "xl", label: "Wide", minWidth: 1600 });
  });

  it("refuses no width, an empty range, widths already used, and a taken id", () => {
    const doc = emptyDocument();
    expect(() => run(doc, "breakpoint.add", { label: "X" })).toThrow(/needs a maximum/);
    expect(() => run(doc, "breakpoint.add", { label: "X", minWidth: 900, maxWidth: 800 })).toThrow(
      /larger than/,
    );
    expect(() => run(doc, "breakpoint.add", { label: "X", maxWidth: 767 })).toThrow(
      /Mobile already/,
    );
    expect(() => run(doc, "breakpoint.add", { label: "X", maxWidth: 500, id: "tablet" })).toThrow(
      /already exists/,
    );
    expect(() => run(doc, "breakpoint.add", { label: " ", maxWidth: 500 })).toThrow(
      /invalid input/,
    );
    expect(() => run(doc, "breakpoint.add", { label: "X", maxWidth: 0 })).toThrow(/invalid input/);
  });
});

describe("breakpoint.update", () => {
  it("renames and changes widths; undo restores", () => {
    const doc = emptyDocument();
    const done = run(doc, "breakpoint.update", { id: "tablet", label: "iPad", maxWidth: 1024 });
    expect(done.doc.breakpoints.tablet).toEqual({ id: "tablet", label: "iPad", maxWidth: 1024 });
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("turns a max-width breakpoint into a min-width one", () => {
    const done = run(emptyDocument(), "breakpoint.update", {
      id: "tablet",
      maxWidth: null,
      minWidth: 1600,
    });
    expect(done.doc.breakpoints.tablet).toEqual({ id: "tablet", label: "Tablet", minWidth: 1600 });
    expect(apply(done.doc, done.inverse)).toEqual(emptyDocument());
  });

  it("renames base but gives it no width", () => {
    const doc = emptyDocument();
    expect(
      run(doc, "breakpoint.update", { id: "base", label: "Laptop" }).doc.breakpoints.base,
    ).toEqual({ id: "base", label: "Laptop" });
    expect(() => run(doc, "breakpoint.update", { id: "base", maxWidth: 1200 })).toThrow(
      /no widths/,
    );
  });

  it("refuses to leave a breakpoint without a width, or with another's widths", () => {
    const doc = emptyDocument();
    expect(() => run(doc, "breakpoint.update", { id: "tablet", maxWidth: null })).toThrow(
      /needs a/,
    );
    expect(() => run(doc, "breakpoint.update", { id: "tablet", maxWidth: 767 })).toThrow(/already/);
    expect(() => run(doc, "breakpoint.update", { id: "tablet", maxWidth: 991 })).toThrow(/nothing/);
    expect(() => run(doc, "breakpoint.update", { id: "nope", label: "x" })).toThrow(
      /does not exist/,
    );
  });
});

describe("breakpoint.remove", () => {
  it("deletes the breakpoint with its styles as one step that undo restores", () => {
    const { doc } = styled();
    const done = run(doc, "breakpoint.remove", { id: "mobile" });
    expect(done.doc.breakpoints.mobile).toBeUndefined();
    expect(declared(done.doc)).toEqual([
      "base color: black",
      "base padding: 32px",
      "tablet gap: 8px",
      "tablet padding: 16px",
    ]);
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("moves its styles to another breakpoint, where that one's own values stay", () => {
    const { doc } = styled();
    const done = run(doc, "breakpoint.remove", { id: "mobile", moveStylesTo: "tablet" });
    expect(declared(done.doc)).toEqual([
      "base color: black",
      "base padding: 32px",
      "tablet color: red",
      "tablet gap: 8px",
      "tablet padding: 16px",
      "tablet:hover color: blue",
    ]);
    expect(validate(done.doc)).toEqual([]);
    expect(apply(done.doc, done.inverse)).toEqual(doc);
  });

  it("keeps base, and needs a real place to move styles to", () => {
    const { doc } = styled();
    expect(() => run(doc, "breakpoint.remove", { id: "base" })).toThrow(/cannot be removed/);
    expect(() => run(doc, "breakpoint.remove", { id: "mobile", moveStylesTo: "mobile" })).toThrow(
      /being removed/,
    );
    expect(() => run(doc, "breakpoint.remove", { id: "mobile", moveStylesTo: "nope" })).toThrow(
      /does not exist/,
    );
    expect(registry.get("breakpoint.remove")!.destructive).toBe(true);
  });
});
