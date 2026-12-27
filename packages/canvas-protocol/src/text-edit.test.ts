import { createRegistry, type NodeInput } from "@pagestead/commands";
import { children, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isInlineEditable, isTextEditable, textEditMode, textEditTarget } from "./rules.ts";
import { type EditedNode, editedContent, textEditSteps } from "./text-edit.ts";

const registry = createRegistry();
const options = (doc: Document) => ({
  doc,
  actor: { kind: "system" as const, id: "test" },
  permissions: "*" as const,
});

/** A page holding one element built from `node`; returns the element's id. */
function build(node: NodeInput): { doc: Document; id: string } {
  const page = registry.execute("page.create", { path: "/" }, options(emptyDocument()));
  const root = (page.result as { rootNodeId: string }).rootNodeId;
  const made = registry.execute("node.insert", { parentId: root, node }, options(page.doc));
  return { doc: made.doc, id: (made.result as { id: string }).id };
}

function run(doc: Document, id: string, content: EditedNode[]) {
  const steps = textEditSteps(doc, id, content);
  if (steps === null) throw new Error("edit was refused");
  const next = steps.length === 0 ? doc : registry.executeBatch(steps, options(doc)).doc;
  expect(validate(next)).toEqual([]);
  return { steps, doc: next };
}

/** The element's children as readable markup: text, <br>, <tag>…</tag>. */
function shape(doc: Document, id: string): string {
  return children(doc, id)
    .map((kid) => {
      if (kid.kind === "text") return kid.text ?? "";
      if (kid.kind === "comment") return `<!--${kid.text}-->`;
      if (kid.tag === "br") return "<br>";
      return `<${kid.tag}>${shape(doc, kid.id)}</${kid.tag}>`;
    })
    .join("|");
}

/** Text runs (joined where adjacent, empty ones dropped) and null for each break. */
function tokens(parts: (string | null)[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (part === null) out.push(null);
    else if (part === "") continue;
    else if (typeof last === "string") out[out.length - 1] = last + part;
    else out.push(part);
  }
  return out;
}

const text = (value: string): EditedNode => ({ type: "text", text: value });
const br: EditedNode = { type: "break" };

