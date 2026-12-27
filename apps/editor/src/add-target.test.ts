import { createRegistry } from "@pagestead/commands";
import { children } from "@pagestead/doc";
import { getLibraryItem } from "@pagestead/library";
import { emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { recentWith, themeVariables } from "./add-state.ts";
import { emptyContainerTarget } from "./add-target.ts";

const registry = createRegistry();

function page() {
  let doc = emptyDocument();
  const run = (name: string, input: unknown) => {
    const done = registry.execute(name, input, {
      doc,
      actor: { kind: "user", id: "t" },
      permissions: "*",
    });
    doc = done.doc;
    return done.result as { id: string; rootNodeId: string };
  };
  const { rootNodeId } = run("page.create", { path: "/" });
  const insert = (node: unknown, parentId = rootNodeId) =>
    run("node.insert", { parentId, node }).id;
  return { getDoc: () => doc, rootNodeId, insert, run };
}

describe("emptyContainerTarget", () => {
  const button = getLibraryItem("button-primary")!;
  const hero = getLibraryItem("hero-centered")!;

  it("puts an element inside the selected empty container", () => {
    const p = page();
    const stack = p.insert({ tag: "div" });
    expect(emptyContainerTarget(p.getDoc(), stack, button)).toEqual({ parentId: stack, index: 0 });
  });

  it("leaves a container that already holds something to the default (after it)", () => {
    const p = page();
    const stack = p.insert({ tag: "div", children: [{ tag: "p", text: "x" }] });
    expect(emptyContainerTarget(p.getDoc(), stack, button)).toBeUndefined();
  });

  it("never puts a section inside a box, or anything inside what cannot hold it", () => {
    const p = page();
    const stack = p.insert({ tag: "div" });
    const heading = p.insert({ tag: "h2" });
    const image = p.insert({ tag: "img", props: { alt: "" } });
    expect(emptyContainerTarget(p.getDoc(), stack, hero)).toBeUndefined();
    expect(emptyContainerTarget(p.getDoc(), heading, button)).toBeUndefined();
    expect(emptyContainerTarget(p.getDoc(), image, button)).toBeUndefined();
    expect(
      emptyContainerTarget(p.getDoc(), stack, { category: "mine", node: { tag: "section" } }),
    ).toBeUndefined();
    expect(
      emptyContainerTarget(p.getDoc(), stack, { category: "mine", node: { tag: "a" } }),
    ).toEqual({ parentId: stack, index: 0 });
  });

  it("does not treat the page itself, a text node or nothing as a container", () => {
    const p = page();
    const para = p.insert({ tag: "p", text: "words" });
    const text = children(p.getDoc(), para)[0]!.id;
    expect(emptyContainerTarget(p.getDoc(), p.rootNodeId, button)).toBeUndefined();
    expect(emptyContainerTarget(p.getDoc(), text, button)).toBeUndefined();
    expect(emptyContainerTarget(p.getDoc(), undefined, button)).toBeUndefined();
    expect(emptyContainerTarget(p.getDoc(), "gone", button)).toBeUndefined();
  });
});

describe("Add panel memory", () => {
  it("keeps recents newest first, each once, and bounded", () => {
    expect(recentWith(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(recentWith([], "a")).toEqual(["a"]);
    const many = Array.from({ length: 30 }, (_, i) => `i${i}`);
    expect(recentWith(many, "new").length).toBe(12);
    expect(recentWith(many, "new")[0]).toBe("new");
  });

  it("reads the theme from tokens and from the site's custom token CSS, and nothing else", () => {
    const p = page();
    p.run("site.update", {
      customCss: {
        tokens:
          ':root {\n  --color-bg: #101010;\n  --font-body: Georgia, "Times New Roman", serif;\n}\n' +
          'body { display: none } [data-theme="dark"] { --color-bg: black; }',
      },
    });
    const doc = p.getDoc();
    doc.tokens.t1 = { id: "t1", kind: "color", name: "color-accent", value: "#00f", modes: {} };
    expect(themeVariables(doc)).toEqual({
      "--color-accent": "#00f",
      "--color-bg": "#101010",
      "--font-body": 'Georgia, "Times New Roman", serif',
    });
    expect(themeVariables(emptyDocument())).toEqual({});
  });
});
