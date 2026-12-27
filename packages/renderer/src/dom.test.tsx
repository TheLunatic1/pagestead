// @vitest-environment happy-dom
import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocStore,
  hydrateIslands,
  PageRenderer,
  type PageRendererProps,
  renderPageToHtml,
} from "./index.ts";
import { makeInert } from "./sanitize.ts";
import { bodyOf, parseHtml, SiteBuilder } from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  errors.mockRestore();
});

async function mount(props: PageRendererProps): Promise<void> {
  await act(async () => root.render(<PageRenderer {...props} />));
}

/** A page with two sections; returns the ids the tests poke at. */
function page() {
  const site = new SiteBuilder().addClass("c1", "box");
  const first = site.insert({
    tag: "section",
    props: { id: "first" },
    children: [
      { tag: "h1", text: "Title" },
      { tag: "p", props: { id: "para" }, text: "Body" },
    ],
  });
  const second = site.insert({
    tag: "section",
    classes: ["c1"],
    children: [{ tag: "p", text: "Other" }],
  });
  const para = site.find("para");
  const text = Object.values(site.doc.nodes).find((n) => n.parentId === para)!.id;
  return { site, first, second, para, text };
}

describe("render isolation", () => {
  it("re-renders only the node that changed when given a new doc", async () => {
    const { site, para, text, first } = page();
    const counts = new Map<string, number>();
    const onNodeRender = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
    const props = { pageId: site.pageId, mode: "canvas" as const, onNodeRender };

    await mount({ ...props, doc: site.doc });
    // First paint: every node once (page root, 2 sections, h1, 2 p, 3 texts).
    expect(counts.size).toBe(Object.keys(site.doc.nodes).length);
    expect([...counts.values()].every((n) => n === 1)).toBe(true);

    counts.clear();
    site.run("node.setText", { id: text, text: "Edited" });
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([[text, 1]]);
    expect(container.querySelector(`[data-n="${para}"]`)?.textContent).toBe("Edited");

    counts.clear();
    site.run("node.setProps", { id: para, set: { title: "tip" } });
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([[para, 1]]);
    expect(container.querySelector(`[data-n="${para}"]`)?.getAttribute("title")).toBe("tip");

    // A new child re-renders its parent (the child list changed) and itself, nothing else.
    counts.clear();
    const added = site.insert({ tag: "hr" }, first);
    await mount({ ...props, doc: site.doc });
    expect([...counts].sort()).toEqual(
      [
        [first, 1],
        [added, 1],
      ].sort(),
    );

    // A node's first local style changes its snapshot once (it now has a style source);
    // after that, styles live in the stylesheet and a style edit re-renders no node at all.
    counts.clear();
    site.style(para, { color: "red" });
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([[para, 1]]);
    counts.clear();
    site.style(para, { color: "blue", margin: "0" }).style("c1", { padding: "4px" }, "mobile");
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([]);

    // Renaming a class touches exactly the nodes that use it.
    counts.clear();
    site.addClass("c1", "panel");
    await mount({ ...props, doc: site.doc });
    expect(counts.size).toBe(1);
    expect(container.querySelector(".panel")).not.toBeNull();

    counts.clear();
    site.run("node.remove", { id: added });
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([[first, 1]]);
    expect(container.querySelector("hr")).toBeNull();
  });

  it("does the same through a live store, without the parent rendering at all", async () => {
    const { site, text, second } = page();
    const counts = new Map<string, number>();
    const onNodeRender = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
    const store = createDocStore(site.doc);
    const stable = store.getSnapshot(second);
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas", store, onNodeRender });

    counts.clear();
    site.run("node.setText", { id: text, text: "Live" });
    await act(async () => store.setDoc(site.doc));
    expect([...counts]).toEqual([[text, 1]]);
    expect(container.textContent).toContain("Live");
    // Untouched nodes keep the very same snapshot object.
    expect(store.getSnapshot(second)).toBe(stable);
  });

  it("gives a newly styled node its generated class in publish mode, and only that node", async () => {
    const { site, para } = page();
    const counts = new Map<string, number>();
    const onNodeRender = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
    const props = { pageId: site.pageId, mode: "publish" as const, onNodeRender };
    await mount({ ...props, doc: site.doc });
    expect(container.innerHTML).not.toContain("data-n");
    counts.clear();
    site.style(para, { color: "red" });
    await mount({ ...props, doc: site.doc });
    expect([...counts]).toEqual([[para, 1]]);
    expect(container.querySelector("#para")?.className).toBe(`n:${para}`);
  });
});

