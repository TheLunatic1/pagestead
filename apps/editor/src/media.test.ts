import { parseFromCanvas, wrap } from "@pagestead/canvas-protocol";
import { createRegistry } from "@pagestead/commands";
import { apply, children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { imageSteps } from "./media.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;

function site(): { doc: Document; root: string } {
  let doc = registry.execute("page.create", { path: "/" }, { doc: emptyDocument(), ...opts }).doc;
  const root = Object.values(doc.pages)[0]!.rootNodeId;
  for (const text of ["One", "Two"])
    doc = registry.execute(
      "node.insert",
      { parentId: root, node: { tag: "p", text } },
      { doc, ...opts },
    ).doc;
  return { doc, root };
}

describe("imageSteps", () => {
  it("inserts every uploaded image at the spot, in order, as one undo step", () => {
    const { doc, root } = site();
    const steps = imageSteps(doc, [{ url: "/uploads/a.png" }, { url: "/uploads/b.svg" }], {
      parentId: root,
      index: 1,
    });
    const done = registry.executeBatch(steps, { doc, ...opts });
    expect(validate(done.doc)).toEqual([]);
    const kids = children(done.doc, root);
    expect(kids.map((node) => node.tag)).toEqual(["p", "img", "img", "p"]);
    expect(kids[1]!.props).toEqual({ src: "/uploads/a.png", alt: "" });
    expect(kids[2]!.props).toEqual({ src: "/uploads/b.svg", alt: "" });
    // One transaction, and its inverse takes both images away again.
    expect(done.transaction.command).toBe("batch");
    const undone = apply(done.doc, done.inverse);
    expect(children(undone, root).map((node) => node.tag)).toEqual(["p", "p"]);
    expect(Object.keys(undone.styles)).toEqual(Object.keys(doc.styles));
  });

  it("keeps an image inside what holds it, and places it in a free container", () => {
    const { doc, root } = site();
    const [step] = imageSteps(
      doc,
      [{ url: "/uploads/a.png" }],
      { parentId: root, index: 0 },
      {
        position: "absolute",
        left: "40px",
        top: "12px",
      },
    );
    const done = registry.executeBatch([step!], { doc, ...opts });
    const image = children(done.doc, root)[0]!;
    const styles = Object.fromEntries(
      Object.values(done.doc.styles)
        .filter((decl) => decl.sourceId === image.id)
        .map((decl) => [decl.property, decl.value]),
    );
    expect(styles).toEqual({
      "max-width": "100%",
      height: "auto",
      position: "absolute",
      left: "40px",
      top: "12px",
    });
  });

  it("lands at the end when the page changed while the upload ran, and nowhere without a parent", () => {
    const { doc, root } = site();
    const late = imageSteps(doc, [{ url: "/uploads/a.png" }], { parentId: root, index: 99 });
    const done = registry.executeBatch(late, { doc, ...opts });
    expect(children(done.doc, root).map((node) => node.tag)).toEqual(["p", "p", "img"]);
    expect(imageSteps(doc, [{ url: "/uploads/a.png" }], { parentId: "gone", index: 0 })).toEqual(
      [],
    );
    expect(imageSteps(doc, [{ url: "/uploads/a.png" }], undefined)).toEqual([]);
  });
});

describe("the fileDrop message", () => {
  const bytes = (length: number) => new ArrayBuffer(length);
  const drop = (files: unknown[], extra: object = {}) =>
    wrap({
      type: "fileDrop",
      target: { parentId: "a", index: 0 },
      files,
      skipped: 0,
      ...extra,
    } as never);

  it("carries names and bytes, and nothing else", () => {
    const parsed = parseFromCanvas(drop([{ name: "a.png", bytes: bytes(4) }]));
    expect(parsed).toMatchObject({ type: "fileDrop", skipped: 0 });
    expect(parseFromCanvas(drop([], { target: null, skipped: 3 }))).toMatchObject({
      target: null,
      files: [],
      skipped: 3,
    });
  });

  it("refuses what is not bytes, empty or oversized files, and too many of them", () => {
    const one = { name: "a.png", bytes: bytes(4) };
    for (const files of [
      [{ name: "a.png", bytes: "data:image/png;base64,AAAA" }],
      [{ name: "a.png", bytes: new Uint8Array(4) }],
      [{ name: "a.png", bytes: bytes(0) }],
      [{ name: "a.png", bytes: bytes(10 * 1024 * 1024 + 1) }],
      [{ name: "x".repeat(301), bytes: bytes(4) }],
      [{ bytes: bytes(4) }],
      Array.from({ length: 11 }, () => one),
    ])
      expect(parseFromCanvas(drop(files))).toBeUndefined();
  });
});
