import { createRegistry } from "@pagestead/commands";
import { children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { authoredValue } from "./authored.ts";
import {
  type ClipboardPayload,
  copyPayload,
  pasteSteps,
  payloadHtml,
  payloadText,
  readPayload,
  sanitizeClipNodes,
} from "./clipboard.ts";
import { freeIssues, freePlacement, snapRect } from "./free.ts";
import { moveSteps } from "./moves.ts";
import { dragUnit, fromPx, parseLength } from "./units.ts";

const registry = createRegistry();
const opts = { actor: { kind: "user", id: "t" }, permissions: "*" } as const;
const run = (doc: Document, name: string, input: unknown) =>
  registry.execute(name, input, { doc, ...opts });

function site(): { doc: Document; root: string } {
  const doc = run(emptyDocument(), "page.create", { path: "/" }).doc;
  return { doc, root: Object.values(doc.pages)[0]!.rootNodeId };
}

const context = {
  rootFontSize: 16,
  fontSize: 20,
  percentBase: 400,
  viewportWidth: 1000,
  viewportHeight: 500,
};

describe("units", () => {
  it("reads plain lengths only", () => {
    expect(parseLength("12px")).toEqual({ value: 12, unit: "px" });
    expect(parseLength("1.5rem")).toEqual({ value: 1.5, unit: "rem" });
    expect(parseLength("50%")).toEqual({ value: 50, unit: "%" });
    expect(parseLength("auto")).toBeNull();
    expect(parseLength("calc(1px + 2px)")).toBeNull();
  });

  it("keeps the unit a value already has, and falls back to px", () => {
    expect(dragUnit("2rem")).toBe("rem");
    expect(dragUnit("40%")).toBe("%");
    expect(dragUnit("auto")).toBe("px");
    expect(dragUnit("1fr")).toBe("px");
    expect(dragUnit(undefined)).toBe("px");
  });

  it("writes pixels in each unit", () => {
    expect(fromPx(100.4, "px", context)).toBe("100px");
    expect(fromPx(100, "%", context)).toBe("25%");
    expect(fromPx(24, "rem", context)).toBe("1.5rem");
    expect(fromPx(30, "em", context)).toBe("1.5em");
    expect(fromPx(250, "vw", context)).toBe("25vw");
    expect(fromPx(50, "vh", context)).toBe("10vh");
    expect(fromPx(10, "%", { ...context, percentBase: 0 })).toBe("10px");
    expect(fromPx(-0.2, "px", context)).toBe("0px");
  });
});

describe("authoredValue", () => {
  it("prefers the node at the active breakpoint, then wider ones, then classes", () => {
    let { doc, root } = site();
    const cls = run(doc, "class.create", { name: "box", declarations: { width: "10rem" } });
    doc = cls.doc;
    const classId = (cls.result as { id: string }).id;
    const made = run(doc, "node.insert", {
      parentId: root,
      node: { tag: "div", classes: [classId] },
    });
    doc = made.doc;
    const id = (made.result as { id: string }).id;
    expect(authoredValue(doc, id, "mobile", "", "width")).toBe("10rem");
    doc = run(doc, "style.set", { sourceId: id, declarations: { width: "50%" } }).doc;
    expect(authoredValue(doc, id, "mobile", "", "width")).toBe("50%");
    doc = run(doc, "style.set", {
      sourceId: id,
      breakpointId: "mobile",
      declarations: { width: "90vw" },
    }).doc;
    expect(authoredValue(doc, id, "mobile", "", "width")).toBe("90vw");
    expect(authoredValue(doc, id, "tablet", "", "width")).toBe("50%");
    expect(authoredValue(doc, id, "base", ":hover", "width")).toBe("50%");
    expect(authoredValue(doc, id, "base", "", "height")).toBeUndefined();
  });
});

describe("free position", () => {
  const box = { x: 100, y: 50, width: 400, height: 300 };

  it("docks to the nearer side with a share of the width, and pixels from the top", () => {
    expect(freePlacement(box, { x: 140, y: 70, width: 100, height: 40 })).toMatchObject({
      "grid-area": "1 / 1 / 2 / 2",
      "justify-self": "start",
      "margin-left": "10%",
      "margin-top": "20px",
    });
    expect(freePlacement(box, { x: 380, y: 50, width: 100, height: 40 })).toMatchObject({
      "justify-self": "end",
      "margin-right": "5%",
      "margin-left": "0px",
    });
    expect(freePlacement(box, { x: 250, y: 50, width: 100, height: 40 })["justify-self"]).toBe(
      "center",
    );
    expect(freePlacement(box, { x: 380, y: 50, width: 0, height: 0 }, "start")).toMatchObject({
      "justify-self": "start",
      "margin-left": "70%",
    });
    expect(freePlacement(box, box, "stretch")["justify-self"]).toBe("stretch");
  });

  it("placing a start-docked box puts it back where it was, at any width", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 150 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 200, max: 1200 }),
        (left, top, width) => {
          const container = { x: 0, y: 0, width, height: 400 };
          const placed = freePlacement(
            container,
            { x: left, y: top, width: 20, height: 20 },
            "start",
          );
          const share = Number.parseFloat(placed["margin-left"]!) / 100;
          expect(Math.abs(share * width - left)).toBeLessThan(width / 10000 + 0.01);
          expect(placed["margin-top"]).toBe(`${top}px`);
        },
      ),
    );
  });

  it("snaps to edges and centres within the threshold and reports the guide", () => {
    const other = { x: 300, y: 100, width: 100, height: 50 };
    const snap = snapRect({ x: 297, y: 400, width: 60, height: 20 }, [other], 5);
    expect(snap.dx).toBe(3);
    expect(snap.dy).toBe(0);
    expect(snap.guides).toEqual([{ x1: 300, x2: 300, y1: 100, y2: 420 }]);
    expect(snapRect({ x: 200, y: 400, width: 60, height: 20 }, [other], 5).guides).toEqual([]);
  });

  it("finds children that stick out or overlap", () => {
    const issues = freeIssues(box, [
      { id: "a", rect: { x: 110, y: 60, width: 50, height: 50 } },
      { id: "b", rect: { x: 140, y: 80, width: 50, height: 50 } },
      { id: "c", rect: { x: 480, y: 60, width: 50, height: 50 } },
      { id: "d", rect: { x: 300, y: 200, width: 50, height: 50 } },
    ]);
    expect(issues).toEqual([
      { id: "a", issue: "overlap" },
      { id: "b", issue: "overlap" },
      { id: "c", issue: "overflow" },
    ]);
  });
});

