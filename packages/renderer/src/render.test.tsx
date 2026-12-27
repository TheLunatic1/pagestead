import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { interpolate, pageLang, renderPageToHtml, resolvePath } from "./index.ts";
import { bodyOf, parseHtml, SiteBuilder } from "./testing.ts";

function canvas(site: SiteBuilder, extra: Parameters<typeof renderPageToHtml>[2] | object = {}) {
  return renderPageToHtml(site.doc, site.pageId, { mode: "canvas", ...extra });
}
function publish(site: SiteBuilder, extra: object = {}) {
  return renderPageToHtml(site.doc, site.pageId, { mode: "publish", ...extra });
}

describe("document shell", () => {
  it("writes doctype, head and the root node as the real body", () => {
    const site = new SiteBuilder("My <Site> & Co");
    site.run("node.setProps", { id: site.rootId, set: { class: "theme", "data-page": "home" } });
    site.style(site.rootId, { margin: "0", background: "#fafafa" });
    site.insert({ tag: "h1", text: "Hi" });

    const html = canvas(site, { head: '<link rel="icon" href="/favicon.ico">' });
    expect(html).toBe(
      '<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"/>' +
        "<title>My &lt;Site&gt; &amp; Co</title>" +
        `<style>cms-island,cms-slot{display:contents}[data-n="${site.rootId}"] {\n  background: #fafafa;\n  margin: 0;\n}\n</style>` +
        '<link rel="icon" href="/favicon.ico"></head>' +
        `<body data-page="home" data-n="${site.rootId}" class="theme"><h1 data-n="n3">Hi</h1></body></html>\n`,
    );

    const published = publish(site);
    expect(published).toContain(`.n\\:${site.rootId}{background:#fafafa;margin:0}</style></head>`);
    expect(published).toContain(
      `<body data-page="home" class="theme n:${site.rootId}"><h1>Hi</h1></body>`,
    );
  });

  it("lets React move title, meta and image preloads into the head", () => {
    const site = new SiteBuilder("Page");
    site.insert({ tag: "img", props: { src: "/a.png" } });
    site.insert({ tag: "title", text: "From the page" });
    const html = publish(site);
    expect(bodyOf(html)).toBe('<img src="/a.png"/>');
    expect(html.slice(0, html.indexOf("</head>"))).toContain("<title>From the page</title>");
  });

  it("takes the document language from page meta, and only a language tag", () => {
    const page = new SiteBuilder().doc.pages;
    const withLang = (lang: unknown) => ({ ...Object.values(page)[0]!, meta: { lang } as never });
    expect(pageLang(withLang("de"))).toBe("de");
    expect(pageLang(withLang("pt-BR"))).toBe("pt-BR");
    expect(pageLang(withLang('de" onload="x'))).toBe("en");
    expect(pageLang(withLang(""))).toBe("en");
    expect(pageLang(withLang(7))).toBe("en");
    expect(pageLang(Object.values(page)[0])).toBe("en");
    expect(pageLang(undefined)).toBe("en");
  });

  it("writes page meta as meta tags and lang on html", () => {
    const site = new SiteBuilder();
    site.doc = {
      ...site.doc,
      pages: {
        [site.pageId]: {
          ...site.doc.pages[site.pageId]!,
          meta: { description: 'A "quoted" page', "og:title": "Home", lang: "de", bad: { a: 1 } },
        },
      },
    };
    const html = publish(site);
    expect(html).toContain('<html lang="de">');
    expect(html).toContain('<meta name="description" content="A &quot;quoted&quot; page"/>');
    expect(html).toContain('<meta property="og:title" content="Home"/>');
    expect(html).not.toContain("bad");
  });

  it("writes the page settings: canonical link, social card, head markup, and the site icon", () => {
    const site = new SiteBuilder();
    site.doc = {
      ...site.doc,
      site: { site: { ...site.doc.site.site!, settings: { favicon: "/icon.svg" } } },
      pages: {
        [site.pageId]: {
          ...site.doc.pages[site.pageId]!,
          meta: {
            canonical: "https://example.com/a?b=1&c=2",
            robots: "noindex",
            "og:image": "https://example.com/card.png",
            "cms:head": '<script async src="https://stats.example/s.js"></script>',
            "cms:css": "h1 { color: red }",
          },
        },
      },
    };
    const html = publish(site, { head: "<!--kit-->" });
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain('<link rel="canonical" href="https://example.com/a?b=1&amp;c=2"/>');
    expect(head).not.toContain('name="canonical"');
    expect(head).toContain('<meta name="robots" content="noindex"/>');
    expect(head).toContain('<meta property="og:image" content="https://example.com/card.png"/>');
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image"/>');
    expect(head).toContain('<link rel="icon" href="/icon.svg"/>');
    expect(head).not.toContain("cms:");
    // The page's own markup comes last but for what the caller adds, exactly as written.
    expect(
      head.endsWith('<script async src="https://stats.example/s.js"></script><!--kit-->'),
    ).toBe(true);
    // The canvas draws the page being edited: the person's scripts do not run there.
    expect(canvas(site)).not.toContain("stats.example");
  });

  it("adds nothing to the head of a page without settings", () => {
    const html = publish(new SiteBuilder());
    expect(html).not.toContain("<link");
    expect(html).not.toContain("twitter:card");
  });

  it("throws for a page that does not exist", () => {
    expect(() => renderPageToHtml(new SiteBuilder().doc, "nope", { mode: "publish" })).toThrow(
      "does not exist",
    );
  });
});

