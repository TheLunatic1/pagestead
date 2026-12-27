import { type Document, emptyDocument, type Node, styleDeclId } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { cascadeBreakpoints, frameWidth, localDeclarations, resolveStyle } from "./style-origin.ts";

function fixture(): { doc: Document; node: Node } {
  const doc = emptyDocument();
  const node: Node = {
    id: "n1",
    pageId: "p1",
    parentId: "root",
    order: "a0",
    kind: "element",
    tag: "h1",
    props: {},
    bindings: {},
    classes: ["c1", "c2"],
  };
  doc.nodes.n1 = node;
  doc.styleSources.c1 = { id: "c1", kind: "class", name: "title" };
  doc.styleSources.c2 = { id: "c2", kind: "class", name: "big" };
  return { doc, node };
}

function set(
  doc: Document,
  sourceId: string,
  bp: string,
  state: string,
  property: string,
  value: string,
) {
  const id = styleDeclId(sourceId, bp, state, property);
  doc.styles[id] = { id, sourceId, breakpointId: bp, state, property, value };
}

describe("cascadeBreakpoints", () => {
  it("lists the applicable breakpoints, most specific first", () => {
    const { doc } = fixture();
    expect(cascadeBreakpoints(doc, "base")).toEqual(["base"]);
    expect(cascadeBreakpoints(doc, "tablet")).toEqual(["tablet", "base"]);
    expect(cascadeBreakpoints(doc, "mobile")).toEqual(["mobile", "tablet", "base"]);
  });
  it("handles min-width breakpoints", () => {
    const { doc } = fixture();
    doc.breakpoints.wide = { id: "wide", label: "Wide", minWidth: 1440 };
    doc.breakpoints.huge = { id: "huge", label: "Huge", minWidth: 1920 };
    expect(cascadeBreakpoints(doc, "huge")).toEqual(["huge", "wide", "base"]);
    expect(cascadeBreakpoints(doc, "wide")).toEqual(["wide", "base"]);
    expect(cascadeBreakpoints(doc, "mobile")).toEqual(["mobile", "tablet", "base"]);
  });
});

describe("resolveStyle", () => {
  it("reports unset", () => {
    const { doc, node } = fixture();
    expect(resolveStyle(doc, node, "base", "", "color")).toEqual({
      value: undefined,
      origin: "unset",
    });
  });
  it("set here vs inherited from a wider breakpoint", () => {
    const { doc, node } = fixture();
    set(doc, "n1", "base", "", "font-size", "48px");
    expect(resolveStyle(doc, node, "base", "", "font-size").origin).toBe("local");
    const mobile = resolveStyle(doc, node, "mobile", "", "font-size");
    expect(mobile).toEqual({ value: "48px", origin: "inherited", breakpointId: "base" });
    set(doc, "n1", "tablet", "", "font-size", "36px");
    expect(resolveStyle(doc, node, "mobile", "", "font-size")).toEqual({
      value: "36px",
      origin: "inherited",
      breakpointId: "tablet",
    });
    set(doc, "n1", "mobile", "", "font-size", "28px");
    expect(resolveStyle(doc, node, "mobile", "", "font-size")).toEqual({
      value: "28px",
      origin: "local",
      breakpointId: "mobile",
    });
    // A narrower breakpoint never leaks into a wider one.
    expect(resolveStyle(doc, node, "tablet", "", "font-size").value).toBe("36px");
    expect(resolveStyle(doc, node, "base", "", "font-size").value).toBe("48px");
  });
  it("a local style beats a class at any breakpoint; later classes beat earlier ones", () => {
    const { doc, node } = fixture();
    set(doc, "c1", "base", "", "color", "red");
    set(doc, "c2", "base", "", "color", "blue");
    expect(resolveStyle(doc, node, "base", "", "color")).toEqual({
      value: "blue",
      origin: "class",
      breakpointId: "base",
      className: "big",
    });
    set(doc, "c2", "mobile", "", "color", "green");
    set(doc, "n1", "base", "", "color", "black");
    expect(resolveStyle(doc, node, "mobile", "", "color")).toEqual({
      value: "black",
      origin: "inherited",
      breakpointId: "base",
    });
  });
  it("states are resolved on their own", () => {
    const { doc, node } = fixture();
    set(doc, "n1", "base", "", "color", "black");
    expect(resolveStyle(doc, node, "base", ":hover", "color").origin).toBe("unset");
    set(doc, "n1", "base", ":hover", "color", "orange");
    expect(resolveStyle(doc, node, "tablet", ":hover", "color")).toEqual({
      value: "orange",
      origin: "inherited",
      breakpointId: "base",
    });
  });
});

describe("localDeclarations", () => {
  it("lists exactly one breakpoint and state", () => {
    const { doc } = fixture();
    set(doc, "n1", "base", "", "margin", "0");
    set(doc, "n1", "base", "", "color", "red");
    set(doc, "n1", "mobile", "", "color", "blue");
    set(doc, "n1", "base", ":hover", "color", "green");
    expect(localDeclarations(doc, "n1", "base", "")).toEqual([
      { property: "color", value: "red" },
      { property: "margin", value: "0" },
    ]);
  });
});

describe("frameWidth", () => {
  it("picks a real device width inside each breakpoint", () => {
    const { doc } = fixture();
    expect(frameWidth(doc, "base")).toBe(1280);
    expect(frameWidth(doc, "tablet")).toBe(768);
    expect(frameWidth(doc, "mobile")).toBe(390);
  });
  it("falls back to the edge of an unusual breakpoint", () => {
    const { doc } = fixture();
    doc.breakpoints.tiny = { id: "tiny", label: "Tiny", maxWidth: 320 };
    expect(frameWidth(doc, "tiny")).toBe(320);
    expect(frameWidth(doc, "mobile")).toBe(390);
  });
});