describe("mounting", () => {
  it("mirrors the page root onto the real body and restores it on unmount", async () => {
    const { site } = page();
    site.run("node.setProps", { id: site.rootId, set: { class: "theme", "data-page": "home" } });
    document.body.setAttribute("class", "editor-frame");
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas" });

    expect(document.body.getAttribute("data-n")).toBe(site.rootId);
    expect(document.body.getAttribute("class")).toBe("theme");
    expect(document.body.getAttribute("data-page")).toBe("home");
    // Nothing of the renderer's own stands between the mount point and the page.
    expect([...container.children].map((el) => el.localName)).toEqual(["section", "section"]);
    expect(document.querySelector("[data-cms-root]")).toBeNull();

    site.run("node.setProps", { id: site.rootId, set: { class: "dark" }, unset: ["data-page"] });
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas" });
    expect(document.body.getAttribute("class")).toBe("dark");
    expect(document.body.hasAttribute("data-page")).toBe(false);

    await act(async () => root.render(null));
    expect(document.body.getAttribute("class")).toBe("editor-frame");
    expect(document.body.hasAttribute("data-n")).toBe(false);
  });

  it("keeps the body untouched with mount inline", async () => {
    const { site } = page();
    site.run("node.setProps", { id: site.rootId, set: { class: "theme" } });
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas", mount: "inline" });
    expect(document.body.hasAttribute("data-n")).toBe(false);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute("data-n")).toBe(site.rootId);
    expect(wrapper.className).toBe("theme");
  });

  it("produces the same markup on the client as the server does", async () => {
    const { site } = page();
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas" });
    const server = bodyOf(renderPageToHtml(site.doc, site.pageId, { mode: "canvas" }));
    expect(container.innerHTML).toBe(server);
  });

  it("makes the root's children the children of body when mounted on it, as published", async () => {
    const site = new SiteBuilder();
    site.insert({ tag: "main", children: [{ tag: "h2", text: "Title" }] });
    site.insert({ tag: "footer", text: "End" });
    const onBody = createRoot(document.body);
    await act(async () =>
      onBody.render(<PageRenderer doc={site.doc} pageId={site.pageId} mode="canvas" />),
    );
    const published = parseHtml(renderPageToHtml(site.doc, site.pageId, { mode: "publish" }));
    for (const selector of ["body > main", "body > footer", "body > main > h2", "body > *"])
      expect(document.querySelectorAll(selector).length, selector).toBe(
        published.querySelectorAll(selector).length,
      );
    expect(document.querySelectorAll(`[data-n="${site.rootId}"] > footer`)).toHaveLength(1);
    expect([...document.body.children].map((el) => el.localName)).toEqual(["main", "footer"]);
    await act(async () => onBody.unmount());
  });
});

function Counter(props: { start: number; children?: ReactNode }) {
  const [count, setCount] = useState(props.start);
  return (
    <div className="counter">
      <button type="button" onClick={() => setCount(count + 1)}>
        Count {count}
      </button>
      {props.children}
    </div>
  );
}
function Fragile(props: { fail?: boolean }): ReactNode {
  if (props.fail) throw new Error("kaput");
  return <em>fine</em>;
}