describe("node kinds", () => {
  it("renders elements, text and nesting, with void elements childless", () => {
    const site = new SiteBuilder();
    site.insert({
      tag: "section",
      children: [
        { tag: "h1", text: "Title" },
        { tag: "p", children: [{ text: "one " }, { tag: "em", text: "two" }] },
        {
          tag: "img",
          props: { src: "/a.png", alt: "", loading: "lazy" },
          children: [{ text: "ignored" }],
        },
        { tag: "br" },
      ],
    });
    expect(bodyOf(publish(site))).toBe(
      '<section><h1>Title</h1><p>one <em>two</em></p><img alt="" loading="lazy" src="/a.png"/><br/></section>',
    );
  });

  it("resolves node classes to class names, before the static class attribute", () => {
    const site = new SiteBuilder().addClass("c1", "card").addClass("c2", "card--wide");
    site.insert({ tag: "div", classes: ["c1", "c2"], props: { class: "js-hook" } });
    expect(bodyOf(publish(site))).toBe('<div class="card card--wide js-hook"></div>');
  });

  it("gives every canvas element data-n, and publish output none", () => {
    const site = new SiteBuilder();
    const section = site.insert({
      tag: "section",
      children: [
        { tag: "p", text: "a" },
        { tag: "img" },
        { kind: "html-block", props: { html: "<b>x</b>" } },
      ],
    });
    site.style(section, { padding: "1rem" });
    const doc = parseHtml(canvas(site));
    const elements = [doc.body, ...doc.body.querySelectorAll("*")];
    expect(elements.length).toBe(5);
    for (const element of elements) expect(element.getAttribute("data-n")).toMatch(/^n\d+$/);

    const published = publish(site);
    expect(published).not.toContain("data-n");
    // Only the node with a local style carries a generated class.
    expect(bodyOf(published)).toBe(
      `<section class="n:${section}"><p>a</p><img/><div><b>x</b></div></section>`,
    );
  });

  it("renders an html-block raw when publishing and emits none of it in server canvas output", () => {
    const site = new SiteBuilder();
    const html = '<iframe src="https://example.com/embed"></iframe><script>track()</script>';
    site.insert({ kind: "html-block", props: { html, class: "embed" } });
    expect(bodyOf(publish(site))).toBe(`<div class="embed">${html}</div>`);
    expect(bodyOf(canvas(site))).toBe('<div data-n="n3" class="embed"></div>');
  });

  it("renders kinds without behaviour yet as a plain wrapper around their children", () => {
    const site = new SiteBuilder();
    for (const kind of ["slot", "collection-list", "component", "richtext"] as const)
      site.insert({ kind, children: [{ tag: "p", text: kind }] });
    site.insert({ kind: "richtext", tag: "article", children: [{ text: "x" }] });
    expect(bodyOf(publish(site))).toBe(
      "<div><p>slot</p></div><div><p>collection-list</p></div><div><p>component</p></div>" +
        "<div><p>richtext</p></div><article>x</article>",
    );
  });

  it("keeps script and style content raw, and makes scripts inert on the canvas", () => {
    const site = new SiteBuilder();
    site.insert({ tag: "style", text: "a > b { color: red }" });
    site.insert({ tag: "script", text: 'if (a < b && c) x("</script>");' });
    expect(bodyOf(publish(site))).toBe(
      '<style>a > b { color: red }</style><script>if (a < b && c) x("<\\/script>");</script>',
    );
    expect(bodyOf(canvas(site))).toContain('<script data-n="n4" type="text/plain">');
  });

  it("shows a card for an invalid tag on the canvas and nothing when publishing", () => {
    const site = new SiteBuilder();
    site.insert({ tag: "div><script>alert(1)</script" });
    expect(bodyOf(publish(site))).toBe("");
    const doc = parseHtml(canvas(site));
    expect(doc.querySelectorAll("body script").length).toBe(0);
    expect(doc.querySelector("[data-cms-issue]")?.getAttribute("data-n")).toBe("n3");
  });
});

