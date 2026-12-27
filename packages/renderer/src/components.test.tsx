import { compileCss, compileSurroundings } from "@pagestead/css";
import { children, sanitizeRichText } from "@pagestead/doc";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { renderPageToHtml } from "./index.ts";
import { bodyOf, SiteBuilder } from "./testing.ts";

const body = (site: SiteBuilder, mode: "canvas" | "publish") =>
  bodyOf(renderPageToHtml(site.doc, site.pageId, { mode }));
const css = (site: SiteBuilder, mode: "canvas" | "publish") => {
  const html = renderPageToHtml(site.doc, site.pageId, { mode });
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("");
};

/** A card component: `article > (h3 > text, div (slot) > p, a)`, saved from the page. */
function cardSite() {
  const site = new SiteBuilder();
  const article = site.insert({
    tag: "article",
    styles: { padding: "24px" },
    children: [
      { tag: "h3", text: "Title" },
      { tag: "div", children: [{ tag: "p", text: "Default" }] },
      { tag: "a", props: { href: "/more" }, text: "More" },
    ],
  });
  const [h3, slot, link] = children(site.doc, article).map((n) => n.id) as [string, string, string];
  const made = site.run("component.create", { name: "Card", nodeId: article }) as {
    instanceId: string;
  };
  site.run("component.bindProp", {
    id: "card",
    nodeId: h3,
    target: "text",
    prop: { name: "heading", type: "text" },
  });
  site.run("component.bindProp", {
    id: "card",
    nodeId: link,
    target: "href",
    prop: { name: "link", type: "link" },
  });
  site.run("component.addSlot", { id: "card", nodeId: slot, name: "body" });
  site.run("component.addVariant", { id: "card", name: "Dark" });
  site.style(`${article}.dark`, { background: "black" });
  site.style(`${h3}.dark`, { color: "white" });
  return { site, article, h3, slot, link, first: made.instanceId };
}