describe("moveSteps", () => {
  it("lands the nodes together at the indicated place, whatever was picked", async () => {
    await fc.assert(
      fc.property(
        fc.subarray([0, 1, 2, 3, 4, 5], { minLength: 1 }),
        fc.integer({ min: 0, max: 6 }),
        (picks, index) => {
          let { doc, root } = site();
          const ids: string[] = [];
          for (let i = 0; i < 6; i++) {
            const made = run(doc, "node.insert", { parentId: root, node: { tag: "p" } });
            doc = made.doc;
            ids.push((made.result as { id: string }).id);
          }
          const moving = picks.map((i) => ids[i]!);
          const done = registry.executeBatch(moveSteps(doc, moving, { parentId: root, index }), {
            doc,
            ...opts,
          });
          const staying = ids.filter((id) => !moving.includes(id));
          const before = ids.slice(0, index).filter((id) => !moving.includes(id)).length;
          const expected = [...staying];
          expected.splice(before, 0, ...moving);
          expect(children(done.doc, root).map((n) => n.id)).toEqual(expected);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("clipboard", () => {
  function styled(): { doc: Document; root: string; id: string; classId: string } {
    let { doc, root } = site();
    const cls = run(doc, "class.create", { name: "card", declarations: { padding: "1rem" } });
    doc = cls.doc;
    const classId = (cls.result as { id: string }).id;
    doc = run(doc, "style.set", {
      sourceId: classId,
      breakpointId: "mobile",
      declarations: { padding: "8px" },
    }).doc;
    const made = run(doc, "node.insert", {
      parentId: root,
      node: {
        tag: "div",
        classes: [classId],
        styles: { color: "red" },
        styleRules: [{ state: ":hover", declarations: { color: "blue" } }],
        children: [{ tag: "a", props: { href: "/x" }, text: "Hello <world>" }],
      },
    });
    return { doc: made.doc, root, id: (made.result as { id: string }).id, classId };
  }

  const paste = (doc: Document, payload: ClipboardPayload, root: string) => {
    const { steps, inserts } = pasteSteps(doc, payload, root, 0);
    const done = registry.executeBatch(steps, { doc, ...opts });
    return { doc: done.doc, id: (done.result[inserts[0]!] as { id: string }).id, steps };
  };

  it("survives the trip through clipboard HTML", () => {
    const { doc, id } = styled();
    const payload = copyPayload(doc, [id])!;
    const html = payloadHtml(payload);
    expect(readPayload(html)).toEqual(payload);
    expect(html).toContain('<a href="/x">Hello &lt;world&gt;</a>');
    expect(html).toContain("padding: 1rem; color: red");
    expect(payloadText(payload)).toBe("Hello <world>");
    expect(readPayload("<p>plain</p>")).toBeNull();
  });

  it("pastes in the same site with the same class and all local styles", () => {
    const { doc, root, id, classId } = styled();
    const done = paste(doc, copyPayload(doc, [id])!, root);
    expect(done.steps.map((s) => s.name)).toEqual(["node.insert"]);
    expect(done.doc.nodes[done.id]!.classes).toEqual([classId]);
    expect(copyPayload(done.doc, [done.id])).toEqual(copyPayload(doc, [id]));
    expect(validate(done.doc)).toEqual([]);
  });

  it("pastes into another site, bringing the class with what it declares", () => {
    const { doc, id } = styled();
    const other = site();
    const done = paste(other.doc, copyPayload(doc, [id])!, other.root);
    expect(done.steps.map((s) => s.name)).toEqual(["class.create", "style.set", "node.insert"]);
    const classId = done.doc.nodes[done.id]!.classes[0]!;
    expect(done.doc.styleSources[classId]!.name).toBe("card");
    const again = copyPayload(done.doc, [done.id])!;
    expect(again.nodes).toEqual(
      JSON.parse(
        JSON.stringify(copyPayload(doc, [id])!.nodes).replaceAll(
          doc.nodes[id]!.classes[0]!,
          classId,
        ),
      ),
    );
    expect(Object.values(again.classes)).toEqual(Object.values(copyPayload(doc, [id])!.classes));
    // A second paste finds the class by name instead of making another.
    expect(paste(done.doc, copyPayload(doc, [id])!, other.root).steps.map((s) => s.name)).toEqual([
      "node.insert",
    ]);
  });

  it("does not take a base element style for the pasted class of the same name", () => {
    let { doc, root } = site();
    const cls = run(doc, "class.create", { name: "h1", declarations: { margin: "0" } });
    const made = run(cls.doc, "node.insert", {
      parentId: root,
      node: { tag: "p", classes: [(cls.result as { id: string }).id] },
    });
    const payload = copyPayload(made.doc, [(made.result as { id: string }).id])!;

    // Another site styles bare <h1> and has no class called h1.
    const other = site();
    doc = run(other.doc, "baseStyle.set", { tag: "h1", declarations: { color: "red" } }).doc;
    const tagId = Object.keys(doc.styleSources)[0]!;
    const done = paste(doc, payload, other.root);
    expect(done.steps.map((s) => s.name)).toEqual(["class.create", "node.insert"]);
    const classId = done.doc.nodes[done.id]!.classes[0]!;
    expect(classId).not.toBe(tagId);
    expect(done.doc.styleSources[classId]).toEqual({ id: classId, kind: "class", name: "h1" });
    expect(validate(done.doc)).toEqual([]);
  });

  it("copies the outermost selected nodes, in page order", () => {
    const { doc, root, id } = styled();
    const more = run(doc, "node.insert", { parentId: root, index: 0, node: { tag: "hr" } });
    const hr = (more.result as { id: string }).id;
    const inner = children(more.doc, id)[0]!.id;
    const payload = copyPayload(more.doc, [inner, id, root, hr])!;
    expect(payload.nodes.map((n) => n.tag)).toEqual(["hr", "div"]);
    expect(copyPayload(more.doc, [root])).toBeNull();
  });

  it("drops what a page must not hold", () => {
    const clean = sanitizeClipNodes([
      { tag: "script", text: "alert(1)" },
      { kind: "html-block", text: "<script>" },
      {
        tag: "a",
        props: { href: "java\tscript:alert(1)", onclick: "x()", title: "ok", srcdoc: "<p>" },
        bindings: { href: "item.url" },
        children: [{ tag: "img", props: { src: "a.png", onerror: "x()" } }],
      },
    ]);
    expect(clean).toEqual([
      {
        kind: "element",
        tag: "a",
        props: { title: "ok" },
        children: [{ kind: "element", tag: "img", props: { src: "a.png" } }],
      },
    ]);
  });
});