describe("attribute mapping", () => {
  const one = (props: Record<string, unknown>, tag = "div") => {
    const site = new SiteBuilder();
    site.insert({ tag, props: props as never });
    return bodyOf(publish(site));
  };

  it("maps HTML attribute names onto what React expects", () => {
    expect(one({ for: "email", tabindex: 2, class: "a b" }, "label")).toBe(
      '<label for="email" tabindex="2" class="a b"></label>',
    );
    expect(one({ colspan: "2", "data-x": "1", "aria-label": "Cell" }, "td")).toBe(
      '<td aria-label="Cell" colSpan="2" data-x="1"></td>',
    );
    expect(one({ srcset: "a.png 2x", crossorigin: "anonymous", loading: "lazy" }, "img")).toBe(
      '<img crossorigin="anonymous" loading="lazy" srcSet="a.png 2x"/>',
    );
    expect(one({ viewBox: "0 0 1 1", "stroke-width": "2" }, "svg")).toBe(
      '<svg stroke-width="2" viewBox="0 0 1 1"></svg>',
    );
  });

  it("handles boolean, null, number and aria values", () => {
    expect(one({ disabled: true, hidden: false, title: null }, "button")).toBe(
      '<button disabled=""></button>',
    );
    // In HTML any value of a boolean attribute means present.
    expect(one({ disabled: "", readonly: "readonly", required: "false" }, "input")).toBe(
      '<input disabled="" readOnly="" required=""/>',
    );
    expect(one({ "aria-hidden": true, "aria-expanded": false, "data-on": true })).toBe(
      '<div aria-expanded="false" aria-hidden="true" data-on=""></div>',
    );
    expect(one({ width: 300, hidden: "" }, "img")).toBe('<img hidden="" width="300"/>');
    expect(one({ download: "" }, "a")).toBe('<a download=""></a>');
    expect(one({ download: "report.pdf" }, "a")).toBe('<a download="report.pdf"></a>');
    expect(one({ value: "x", checked: true, type: "checkbox" }, "input")).toBe(
      '<input type="checkbox" checked="" value="x"/>',
    );
    expect(one({ "data-json": { a: [1, 2] } })).toBe(
      '<div data-json="{&quot;a&quot;:[1,2]}"></div>',
    );
  });

  it("prints attributes in one order however the props came to be", () => {
    // Typed in one by one, an edit appends its key; read back from a page file, the
    // keys are in the file's order. Both are the same document and must render alike.
    const edited = new SiteBuilder();
    const a = edited.insert({ tag: "a", props: { title: "T" } });
    edited.run("node.setProps", { id: a, set: { href: "/x" } });
    edited.run("node.setProps", { id: a, set: { "aria-label": "L", style: { color: "red" } } });
    edited.run("node.setProps", {
      id: a,
      set: { style: { margin: "0", color: "red" }, "data-o": { b: 1, a: [{ d: 1, c: 2 }] } },
    });
    edited.run("node.setProps", { id: edited.rootId, set: { lang: "de", class: "x", dir: "ltr" } });
    const island = edited.insert({
      kind: "code-component",
      tag: "c-x",
      props: { b: { z: 1, y: 2 } },
    });
    edited.run("node.setProps", { id: island, set: { a: 1 } });

    const reloaded = new SiteBuilder();
    reloaded.insert({
      tag: "a",
      props: {
        "aria-label": "L",
        "data-o": { a: [{ c: 2, d: 1 }], b: 1 },
        href: "/x",
        style: { color: "red", margin: "0" },
        title: "T",
      },
    });
    reloaded.run("node.setProps", {
      id: reloaded.rootId,
      set: { class: "x", dir: "ltr", lang: "de" },
    });
    reloaded.insert({ kind: "code-component", tag: "c-x", props: { a: 1, b: { y: 2, z: 1 } } });

    const components = { "c-x": () => null };
    const html = publish(edited, { components });
    expect(html).toBe(publish(reloaded, { components }));
    expect(html).toContain(
      '<a aria-label="L" data-o="{&quot;a&quot;:[{&quot;c&quot;:2,&quot;d&quot;:1}],&quot;b&quot;:1}" ' +
        'href="/x" style="color:red;margin:0" title="T"></a>',
    );
    expect(html).toContain('<body dir="ltr" lang="de" class="x">');
    expect(html).toContain(
      'data-props="{&quot;a&quot;:1,&quot;b&quot;:{&quot;y&quot;:2,&quot;z&quot;:1}}"',
    );
  });

  it("turns style strings into inline styles without losing anything", () => {
    expect(
      one({
        style:
          "color: red; background-image: url(data:image/png;base64,AA==); --gap: 4px; -webkit-line-clamp: 2; margin-top: 0 !important",
      }),
    ).toBe(
      '<div style="color:red;background-image:url(data:image/png;base64,AA==);--gap:4px;-webkit-line-clamp:2;margin-top:0 !important"></div>',
    );
    expect(one({ style: { color: "blue", width: 10 } })).toBe(
      '<div style="color:blue;width:10"></div>',
    );
  });

  it("drops event handlers in both modes, and names React reserves", () => {
    const site = new SiteBuilder();
    site.insert({
      tag: "button",
      props: {
        onclick: "alert(1)",
        onClick: "alert(1)",
        ONMOUSEOVER: "alert(1)",
        dangerouslySetInnerHTML: { __html: "<img src=x onerror=alert(1)>" },
        children: "injected",
        ref: "x",
        key: "k",
        type: "button",
      },
      text: "Go",
    });
    expect(bodyOf(publish(site))).toBe('<button type="button">Go</button>');
    expect(bodyOf(canvas(site))).toBe('<button type="button" data-n="n3">Go</button>');
  });

  it("applies the same rules to the body tag", () => {
    const site = new SiteBuilder();
    site.run("node.setProps", {
      id: site.rootId,
      set: { onload: "alert(1)", hidden: true, title: 'a"b', 'x" onload="y': "z" },
    });
    expect(publish(site)).toContain('<body hidden="" title="a&quot;b"></body>');
  });
});

