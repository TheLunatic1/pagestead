import { createRegistry } from "@pagestead/commands";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { attachableClasses } from "./class-list.ts";

const registry = createRegistry();
const run = (doc: Document, name: string, input: unknown) =>
  registry.execute(name, input, { doc, actor: { kind: "user", id: "t" }, permissions: "*" });

describe("attachableClasses", () => {
  it("offers the classes the element lacks, by name, and never a base element style", () => {
    let doc = run(emptyDocument(), "page.create", { path: "/" }).doc;
    const root = Object.values(doc.pages)[0]!.rootNodeId;
    doc = run(doc, "baseStyle.set", { tag: "h1", declarations: { color: "red" } }).doc;
    const made: Record<string, string> = {};
    for (const name of ["zeta", "card", "btn"]) {
      const done = run(doc, "class.create", { name, declarations: {} });
      doc = done.doc;
      made[name] = (done.result as { id: string }).id;
    }
    const node = run(doc, "node.insert", {
      parentId: root,
      node: { tag: "h1", classes: [made.card] },
    });
    doc = node.doc;

    expect(attachableClasses(doc, (node.result as { id: string }).id)).toEqual([
      `${made.btn}\nbtn`,
      `${made.zeta}\nzeta`,
    ]);
    // Nothing selected: every class, still without <h1>'s base style.
    expect(attachableClasses(doc, undefined).map((line) => line.split("\n")[1])).toEqual([
      "btn",
      "card",
      "zeta",
    ]);
  });
});