describe("textEditSteps", () => {
  it("changes nothing when nothing was typed", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { kind: "text", text: "Hello " },
        { tag: "strong", text: "bold" },
        { tag: "br" },
        { kind: "text", text: "world" },
      ],
    });
    expect(textEditSteps(doc, id, editedContent(doc, id))).toEqual([]);
  });

  it("records a plain change as one node.setText on the text node", () => {
    const { doc, id } = build({ tag: "h1", text: "Hello" });
    const textId = children(doc, id)[0]!.id;
    const result = run(doc, id, [text("Hello there")]);
    expect(result.steps).toEqual([
      { name: "node.setText", input: { id: textId, text: "Hello there" } },
    ]);
    expect(shape(result.doc, id)).toBe("Hello there");
  });

  it("gives an empty element its first text node", () => {
    const { doc, id } = build({ tag: "p" });
    const result = run(doc, id, [text("First words")]);
    expect(result.steps).toHaveLength(1);
    expect(shape(result.doc, id)).toBe("First words");
  });

  it("stores a line break as a br element between two text nodes", () => {
    const { doc, id } = build({ tag: "p", text: "One two" });
    const result = run(doc, id, [text("One"), br, text("two")]);
    expect(shape(result.doc, id)).toBe("One|<br>|two");
    const kids = children(result.doc, id);
    expect(kids.map((kid) => kid.kind)).toEqual(["text", "element", "text"]);
    // The text node that was there is still the first one.
    expect(kids[0]!.id).toBe(children(doc, id)[0]!.id);
  });

  it("keeps several breaks, leading and trailing ones included", () => {
    const { doc, id } = build({ tag: "p", text: "a" });
    const result = run(doc, id, [br, text("a"), br, br, text("b"), br]);
    expect(shape(result.doc, id)).toBe("<br>|a|<br>|<br>|b|<br>");
  });

  it("joins the text around a deleted break and removes the break", () => {
    const first = build({ tag: "p", text: "One two" });
    const broken = run(first.doc, first.id, [text("One"), br, text("two")]).doc;
    const result = run(broken, first.id, [text("One"), text("two")]);
    expect(shape(result.doc, first.id)).toBe("Onetwo");
    expect(result.steps.map((step) => step.name).sort()).toEqual([
      "node.remove",
      "node.remove",
      "node.setText",
    ]);
  });

  it("leaves inline elements alone when the text around them changes", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { kind: "text", text: "Read " },
        { tag: "a", props: { href: "/docs" }, text: "the docs" },
        { kind: "text", text: " first." },
      ],
    });
    const [, link, tail] = children(doc, id);
    const content = editedContent(doc, id);
    content[2] = text(" before anything else.");
    const result = run(doc, id, content);
    expect(result.steps).toEqual([
      { name: "node.setText", input: { id: tail!.id, text: " before anything else." } },
    ]);
    expect(result.doc.nodes[link!.id]).toBe(doc.nodes[link!.id]);
    expect(shape(result.doc, id)).toBe("Read |<a>the docs</a>| before anything else.");
  });

  it("changes the text inside an inline element in place", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { kind: "text", text: "Very " },
        { tag: "strong", text: "bold" },
      ],
    });
    const strong = children(doc, id)[1]!;
    const result = run(doc, id, [
      text("Very "),
      { type: "element", id: strong.id, children: [text("bold"), br, text("indeed")] },
    ]);
    expect(shape(result.doc, id)).toBe("Very |<strong>bold|<br>|indeed</strong>");
    expect(result.doc.nodes[strong.id]?.props).toEqual(strong.props);
  });

  it("removes an inline element whose text was deleted, and one deleted outright", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { tag: "em", text: "a" },
        { kind: "text", text: " and " },
        { tag: "strong", text: "b" },
      ],
    });
    const [em] = children(doc, id);
    const result = run(doc, id, [{ type: "element", id: em!.id, children: [] }, text(" and ")]);
    expect(shape(result.doc, id)).toBe(" and ");
  });

  it("never removes what the caret could not reach", () => {
    const { doc, id } = build({
      tag: "button",
      children: [
        { tag: "img", props: { src: "/icon.svg" } },
        { kind: "text", text: "Save" },
        { kind: "comment", text: "note" },
      ],
    });
    const icon = children(doc, id)[0]!;
    expect(isInlineEditable(doc, icon.id)).toBe(false);
    // The icon is missing from what came back (selected and typed over).
    const result = run(doc, id, [text("Store")]);
    expect(shape(result.doc, id)).toBe("<img></img>|Store|<!--note-->");
  });

  it("puts new text on the right side of an element it cannot edit", () => {
    const { doc, id } = build({
      tag: "button",
      children: [{ tag: "img" }, { kind: "text", text: "Save" }],
    });
    const icon = children(doc, id)[0]!;
    const result = run(doc, id, [
      text("Now "),
      { type: "element", id: icon.id },
      text("Save"),
      br,
      text("all"),
    ]);
    expect(shape(result.doc, id)).toBe("Now |<img></img>|Save|<br>|all");
  });

  it("keeps an emptied element clickable: its text node stays, empty", () => {
    const { doc, id } = build({ tag: "div", text: "Gone" });
    const result = run(doc, id, [br]);
    expect(children(result.doc, id).map((kid) => kid.text)).toEqual([""]);
    expect(isTextEditable(result.doc, id)).toBe(true);
  });

  it("writes plain spaces where the browser typed no-break ones", () => {
    const { doc, id } = build({ tag: "p", text: "a b" });
    expect(textEditSteps(doc, id, [text("a\u00a0b")])).toEqual([]);
    expect(shape(run(doc, id, [text("a\u00a0\u00a0b")]).doc, id)).toBe("a  b");
  });

  it("refuses content that names nodes the element does not hold in that order", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { tag: "em", text: "a" },
        { tag: "strong", text: "b" },
      ],
    });
    const [em, strong] = children(doc, id);
    expect(textEditSteps(doc, id, [{ type: "element", id: "nope" }])).toBeNull();
    expect(
      textEditSteps(doc, id, [
        { type: "element", id: strong!.id },
        { type: "element", id: em!.id },
      ]),
    ).toBeNull();
    expect(textEditSteps(doc, id, [{ type: "break", id: em!.id }])).toBeNull();
  });

  it("round-trips any mix of text and breaks", async () => {
    const item = fc.oneof(
      fc.string({ minLength: 1, maxLength: 6 }).map((value) => text(value.replace(/\s/g, "x"))),
      fc.constant(br),
    );
    await fc.assert(
      fc.property(fc.array(item, { maxLength: 8 }), fc.array(item, { maxLength: 8 }), (a, b) => {
        const start = build({ tag: "p", text: "seed" });
        // Any state the editor can produce, then any edit of that state.
        const mid = run(start.doc, start.id, a).doc;
        const end = run(mid, start.id, b).doc;
        const want = tokens(b.map((part) => (part.type === "text" ? part.text : null)));
        const got = tokens(
          children(end, start.id).map((kid) => (kid.kind === "text" ? (kid.text ?? "") : null)),
        );
        expect(got).toEqual(want.length === 1 && want[0] === null ? [] : want);
        // Reading the result back and "editing" it to itself changes nothing.
        expect(textEditSteps(end, start.id, editedContent(end, start.id))).toEqual([]);
      }),
      { numRuns: 150 },
    );
  });
});

