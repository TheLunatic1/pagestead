import { type Document, styleDeclId } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { placementSteps } from "./placement.ts";

const node = (id: string, parentId: string | null, order: string) => ({
  id,
  pageId: "p",
  parentId,
  order,
  kind: "element",
  tag: "div",
  props: {},
  bindings: {},
  classes: [],
});

function docWith(maxWidth?: string): Document {
  const id = styleDeclId("b", "base", "", "max-width");
  return {
    nodes: { s: node("s", null, "a0"), a: node("a", "s", "a0"), b: node("b", "s", "a1") },
    breakpoints: {
      base: { id: "base", label: "Desktop" },
      tablet: { id: "tablet", label: "Tablet", maxWidth: 991 },
      mobile: { id: "mobile", label: "Phone", maxWidth: 767 },
    },
    styles: maxWidth
      ? {
          [id]: {
            id,
            sourceId: "b",
            breakpointId: "base",
            state: "",
            property: "max-width",
            value: maxWidth,
          },
        }
      : {},
  } as unknown as Document;
}

function phoneStyles(doc: Document, breakpointId = "base") {
  const steps = placementSteps(doc, {
    breakpointId,
    containerId: "s",
    freeze: [{ id: "s", container: {}, children: { a: { "margin-top": "90px" } } }],
    placed: [{ source: "b", declarations: { "margin-top": "10px" } }],
    sourceOf: (id) => id,
  });
  const out: Record<string, Record<string, string>> = {};
  for (const step of steps) {
    const input = step.input as {
      sourceId: string;
      breakpointId: string;
      declarations: Record<string, string>;
    };
    if (step.name === "style.set" && input.breakpointId === "mobile")
      out[input.sourceId] = input.declarations;
  }
  return out;
}

describe("placementSteps", () => {
  it("stacks a phone from top to bottom, whatever the order in the page", () => {
    const phone = phoneStyles(docWith());
    expect(phone.b).toMatchObject({ "grid-area": "auto", order: "0", "margin-top": "0px" });
    expect(phone.a).toMatchObject({ order: "1" });
  });

  it.each([
    [undefined, "100%"],
    ["none", "100%"],
    ["680px", "min(680px, 100%)"],
    ["80%", "80%"],
  ])("keeps a max-width of %s inside the phone", (own, expected) => {
    expect(phoneStyles(docWith(own)).b?.["max-width"]).toBe(expected);
  });

  it("leaves other sizes alone when only the phone is edited", () => {
    expect(phoneStyles(docWith(), "mobile").a).toEqual({ "margin-top": "90px" });
  });
});
