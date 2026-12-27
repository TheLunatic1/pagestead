import type { Actor, Change, Transaction } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { type DraftDoc, draftCommitMessage } from "./commit-message.ts";

const user: Actor = { kind: "user", id: "u1", name: "Ada" };
let serial = 0;

function tx(command: string | undefined, changes: Change[], actor: Actor = user): Transaction {
  serial += 1;
  return { id: `tx${serial}`, actor, time: serial, command, changes };
}

function insert(id: string, pageId: string, tag = "div", parentId = `${pageId}-root`): Change {
  return {
    op: "put",
    table: "nodes",
    id,
    value: {
      id,
      pageId,
      parentId,
      order: "a0",
      kind: "element",
      tag,
      props: {},
      bindings: {},
      classes: [],
    },
  };
}

function style(sourceId: string, property: string, value = "red"): Change {
  const id = `${sourceId}|base||${property}`;
  return {
    op: "put",
    table: "styles",
    id,
    value: { id, sourceId, breakpointId: "base", state: "", property, value },
  };
}

function patch(id: string, set: Record<string, string>): Change {
  return { op: "patch", table: "nodes", id, set, unset: [] };
}

const doc: DraftDoc = {
  pages: {
    home: { path: "/", title: "Home" },
    about: { path: "/about", title: "About" },
    blog: { path: "/blog", title: "Blog" },
    contact: { path: "/contact", title: "Contact" },
  },
  nodes: {
    h1: { pageId: "home", tag: "h1" },
    hero: { pageId: "home", tag: "section" },
    cta: { pageId: "home", tag: "a" },
    t1: { pageId: "home" },
    aboutTitle: { pageId: "about", tag: "h1" },
    aboutText: { pageId: "about" },
    post: { pageId: "blog", tag: "article" },
    form: { pageId: "contact", tag: "form" },
  },
};