describe("text editing rules", () => {
  it("opens elements that hold text, with or without inline elements", () => {
    const plain = build({ tag: "div", text: "Hello" });
    expect(isTextEditable(plain.doc, plain.id)).toBe(true);
    const mixed = build({
      tag: "p",
      children: [{ tag: "strong", text: "All bold" }, { tag: "br" }],
    });
    expect(isTextEditable(mixed.doc, mixed.id)).toBe(true);
    const box = build({ tag: "div", children: [{ tag: "p", text: "Inside" }] });
    expect(isTextEditable(box.doc, box.id)).toBe(false);
    const indented = build({
      tag: "div",
      children: [
        { kind: "text", text: "\n  " },
        { tag: "p", text: "Inside" },
        { kind: "text", text: "\n" },
      ],
    });
    expect(isTextEditable(indented.doc, indented.id)).toBe(false);
  });

  it("opens the paragraph when a word inside it is double-clicked", () => {
    const { doc, id } = build({
      tag: "p",
      children: [
        { kind: "text", text: "Some " },
        { tag: "strong", text: "bold" },
      ],
    });
    const strong = children(doc, id)[1]!.id;
    expect(textEditTarget(doc, strong)).toBe(id);
    const nav = build({ tag: "nav", children: [{ tag: "a", text: "Home" }] });
    const link = children(nav.doc, nav.id)[0]!.id;
    expect(textEditTarget(nav.doc, link)).toBe(link);
  });

  it("makes Enter a line break in running text and a commit in one-line elements", () => {
    const mode = (
      node: NodeInput,
      whiteSpace = "normal",
      pick = (_: Document, id: string) => id,
    ) => {
      const built = build(node);
      return textEditMode(built.doc, pick(built.doc, built.id), whiteSpace);
    };
    const firstChild = (doc: Document, id: string) => children(doc, id)[0]!.id;
    for (const tag of ["p", "div", "li", "blockquote", "td", "h1", "h3"])
      expect(mode({ tag, text: "x" })).toBe("multi");
    for (const tag of ["button", "a", "label", "span", "strong"])
      expect(mode({ tag, text: "x" })).toBe("single");
    expect(mode({ tag: "span", text: "x" }, "pre-wrap")).toBe("multi");
    expect(mode({ tag: "button", text: "x" }, "pre-wrap")).toBe("single");
    expect(mode({ tag: "button", children: [{ tag: "span", text: "x" }] }, "pre", firstChild)).toBe(
      "single",
    );
    expect(mode({ tag: "a", children: [{ tag: "span", text: "x" }] }, "normal", firstChild)).toBe(
      "single",
    );
    // A card that is a link still holds ordinary paragraphs.
    expect(mode({ tag: "a", children: [{ tag: "p", text: "x" }] }, "normal", firstChild)).toBe(
      "multi",
    );
  });
});