describe("instances", () => {
  it("leaves out an attribute whose property nobody set, on the canvas too", () => {
    const { site, link, first } = cardSite();
    site.run("component.bindProp", {
      id: "card",
      nodeId: link,
      target: "aria-label",
      prop: { name: "spoken", type: "text" },
    });
    expect(body(site, "canvas")).not.toContain("aria-label");
    expect(body(site, "publish")).not.toContain("aria-label");
    site.run("instance.setProp", { id: first, props: { spoken: "More about cards" } });
    expect(body(site, "publish")).toContain('aria-label="More about cards"');
  });

  it("marks an empty slot on the canvas only, so that something can be dropped in it", () => {
    const { site, first } = cardSite();
    const fill = children(site.doc, first)[0]!;
    site.run("node.remove", { id: children(site.doc, fill.id)[0]!.id });
    expect(body(site, "canvas")).toContain('data-slot-empty=""');
    expect(body(site, "publish")).not.toContain("data-slot-empty");
  });

  it("publishes the master's plain markup: no wrapper, no data attributes, no script", () => {
    const { site, article, h3, slot, link, first } = cardSite();
    expect(body(site, "publish")).toBe(
      `<article class="n:${article}"><h3>Title</h3><div><p>Default</p></div><a href="/more">More</a></article>`,
    );
    // The instance and its slot content answer to their own nodes, the rest to none.
    const fill = children(site.doc, first)[0]!;
    const kept = children(site.doc, fill.id)[0]!;
    expect(body(site, "canvas")).toBe(
      `<article data-n="${first}" data-c="${article}"><h3 data-c="${h3}">Title</h3>` +
        `<div data-n="${fill.id}" data-c="${slot}"><p data-n="${kept.id}">Default</p></div>` +
        `<a href="/more" data-c="${link}">More</a></article>`,
    );
  });

  it("every instance shares the master's rules; props, variants and own styles differ", () => {
    const { site, article, h3, slot, first } = cardSite();
    const second = (
      site.run("instance.insert", {
        componentId: "card",
        parentId: site.rootId,
        props: { heading: "Second", link: "/two" },
        variants: ["dark"],
      }) as { id: string }
    ).id;
    site.style(second, { padding: "4px" }, "mobile");
    const fill = children(site.doc, second)[0]!.id;
    const kept = children(site.doc, fill)[0]!.id;

    const published = body(site, "publish");
    expect(published).toBe(
      `<article class="n:${article}"><h3>Title</h3><div><p>Default</p></div><a href="/more">More</a></article>` +
        `<article class="n:${article} n:${article}.dark n:${second}"><h3 class="n:${h3}.dark">Second</h3>` +
        `<div><p>Default</p></div><a href="/two">More</a></article>`,
    );
    const sheet = css(site, "publish");
    // One rule for the master however many instances, then the variant, then the instance.
    const at = (text: string) => sheet.indexOf(text);
    expect(sheet.match(/padding:24px/g)).toHaveLength(1);
    expect(at(`.n\\:${article}{padding:24px}`)).toBeGreaterThan(-1);
    expect(at(`.n\\:${article}\\.dark{background:black}`)).toBeGreaterThan(at(`.n\\:${article}{`));
    expect(at(`.n\\:${second}{padding:4px}`)).toBeGreaterThan(at(`.n\\:${article}\\.dark{`));

    // The canvas: the instance and its slot answer to their own nodes, the rest to none.
    const drawn = body(site, "canvas");
    expect(drawn).toContain(`<article data-n="${second}" data-c="${article} ${article}.dark">`);
    expect(drawn).toContain(
      `<div data-n="${fill}" data-c="${slot}"><p data-n="${kept}">Default</p></div>`,
    );
    expect(css(site, "canvas")).toContain(`[data-c~="${article}.dark"] {\n  background: black;`);
    expect(first).not.toBe(second);
  });

  it("draws an instance's slot content in the master's container", () => {
    const { site } = cardSite();
    const id = (
      site.run("instance.insert", { componentId: "card", parentId: site.rootId }) as {
        id: string;
      }
    ).id;
    const fill = children(site.doc, id)[0]!.id;
    site.run("node.remove", { id: children(site.doc, fill)[0]!.id });
    site.insert({ tag: "ul", children: [{ tag: "li", text: "Mine" }] }, fill);
    site.style(fill, { gap: "8px" });
    expect(body(site, "publish")).toContain(
      `<div class="n:${fill}"><ul><li>Mine</li></ul></div><a href="/more">More</a></article>`,
    );
  });

  it("a master edit shows on every instance", () => {
    const { site, link } = cardSite();
    site.run("instance.insert", { componentId: "card", parentId: site.rootId });
    site.run("node.setText", { id: link, text: "Read on" });
    expect(body(site, "publish").match(/Read on/g)).toHaveLength(2);
  });

  it("nests: a component inside a component, with the outer one restyling it", () => {
    const { site, article } = cardSite();
    const outer = site.run("component.create", { name: "Feature" }) as {
      id: string;
      rootId: string;
    };
    const inner = (
      site.run("instance.insert", {
        componentId: "card",
        parentId: outer.rootId,
        props: { heading: "Inside" },
        variants: ["dark"],
      }) as { id: string }
    ).id;
    site.style(inner, { margin: "2px" });
    site.run("node.setProps", { id: inner, set: {} });
    site.run("component.setProps", { id: outer.id, props: [{ name: "title", type: "text" }] });
    site.doc = structuredClone(site.doc);
    site.doc.nodes[inner]!.bindings = { heading: "props.title" };
    const placed = (
      site.run("instance.insert", {
        componentId: outer.id,
        parentId: site.rootId,
        props: { title: "Passed down" },
      }) as { id: string }
    ).id;
    const published = body(site, "publish");
    expect(published).toContain(
      `<div><article class="n:${article} n:${article}.dark n:${inner}"><h3`,
    );
    expect(published).toContain(">Passed down</h3>");
    const sheet = css(site, "publish");
    // The inner component's rules come before the outer one's rule for its instance of it.
    expect(sheet.indexOf(`.n\\:${article}\\.dark{`)).toBeLessThan(sheet.indexOf(`.n\\:${inner}{`));
    expect(body(site, "canvas")).toContain(`<div data-n="${placed}" data-c="${outer.rootId}">`);
  });

  it("booleans show or hide, colors are variables, rich text is reduced to inline markup", () => {
    const { site, article, link, first } = cardSite();
    site.run("component.bindProp", {
      id: "card",
      nodeId: link,
      target: "show",
      prop: { name: "more", type: "boolean" },
    });
    const body2 = children(site.doc, article)[1]!.id;
    site.run("component.removeSlot", { id: "card", name: "body" });
    site.run("component.bindProp", {
      id: "card",
      nodeId: body2,
      target: "html",
      prop: { name: "text", type: "richtext" },
    });
    site.run("component.setProps", {
      id: "card",
      props: [
        ...site.doc.components.card!.props,
        { name: "accent", type: "color", default: "red" },
      ],
    });
    site.run("instance.setProp", {
      id: first,
      props: {
        more: false,
        text: 'Hi <b>there</b> <script>alert(1)</script><a href="javascript:x" onclick="y">l</a>',
        accent: "blue",
      },
    });
    const published = body(site, "publish");
    expect(published).toBe(
      `<article style="--accent:blue" class="n:${article}"><h3>Title</h3>` +
        "<div>Hi <b>there</b> &lt;script&gt;alert(1)&lt;/script&gt;<a>l</a></div></article>",
    );
    site.run("instance.reset", { id: first, props: "all" });
    expect(body(site, "publish")).toContain('<article style="--accent:red"');
    expect(body(site, "publish")).toContain("<p>Default</p></div><a");
  });

  it("a master shown by itself takes the text styles of the page, and publishes none", () => {
    const { site } = cardSite();
    site.style(site.rootId, { "font-family": "Georgia", "min-height": "100vh" });
    site.style(site.rootId, { "font-size": "14px" }, "mobile");
    const frame = site.doc.components.card!.rootNodeId;
    const css = compileSurroundings(site.doc, "card", site.pageId);
    expect(css).toContain(`[data-n="${frame}"] {\n  font-family: Georgia;\n}`);
    expect(css).toMatch(/@media \(max-width: 767px\) \{\n[^}]*font-size: 14px;/);
    expect(css).not.toContain("min-height");
    expect(compileSurroundings(site.doc, "card")).toBe(css);
    expect(compileSurroundings(site.doc, site.pageId)).toBe("");
    expect(compileCss(site.doc, { mode: "publish" })).not.toContain(frame);
  });

  it("an instance in the slot of another does not take that one's color", () => {
    const { site, first } = cardSite();
    site.run("component.setProps", {
      id: "card",
      props: [...site.doc.components.card!.props, { name: "tone", type: "color" }],
    });
    site.run("instance.setProp", { id: first, props: { tone: "red" } });
    const fill = children(site.doc, first)[0]!.id;
    site.run("instance.insert", { componentId: "card", parentId: fill });
    site.run("instance.insert", { componentId: "card", parentId: site.rootId });
    const styles = [...body(site, "publish").matchAll(/<article( style="[^"]*")?/g)];
    expect(styles.map((match) => match[1] ?? "")).toEqual([
      ' style="--tone:red"',
      ' style="--tone:initial"',
      "",
    ]);
  });

  it("an instance of nothing draws nothing when published and says so on the canvas", () => {
    const { site, first } = cardSite();
    site.doc = structuredClone(site.doc);
    site.doc.nodes[first]!.tag = "x-gone";
    expect(body(site, "publish")).toBe("");
    expect(body(site, "canvas")).toContain("cannot be drawn");
  });
});

describe("rich text", () => {
  it("keeps inline tags, closes what is open, and drops everything else", () => {
    expect(sanitizeRichText("a <b>b <i>c</b> d")).toBe("a <b>b <i>c</i></b> d");
    expect(sanitizeRichText("x<br/>y</em>")).toBe("x<br>y");
    expect(sanitizeRichText('<a href="/ok?a=1&b=2">k</a>')).toBe('<a href="/ok?a=1&amp;b=2">k</a>');
    expect(sanitizeRichText('<a href="&#106;avascript:x">k</a>')).toBe(
      '<a href="&amp;#106;avascript:x">k</a>',
    );
    expect(sanitizeRichText("<img src=x onerror=y>")).toBe("&lt;img src=x onerror=y&gt;");
    expect(sanitizeRichText("1 < 2 & 3 &amp; 4")).toBe("1 &lt; 2 &amp; 3 &amp; 4");
  });

  it("never lets through a tag outside its list or an attribute other than a safe href", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.string({ maxLength: 8 }),
            fc.constantFrom(
              "<script>",
              "</script>",
              "<b>",
              "</b>",
              '<a href="javascript:alert(1)">',
              "<a href='data:text/html,x'>",
              '<a href="/x" onclick="y">',
              "<img src=x onerror=alert(1)>",
              "<",
              ">",
              '"',
              "<svg/onload=1>",
              "<b onmouseover=x>",
              "<!--",
            ),
          ),
          { maxLength: 12 },
        ),
        (parts) => {
          const out = sanitizeRichText(parts.join(""));
          const tags = [...out.matchAll(/<[^>]*>/g)].map((m) => m[0]);
          for (const tag of tags)
            expect(tag).toMatch(
              /^<\/?(?:b|strong|i|em|u|s|code|mark|small|sub|sup|span|a|br)>$|^<a href="[^"<>]*">$/,
            );
          expect(out).not.toMatch(/href="\s*(?:javascript|data|vbscript):/i);
          // What is left outside the tags holds no markup at all.
          expect(out.replace(/<[^>]*>/g, "")).not.toMatch(/[<>]/);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
