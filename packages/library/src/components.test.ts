import { createRegistry } from "@pagestead/commands";
import { apply, children, componentRoot, instancesOf, slotFills, validate } from "@pagestead/doc";
import { type Document, emptyDocument, variantSourceId } from "@pagestead/schema";
import { parseSite, serializeSite } from "@pagestead/source";
import { describe, expect, it } from "vitest";
import { getLibraryItem, libraryNode, STARTER_COMPONENTS, starterSteps } from "./index.ts";

const registry = createRegistry();
const options = { actor: { kind: "system", id: "test" }, permissions: "*" } as const;

function site(): { doc: Document; rootId: string } {
  const made = registry.execute(
    "page.create",
    { path: "/", title: "Home" },
    { doc: emptyDocument(), ...options },
  );
  return { doc: made.doc, rootId: (made.result as { rootNodeId: string }).rootNodeId };
}

function place(doc: Document, rootId: string, id: string) {
  const starter = STARTER_COMPONENTS.find((entry) => entry.id === id)!;
  const { steps } = starterSteps(
    starter,
    doc,
    { parentId: rootId },
    libraryNode(starter, doc, "t"),
  );
  return { starter, steps, done: registry.executeBatch(steps, { doc, ...options }) };
}

describe("starter components", () => {
  it.each(STARTER_COMPONENTS.map((starter) => [starter.id]))(
    "%s: the first use makes the component and one instance, as one transaction",
    (id) => {
      const { doc, rootId } = site();
      const { starter, done } = place(doc, rootId, id);
      expect(validate(done.doc)).toEqual([]);
      const component = done.doc.components[id]!;
      expect(component.name).toBe(starter.name);
      expect(component.props.map((prop) => prop.name)).toEqual(starter.props.map((p) => p.name));
      expect(component.slots.map((slot) => slot.name)).toEqual(starter.slots.map((s) => s.name));
      expect(component.variants.map((look) => look.name)).toEqual(
        starter.variants.map((look) => look.name),
      );
      const instances = instancesOf(done.doc, id);
      expect(instances).toHaveLength(1);
      expect(children(done.doc, rootId).map((node) => node.id)).toEqual([instances[0]!.id]);
      // Every slot of the instance holds content of its own from the start.
      const fills = slotFills(done.doc, instances[0]!.id);
      for (const slot of component.slots)
        expect(children(done.doc, fills.get(slot.name)!.id).length).toBeGreaterThan(0);
      // One inverse takes all of it back.
      expect(apply(done.doc, done.inverse)).toEqual(doc);
      const files = serializeSite(done.doc);
      expect(parseSite(files).components[id]).toEqual(component);
    },
  );

  it("the second use is one more instance and nothing else", () => {
    const { doc, rootId } = site();
    const first = place(doc, rootId, "button").done.doc;
    const { steps, done } = place(first, rootId, "button");
    expect(steps.map((step) => step.name)).toEqual(["instance.insert"]);
    expect(instancesOf(done.doc, "button")).toHaveLength(2);
    expect(Object.keys(done.doc.components)).toEqual(["button"]);
  });

  it("a variant holds exactly what tells its item from the default one", () => {
    const { doc, rootId } = site();
    const done = place(doc, rootId, "button").done.doc;
    const component = done.components.button!;
    const root = componentRoot(done, component)!;
    const ghost = component.variants.find((look) => look.name === "Ghost")!;
    const source = variantSourceId(root.id, ghost.id);
    const declared = Object.values(done.styles).filter((decl) => decl.sourceId === source);
    const item = getLibraryItem("button-ghost")!.node;
    const base = declared.filter((decl) => decl.state === "");
    expect(Object.fromEntries(base.map((decl) => [decl.property, decl.value]))).toEqual({
      border: item.styles!.border,
      "background-color": item.styles!["background-color"],
      color: item.styles!.color,
    });
    const hover = declared.filter((decl) => decl.state === ":hover");
    expect(Object.fromEntries(hover.map((decl) => [decl.property, decl.value]))).toEqual({
      "background-color": item.styleRules![0]!.declarations["background-color"],
      filter: "initial",
      transform: "initial",
      "box-shadow": "initial",
    });
  });
});