describe("bindings", () => {
  const data = {
    site: { tagline: "Fast <b>sites</b>", year: 2026, nested: { deep: true } },
    items: ["a"],
  };

  it("resolves dotted paths only, through own properties", () => {
    expect(resolvePath("site.tagline", data)).toBe("Fast <b>sites</b>");
    expect(resolvePath("items.0", data)).toBe("a");
    expect(resolvePath("site.missing", data)).toBeUndefined();
    expect(resolvePath("site.constructor", data)).toBeUndefined();
    expect(resolvePath("site.__proto__.x", data)).toBeUndefined();
    expect(resolvePath("items.length", data)).toBe(1);
    expect(resolvePath("site.tagline.toString", data)).toBeUndefined();
    expect(resolvePath("alert(1)", data)).toBeUndefined();
    expect(resolvePath("site['tagline']", data)).toBeUndefined();
    expect(resolvePath("site.tagline", undefined)).toBeUndefined();
  });

  it("interpolates text, keeping unresolved bindings visible only on the canvas", () => {
    expect(interpolate("© {site.year} {site.none}!", data, "canvas")).toBe("© 2026 {site.none}!");
    expect(interpolate("© {site.year} {site.none}!", data, "publish")).toBe("© 2026 !");
    expect(interpolate("{ site.year }", data, "publish")).toBe("2026");
    expect(interpolate("import { useState }", data, "publish")).toBe("import { useState }");
    // An object is not printable, and braces that are not a path are just text.
    expect(interpolate("{site.nested}", data, "publish")).toBe("");
    expect(interpolate("a { color: red } {1+1} {}", data, "publish")).toBe(
      "a { color: red } {1+1} {}",
    );
  });

  it("renders bound text and attributes, escaped", () => {
    const site = new SiteBuilder();
    site.insert({ tag: "p", text: "{site.tagline}" });
    site.insert({
      tag: "p",
      children: [{ kind: "text", text: "", bindings: { text: "site.year" } }],
    });
    site.insert({
      tag: "a",
      props: { href: "/fallback" },
      bindings: { href: "site.url", title: "{site.tagline}", "data-missing": "site.nope" },
    });
    expect(bodyOf(publish(site, { data }))).toBe(
      '<p>Fast &lt;b&gt;sites&lt;/b&gt;</p><p>2026</p><a href="/fallback" title="Fast &lt;b&gt;sites&lt;/b&gt;"></a>',
    );
    const onCanvas = bodyOf(canvas(site));
    expect(onCanvas).toContain(">{site.tagline}</p>");
    expect(onCanvas).toContain(">{site.year}</p>");
    expect(onCanvas).toContain(
      'data-missing="{site.nope}" href="/fallback" title="{site.tagline}"',
    );
    expect(bodyOf(publish(site))).toBe('<p></p><p></p><a href="/fallback"></a>');
  });
});