describe("draftCommitMessage", () => {
  it("handles the empty log", () => {
    expect(draftCommitMessage([])).toEqual({ subject: "Update site", body: "", coAuthors: [] });
    expect(draftCommitMessage([], doc)).toEqual({
      subject: "Update site",
      body: "",
      coAuthors: [],
    });
    // A transaction that changed nothing says nothing.
    expect(draftCommitMessage([tx("node.move", [])], doc).subject).toBe("Update site");
  });

  it("describes a single change by its tag", () => {
    const one = draftCommitMessage([tx("style.set", [style("h1", "color")])], doc);
    expect(one).toEqual({
      subject: "Home: restyle <h1>",
      body: "- Home (/): restyle <h1>",
      coAuthors: [],
    });
    expect(
      draftCommitMessage([tx("node.setText", [patch("t1", { text: "Hi" })])], doc).subject,
    ).toBe("Home: edit text");
    expect(
      draftCommitMessage([tx("node.insert", [insert("n1", "home", "section")])], doc).subject,
    ).toBe("Home: add <section>");
    expect(
      draftCommitMessage([tx("node.remove", [{ op: "del", table: "nodes", id: "hero" }])], doc)
        .subject,
    ).toBe("Home: remove 1 element");
  });

  it("summarizes by command on one page", () => {
    const log = [
      tx("node.insert", [insert("n1", "home"), insert("n1a", "home", "p", "n1")]),
      tx("node.insert", [insert("n2", "home")]),
      tx("node.insert", [insert("n3", "home", "img")]),
      // Many tweaks of the same element count once.
      tx("style.set", [style("h1", "color")]),
      tx("style.set", [style("h1", "color", "blue")]),
      tx("style.unset", [{ op: "del", table: "styles", id: "h1|base||margin" }]),
      tx("style.set", [style("hero", "padding", "4rem")]),
    ];
    const draft = draftCommitMessage(log, doc);
    expect(draft.subject).toBe("Home: add 3 elements, restyle 2");
    expect(draft.body).toBe("- Home (/): add 3 elements, restyle 2 elements");
    expect(draft.coAuthors).toEqual([]);
    // Deterministic.
    expect(draftCommitMessage(log, doc)).toEqual(draft);
  });

  it("covers every command that exists today", () => {
    const pagePut: Change = {
      op: "put",
      table: "pages",
      id: "pricing",
      value: { id: "pricing", path: "/pricing", title: "Pricing", meta: {}, rootNodeId: "pr" },
    };
    const log = [
      tx("page.create", [pagePut, insert("pr", "pricing", "body", "")]),
      tx("node.insert", [insert("p1", "pricing", "h1", "pr")]),
      tx("node.insert", [insert("p2", "pricing", "p", "pr")]),
      tx("node.move", [patch("p1", { order: "a1" })]),
      tx("node.remove", [{ op: "del", table: "nodes", id: "p2" }]),
      tx("node.setProps", [patch("p1", { "props.id": "top" })]),
      tx("node.setText", [patch("p1", { text: "Pricing" })]),
      tx("node.setText", [patch("pr", { text: "x" })]),
      tx("style.set", [style("p1", "color")]),
      tx("style.unset", [{ op: "del", table: "styles", id: "pr|base||margin" }]),
    ];
    // The page and its nodes are known from the log alone.
    const draft = draftCommitMessage(log);
    expect(draft.body).toBe(
      "- Pricing (/pricing): create page, add 2 elements, remove 1 element, move <h1>, " +
        "edit 2 texts, update <h1>, restyle 2 elements",
    );
    expect(draft.subject.length).toBeLessThanOrEqual(72);
    expect(draft.subject).toBe(
      "Pricing: create page, add 2 elements, remove 1, move <h1>, +3 more",
    );
  });

  it("lists many pages and counts what does not fit", () => {
    const log = [
      tx("node.setText", [patch("aboutText", { text: "We are" })]),
      tx("style.set", [style("h1", "color"), style("cta", "color")]),
      tx("node.insert", [insert("b1", "blog"), insert("b2", "blog")]),
      tx("node.move", [patch("form", { order: "b" })]),
      tx("style.set", [style("aboutTitle", "color")]),
    ];
    const draft = draftCommitMessage(log, doc);
    expect(draft.subject).toBe(
      "About: edit text, restyle <h1>; Home: restyle 2 elements (+2 more pages)",
    );
    expect(draft.subject.length).toBeLessThanOrEqual(72);
    // Pages appear in the order they were first touched; each gets one line.
    expect(draft.body.split("\n")).toEqual([
      "- About (/about): edit text, restyle <h1>",
      "- Home (/): restyle 2 elements",
      "- Blog (/blog): add 2 elements",
      "- Contact (/contact): move <form>",
    ]);

    const two = draftCommitMessage(log.slice(0, 2), doc);
    expect(two.subject).toBe("About: edit text; Home: restyle 2 elements");
  });

  it("never exceeds 72 characters, even with a very long title", () => {
    const long: DraftDoc = {
      pages: { p: { path: "/p", title: `The ${"very ".repeat(30)}long page title` } },
      nodes: { a: { pageId: "p", tag: "h1" }, b: { pageId: "p", tag: "p" } },
    };
    const draft = draftCommitMessage(
      [
        tx("style.set", [style("a", "color"), style("b", "color")]),
        tx("node.move", [patch("a", { order: "z" })]),
        tx("page.create", [
          { op: "put", table: "pages", id: "q", value: { path: "/q", title: "Q" } },
        ]),
      ],
      long,
    );
    expect(draft.subject.length).toBeLessThanOrEqual(72);
    expect(draft.subject).toBe(
      "The very very very very…: move <h1>, restyle 2 elements (+1 more page)",
    );
    expect(draft.body.split("\n").length).toBe(2);
  });

  it("copes with unknown commands, unknown pages and shared styles", () => {
    const log = [
      tx("collection.reorder", [
        { op: "patch", table: "tokens", id: "t", set: { value: "1" }, unset: [] },
      ]),
      tx(undefined, [patch("h1", { order: "c" })]),
      tx("plugin.magic", [patch("mystery", { order: "c" })]),
      tx("style.set", [style("btnClass", "color"), style("cardClass", "color")]),
      tx("node.setText", [patch("ghost", { text: "?" })]),
    ];
    const draft = draftCommitMessage(log, doc);
    expect(draft.body.split("\n")).toEqual([
      "- Site: edit text, 2 other changes",
      "- Home (/): 1 other change",
      "- Styles: restyle 2 classes",
    ]);
    expect(draft.subject).toBe("Site: edit text, 2 other changes; Home: 1 other change (+1 more)");

    // Without a document, node changes cannot be placed on a page; nothing breaks.
    const blind = draftCommitMessage([tx("node.move", [patch("h1", { order: "d" })])]);
    expect(blind.subject).toBe("Site: move 1 element");
  });

  it("credits agents as co-authors, once each", () => {
    const layout: Actor = { kind: "agent", id: "Layout Agent/7", name: "Layout <Agent>" };
    const copy: Actor = { kind: "agent", id: "copy-bot" };
    const system: Actor = { kind: "system", id: "migrate" };
    const draft = draftCommitMessage(
      [
        tx("style.set", [style("h1", "color")], layout),
        tx("node.setText", [patch("t1", { text: "Hi" })], copy),
        tx("style.set", [style("hero", "color")], layout),
        tx("node.move", [patch("cta", { order: "b" })], system),
        tx("node.move", [patch("cta", { order: "c" })], user),
      ],
      doc,
    );
    expect(draft.coAuthors).toEqual([
      { name: "Layout Agent", email: "layout-agent-7@agents.localhost" },
      { name: "copy-bot", email: "copy-bot@agents.localhost" },
    ]);
    expect(draft.subject).toBe("Home: move <a>, edit text, restyle 2 elements");
  });
});
