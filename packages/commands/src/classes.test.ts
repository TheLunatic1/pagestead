import { apply, validate } from "@pagestead/doc";
import { emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;

describe("class commands", () => {
  it("creates, applies, renames and removes a class, and undo restores it", () => {
    let doc = registry.execute("page.create", { path: "/" }, { doc: emptyDocument(), ...opts }).doc;
    const root = Object.values(doc.pages)[0]!.rootNodeId;
    const created = registry.execute(
      "class.create",
      { name: "btn", declarations: { padding: "1rem" } },
      { doc, ...opts },
    );
    const classId = (created.result as { id: string }).id;
    doc = created.doc;
    expect(() => registry.execute("class.create", { name: "btn" }, { doc, ...opts })).toThrow(
      /already exists/,
    );
    doc = registry.execute(
      "node.setClasses",
      { id: root, classes: [classId] },
      { doc, ...opts },
    ).doc;
    doc = registry.execute("class.rename", { id: classId, name: "button" }, { doc, ...opts }).doc;
    expect(doc.styleSources[classId]!.name).toBe("button");
    const removed = registry.execute("class.remove", { id: classId }, { doc, ...opts });
    expect(removed.doc.nodes[root]!.classes).toEqual([]);
    expect(removed.doc.styles).toEqual({});
    expect(validate(removed.doc)).toEqual([]);
    expect(apply(removed.doc, removed.inverse)).toEqual(doc);
  });
});

describe("json exactness", () => {
  it("stores a prop value the way JSON will save it", () => {
    let doc = registry.execute("page.create", { path: "/" }, { doc: emptyDocument(), ...opts }).doc;
    const root = Object.values(doc.pages)[0]!.rootNodeId;
    doc = registry.execute(
      "node.setProps",
      { id: root, set: { tabindex: -0 } },
      { doc, ...opts },
    ).doc;
    expect(Object.is(doc.nodes[root]!.props.tabindex, 0)).toBe(true);
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });
});