describe("code components on the client", () => {
  const components = { "c-counter": Counter, "c-fragile": Fragile };

  it("contains a throwing component, shows a card, and recovers when the node is fixed", async () => {
    const site = new SiteBuilder();
    site.insert({ tag: "p", text: "before" });
    const fragile = site.insert({
      kind: "code-component",
      tag: "c-fragile",
      props: { fail: true },
    });
    site.insert({ tag: "p", text: "after" });
    const props = { pageId: site.pageId, mode: "canvas" as const, components };

    await mount({ ...props, doc: site.doc });
    expect([...container.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "before",
      "after",
    ]);
    const island = container.querySelector(`cms-island[data-n="${fragile}"]`)!;
    expect(island.querySelector("[data-cms-issue]")?.textContent).toBe(
      "c-fragile failed to renderkaput",
    );

    site.run("node.setProps", { id: fragile, set: { fail: false } });
    await mount({ ...props, doc: site.doc });
    expect(island.querySelector("[data-cms-issue]")).toBeNull();
    expect(island.textContent).toBe("fine");
  });

  it("renders nothing for a throwing component in publish mode", async () => {
    const site = new SiteBuilder();
    site.insert({ tag: "p", text: "before" });
    site.insert({ kind: "code-component", tag: "c-fragile", props: { fail: true } });
    await mount({ doc: site.doc, pageId: site.pageId, mode: "publish", components });
    expect(container.textContent).toBe("before");
    expect(container.querySelector("[data-cms-issue]")).toBeNull();
  });

  it("hydrates published islands in place, keeping slotted page content", async () => {
    const site = new SiteBuilder();
    site.insert({ tag: "p", text: "static" });
    site.insert({
      kind: "code-component",
      tag: "c-counter",
      props: { start: 5 },
      children: [{ tag: "span", props: { id: "slotted" }, text: "from the page" }],
    });
    site.insert({ kind: "code-component", tag: "c-unknown" });
    const html = renderPageToHtml(site.doc, site.pageId, { mode: "publish", components });
    document.body.innerHTML = bodyOf(html);
    const button = document.querySelector("button")!;
    const slotted = document.querySelector("#slotted")!;
    expect(button.textContent).toBe("Count 5");

    let roots: Root[] = [];
    await act(async () => {
      roots = hydrateIslands(components);
    });
    expect(roots).toHaveLength(1);
    // Hydration adopted the server markup: same elements, no mismatch reported.
    expect(document.querySelector("button")).toBe(button);
    expect(document.querySelector("#slotted")).toBe(slotted);
    expect(errors).not.toHaveBeenCalled();

    await act(async () => button.click());
    expect(button.textContent).toBe("Count 6");
    expect(document.querySelector("p")?.textContent).toBe("static");
    await act(async () => {
      for (const r of roots) r.unmount();
    });
  });
});

describe("html blocks on the canvas", () => {
  it("disarms frames and nested templates before they are ever attached", () => {
    const template = document.createElement("template");
    template.innerHTML =
      '<iframe id="frame" srcdoc="<script>parent.pwned = true</script>" src="data:text/html,x"></iframe>' +
      '<img id="svg" src="data:image/svg+xml,%3Csvg/%3E">' +
      '<template><img onerror="x()"></template>';
    makeInert(template.content);
    expect(template.content.querySelector("#frame")?.getAttributeNames()).toEqual(["id"]);
    expect(template.content.querySelector("#svg")?.hasAttribute("src")).toBe(true);
    const nested = template.content.querySelector("template") as HTMLTemplateElement;
    expect(nested.content.querySelector("img")?.hasAttribute("onerror")).toBe(false);
  });

  it("inserts the markup with scripts, handlers and script URLs disarmed", async () => {
    const site = new SiteBuilder();
    (globalThis as { pwned?: boolean }).pwned = false;
    const block = site.insert({
      kind: "html-block",
      props: {
        html:
          '<p id="kept" class="x">kept</p>' +
          "<script>globalThis.pwned = true</script>" +
          '<img id="pic" src="/a.png" onerror="globalThis.pwned = true" ONLOAD="x()">' +
          '<a id="js" href=" java\nscript:alert(1)">x</a>' +
          '<a id="ok" href="https://example.com">y</a>' +
          '<form id="form" action="javascript:alert(1)"><button formaction="vbscript:x">b</button></form>' +
          '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example/">',
      },
    });
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas" });
    const host = container.querySelector(`[data-n="${block}"]`)!;

    expect(host.querySelector("#kept")?.textContent).toBe("kept");
    expect(host.querySelector("script")?.getAttribute("type")).toBe("text/plain");
    expect(host.querySelector("#pic")?.getAttributeNames().sort()).toEqual(["id", "src"]);
    expect(host.querySelector("#js")?.hasAttribute("href")).toBe(false);
    expect(host.querySelector("#ok")?.getAttribute("href")).toBe("https://example.com");
    expect(host.querySelector("#form")?.hasAttribute("action")).toBe(false);
    expect(host.querySelector("button")?.hasAttribute("formaction")).toBe(false);
    expect(host.querySelector("base, meta")).toBeNull();
    expect((globalThis as { pwned?: boolean }).pwned).toBe(false);

    site.run("node.setProps", { id: block, set: { html: "<b>new</b>" } });
    await mount({ doc: site.doc, pageId: site.pageId, mode: "canvas" });
    expect(host.innerHTML).toBe("<b>new</b>");
  });
});