describe("hostile input stays inert", () => {
  it("escapes text, attributes, styles and the title", () => {
    const site = new SiteBuilder("</title><script>alert(1)</script>");
    const payload = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
    const box = site.insert({
      tag: "div",
      text: `<script>alert(1)</script>${payload}`,
      props: {
        title: payload,
        "data-x": payload,
        style: `color: red" onmouseover="alert(1); background: url("${payload}")`,
        href: "javascript:alert(1)",
        [`x${payload}`]: "1",
        'a="b" onclick': "alert(1)",
      },
    });
    site.insert({ tag: "a", props: { href: " JavaScript:alert(1)" }, text: "link" });
    site.style(box, { color: "red;}</style><script>alert(1)</script>", content: '"</style>"' });
    site.style(box, { width: "1px" }, "base", ":hover{}</style><script>alert(1)</script>");

    for (const html of [canvas(site), publish(site)]) {
      const doc = parseHtml(html);
      expect(doc.querySelectorAll("script").length).toBe(0);
      expect(doc.querySelectorAll("img").length).toBe(0);
      expect(doc.querySelectorAll("style").length).toBe(1);
      expect(html.match(/<\/style/gi)).toHaveLength(1);
      expect(html.match(/<\/title/gi)).toHaveLength(1);
      for (const element of doc.querySelectorAll("*"))
        for (const name of element.getAttributeNames()) expect(name).not.toMatch(/^on/i);
      const div = doc.querySelector("body > div")!;
      expect(div.textContent).toBe(`<script>alert(1)</script>${payload}`);
      expect(div.getAttribute("title")).toBe(payload);
      expect(div.getAttribute("data-x")).toBe(payload);
      for (const link of doc.querySelectorAll("[href]"))
        expect(link.getAttribute("href")).toMatch(
          /^javascript:throw new Error\('React has blocked/,
        );
    }
  });
});

function Hero(props: { title: string; count?: number; children?: ReactNode }) {
  return (
    <header className="hero">
      <h1>{props.title}</h1>
      {props.children}
    </header>
  );
}
function Broken(): ReactNode {
  throw new Error("boom <b>");
}

describe("code components", () => {
  function build(): SiteBuilder {
    const site = new SiteBuilder();
    site.insert({ tag: "p", text: "before" });
    site.insert({
      kind: "code-component",
      tag: "c-hero",
      props: { title: "Hello", count: 3 },
      bindings: { title: "site.name" },
      children: [{ tag: "span", text: "inside" }],
    });
    site.insert({ kind: "code-component", tag: "c-broken" });
    site.insert({ kind: "code-component", tag: "c-missing" });
    site.insert({ tag: "p", text: "after" });
    return site;
  }
  const components = { "c-hero": Hero, "c-broken": Broken };
  const data = { site: { name: 'A "quoted" name' } };

  it("passes props and child nodes, and marks islands up when publishing", () => {
    const html = bodyOf(publish(build(), { components, data }));
    expect(html).toBe(
      "<p>before</p>" +
        '<cms-island data-island="c-hero" data-props="{&quot;count&quot;:3,&quot;title&quot;:&quot;A \\&quot;quoted\\&quot; name&quot;}">' +
        '<header class="hero"><h1>A &quot;quoted&quot; name</h1><cms-slot><span>inside</span></cms-slot></header>' +
        "</cms-island>" +
        "<p>after</p>",
    );
  });

  it("isolates a failing component: a card on the canvas, nothing when publishing", () => {
    const html = canvas(build(), { components, data });
    const doc = parseHtml(html);
    expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["before", "after"]);
    expect(doc.querySelector("h1")?.textContent).toBe('A "quoted" name');
    expect(doc.querySelector("cms-slot span")?.getAttribute("data-n")).toBe("n5");

    const islands = [...doc.querySelectorAll("cms-island")];
    expect(islands.map((el) => el.getAttribute("data-n"))).toEqual(["n4", "n6", "n7"]);
    expect(islands.every((el) => !el.hasAttribute("data-island"))).toBe(true);
    const cards = [...doc.querySelectorAll("[data-cms-issue]")].map((el) => el.textContent);
    expect(cards).toEqual([
      "c-broken failed to renderboom <b>",
      'Component "c-missing" is not registered',
    ]);
    expect(doc.querySelectorAll("b").length).toBe(0);
  });

  it("reports a failing component to the caller, in both modes", () => {
    for (const render of [canvas, publish]) {
      const failed: string[] = [];
      render(build(), {
        components,
        data,
        onComponentError: (tag, error) => failed.push(`${tag}: ${(error as Error).message}`),
      });
      expect(failed).toEqual(["c-broken: boom <b>"]);
    }
  });

  it("styles a component node through its wrapper", () => {
    const site = new SiteBuilder().addClass("c1", "wide");
    const id = site.insert({
      kind: "code-component",
      tag: "c-hero",
      classes: ["c1"],
      props: { title: "T" },
    });
    site.style(id, { display: "block" });
    const html = publish(site, { components });
    expect(html).toContain("<style>cms-island,cms-slot{display:contents}");
    expect(html).toContain(`<cms-island class="wide n:${id}" data-island="c-hero"`);
  });
});
