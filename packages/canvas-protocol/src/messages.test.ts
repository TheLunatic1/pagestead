import { emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { BRIDGE_TAG, parseFromCanvas, parseToCanvas, type ToCanvas, wrap } from "./messages.ts";

describe("bridge message validation", () => {
  it("round-trips valid messages in both directions", () => {
    const init: ToCanvas = {
      type: "init",
      doc: emptyDocument(),
      pageId: "p1",
      breakpointId: "base",
      selection: [],
    };
    expect(parseToCanvas(wrap(init))).toEqual(init);
    const drop = { type: "externalDrop", target: { parentId: "abc", index: 2 } } as const;
    expect(parseFromCanvas(wrap(drop))).toEqual(drop);
    expect(parseFromCanvas(wrap({ type: "ready" }))).toEqual({ type: "ready" });
  });

  it("carries the stage's scale in and its gestures out", () => {
    expect(parseToCanvas(wrap({ type: "stage", scale: 0.5 }))).toEqual({
      type: "stage",
      scale: 0.5,
    });
    expect(parseToCanvas(wrap({ type: "stage", scale: 0 }))).toBeUndefined();
    const zoom = { type: "stageInput", kind: "zoom", delta: -120, x: 10, y: 20 } as const;
    expect(parseFromCanvas(wrap(zoom))).toEqual(zoom);
    expect(parseFromCanvas(wrap({ ...zoom, kind: "pan", delta: 0 }))).toBeDefined();
    expect(parseFromCanvas(wrap({ ...zoom, delta: Number.NaN }))).toBeUndefined();
    expect(parseFromCanvas(wrap({ ...zoom, kind: "spin" } as never))).toBeUndefined();
  });

  it("ignores anything without the bridge envelope", () => {
    expect(parseFromCanvas({ type: "ready" })).toBeUndefined();
    expect(parseFromCanvas({ tag: "other", message: { type: "ready" } })).toBeUndefined();
    expect(parseFromCanvas("ready")).toBeUndefined();
    expect(parseFromCanvas(null)).toBeUndefined();
    expect(parseToCanvas(undefined)).toBeUndefined();
  });

  it("rejects unknown types and messages for the other direction", () => {
    expect(parseFromCanvas({ tag: BRIDGE_TAG, message: { type: "init" } })).toBeUndefined();
    expect(parseToCanvas(wrap({ type: "ready" } as never))).toBeUndefined();
    expect(parseFromCanvas({ tag: BRIDGE_TAG, message: { type: "evil" } })).toBeUndefined();
  });

  it("only lets the canvas ask for the commands it needs", () => {
    const command = (name: string) => ({
      tag: BRIDGE_TAG,
      message: { type: "command", name, input: {} },
    });
    expect(parseFromCanvas(command("node.move"))).toBeDefined();
    // Text edits arrive as content for the Studio to map, never as commands of the frame's choosing.
    expect(parseFromCanvas(command("node.setText"))).toBeUndefined();
    expect(parseFromCanvas(command("style.set"))).toBeDefined();
    expect(parseFromCanvas(command("node.remove"))).toBeUndefined();
    expect(parseFromCanvas(command("page.create"))).toBeUndefined();
  });

  it("rejects malformed fields", () => {
    const bad = [
      { type: "select", ids: ["has space"] },
      { type: "select", ids: "abc" },
      {
        type: "rects",
        selection: [{ id: "a", rect: { x: 0, y: 0, width: Number.NaN, height: 1 } }],
        viewport: { width: 1, height: 1, scrollY: 0 },
      },
      { type: "externalDrop", target: { parentId: "a", index: -1 } },
      { type: "externalDrop", target: { parentId: "a", index: 1.5 } },
      { type: "key", key: "a", ctrl: "yes", meta: false, shift: false, alt: false },
      { type: "contextMenu", id: "a", x: Number.POSITIVE_INFINITY, y: 0 },
    ];
    for (const message of bad)
      expect(
        parseFromCanvas({ tag: BRIDGE_TAG, message }),
        JSON.stringify(message),
      ).toBeUndefined();
    expect(
      parseToCanvas({
        tag: BRIDGE_TAG,
        message: {
          type: "init",
          doc: { version: 2 },
          pageId: "p",
          breakpointId: "base",
          selection: [],
        },
      }),
    ).toBeUndefined();
    expect(
      parseToCanvas({
        tag: BRIDGE_TAG,
        message: { type: "externalDrag", phase: "explode", x: 0, y: 0, label: "" },
      }),
    ).toBeUndefined();
    expect(
      parseToCanvas({
        tag: BRIDGE_TAG,
        message: { type: "stylePreview", sourceId: 'a"]{}', state: "", declarations: {} },
      }),
    ).toBeUndefined();
  });
});
