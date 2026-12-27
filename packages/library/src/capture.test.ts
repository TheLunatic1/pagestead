import { createRegistry } from "@pagestead/commands";
import { children, subtree, validate } from "@pagestead/doc";
import { type Document, emptyDocument, type JsonValue } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { captureNode, LIBRARY, libraryNode, usesClasses } from "./index.ts";

const registry = createRegistry();
const actor = { kind: "user", id: "test" } as const;

function harness() {
  const state = { doc: emptyDocument() };
  const run = (name: string, input: unknown): JsonValue | undefined => {
    const out = registry.execute(name, input, { doc: state.doc, actor, permissions: "*" });
    state.doc = out.doc;
    return out.result;
  };
  const page = run("page.create", { path: "/" }) as { rootNodeId: string };
  const id = (result: JsonValue | undefined) => (result as { id: string }).id;
  return { state, run, id, bodyId: page.rootNodeId };
}

/** Local declarations of a node as "breakpoint|state|property" -> value. */
function declarations(doc: Document, nodeId: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of Object.values(doc.styles))
    if (decl.sourceId === nodeId)
      out[`${decl.breakpointId}|${decl.state}|${decl.property}`] = decl.value;
  return out;
}

/** A subtree with ids taken out: kinds, tags, text, props and each node's declarations. */
function picture(doc: Document, id: string): unknown {
  return subtree(doc, id).map((node) => ({
    depth: (() => {
      let depth = 0;
      for (let up = node.parentId; up && up !== id; up = doc.nodes[up]?.parentId ?? null) depth++;
      return node.id === id ? -1 : depth;
    })(),
    kind: node.kind,
    tag: node.tag,
    text: node.text,
    props: node.props,
    styles: declarations(doc, node.id),
  }));
}

describe("captureNode", () => {
  it("captures structure, text, props and styles at every breakpoint and state", () => {
    const h = harness();
    const card = h.id(
      h.run("node.insert", {
        parentId: h.bodyId,
        node: {
          tag: "a",
          props: { href: "/pricing" },
          styles: { color: "#111111", padding: "16px" },
          children: [
            { tag: "strong", text: "Plans" },
            { kind: "text", text: " from $9" },
            { kind: "comment", text: "price is monthly" },
            { tag: "br" },
          ],
        },
      }),
    );
    h.run("style.set", {
      sourceId: card,
      breakpointId: "mobile",
      declarations: { padding: "8px" },
    });
    h.run("style.set", { sourceId: card, state: ":hover", declarations: { color: "#ff7500" } });
    h.run("style.set", {
      sourceId: card,
      breakpointId: "tablet",
      state: ":focus-visible",
      declarations: { outline: "2px solid" },
    });

    const captured = captureNode(h.state.doc, card)!;
    expect(captured).toEqual({
      tag: "a",
      props: { href: "/pricing" },
      styles: { color: "#111111", padding: "16px" },
      styleRules: [
        { breakpointId: "base", state: ":hover", declarations: { color: "#ff7500" } },
        { breakpointId: "mobile", state: "", declarations: { padding: "8px" } },
        { breakpointId: "tablet", state: ":focus-visible", declarations: { outline: "2px solid" } },
      ],
      children: [
        { tag: "strong", children: [{ kind: "text", text: "Plans" }] },
        { kind: "text", text: " from $9" },
        { kind: "comment", text: "price is monthly" },
        { tag: "br" },
      ],
    });

    // Inserting the capture gives a copy that differs from the original in ids only.
    const copy = h.id(h.run("node.insert", { parentId: h.bodyId, node: captured }));
    expect(validate(h.state.doc)).toEqual([]);
    expect(picture(h.state.doc, copy)).toEqual(picture(h.state.doc, card));
  });

  it("round-trips every built-in item", () => {
    for (const item of LIBRARY) {
      const h = harness();
      const first = h.id(
        h.run("node.insert", { parentId: h.bodyId, node: libraryNode(item, h.state.doc) }),
      );
      const captured = captureNode(h.state.doc, first)!;
      const second = h.id(h.run("node.insert", { parentId: h.bodyId, node: captured }));
      expect(picture(h.state.doc, second), item.id).toEqual(picture(h.state.doc, first));
    }
  });

  it("writes what classes declare onto the node, and names no class", () => {
    const h = harness();
    const base = (h.run("class.create", { name: "btn" }) as { id: string }).id;
    const tone = (h.run("class.create", { name: "btn-dark" }) as { id: string }).id;
    h.run("style.set", {
      sourceId: base,
      declarations: { padding: "12px", color: "#000000", "border-radius": "8px" },
    });
    h.run("style.set", { sourceId: base, state: ":hover", declarations: { opacity: "0.8" } });
    h.run("style.set", {
      sourceId: base,
      breakpointId: "mobile",
      declarations: { padding: "6px" },
    });
    h.run("style.set", { sourceId: tone, declarations: { color: "#ffffff" } });
    const button = h.id(
      h.run("node.insert", {
        parentId: h.bodyId,
        node: { tag: "button", text: "Go", styles: { "border-radius": "999px" } },
      }),
    );
    h.run("node.setClasses", { id: button, classes: [base, tone] });
    expect(usesClasses(h.state.doc, button)).toBe(true);
    expect(usesClasses(h.state.doc, children(h.state.doc, button)[0]!.id)).toBe(false);

    const captured = captureNode(h.state.doc, button)!;
    expect(captured.classes).toBeUndefined();
    // A later class beats an earlier one; the node's own style beats both.
    expect(captured.styles).toEqual({
      padding: "12px",
      color: "#ffffff",
      "border-radius": "999px",
    });
    expect(captured.styleRules).toEqual([
      { breakpointId: "base", state: ":hover", declarations: { opacity: "0.8" } },
      { breakpointId: "mobile", state: "", declarations: { padding: "6px" } },
    ]);
  });

  it("drops a class's breakpoint rule that the node's own style overrides everywhere", () => {
    const h = harness();
    const cls = (h.run("class.create", { name: "lead" }) as { id: string }).id;
    h.run("style.set", { sourceId: cls, breakpointId: "mobile", declarations: { color: "red" } });
    h.run("style.set", { sourceId: cls, breakpointId: "tablet", declarations: { margin: "0" } });
    const node = h.id(
      h.run("node.insert", { parentId: h.bodyId, node: { tag: "p", styles: { color: "blue" } } }),
    );
    h.run("node.setClasses", { id: node, classes: [cls] });
    // On the page the local `color: blue` comes after the class's mobile rule and wins
    // at every width; the capture must not bring the red back on mobile.
    expect(captureNode(h.state.doc, node)).toEqual({
      tag: "p",
      styles: { color: "blue" },
      styleRules: [{ breakpointId: "tablet", state: "", declarations: { margin: "0" } }],
    });
  });

  it("returns undefined for a node that does not exist", () => {
    expect(captureNode(emptyDocument(), "missing")).toBeUndefined();
  });
});
