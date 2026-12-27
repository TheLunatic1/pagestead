import { createRegistry } from "@pagestead/commands";
import { apply, children, diff, validate } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { nasty } from "./arbitraries.ts";
import {
  canonicalize,
  parseSite,
  routeToStem,
  type SiteFiles,
  SourceError,
  serializePage,
  serializeSite,
  serializeSubtree,
  stemToRoute,
} from "./index.ts";

const registry = createRegistry();

/** A small site built the way the Studio builds one. */
function site() {
  const state = { doc: emptyDocument() };
  let counter = 0;
  const run = (name: string, input: unknown) => {
    const out = registry.execute(name, input, {
      doc: state.doc,
      actor: { kind: "user", id: "u1" },
      permissions: "*",
      newId: () => `n${++counter}`,
    });
    state.doc = out.doc;
    return out.result as Record<string, string>;
  };
  state.doc.styleSources.btn = { id: "btn", kind: "class", name: "btn" };
  state.doc.styleSources.k7 = { id: "k7", kind: "class", name: "card" };
  state.doc.tokens.t1 = {
    id: "t1",
    kind: "color",
    name: "brand",
    value: "#0af",
    modes: { dark: "#08c" },
  };
  state.doc.tokens.gap = { id: "gap", kind: "other", name: "gap", value: "8px", modes: {} };

  const { rootNodeId } = run("page.create", { path: "/", title: "Home" });
  const section = run("node.insert", {
    parentId: rootNodeId,
    node: {
      tag: "section",
      classes: ["k7"],
      children: [
        {
          tag: "h1",
          children: [{ text: "Fast " }, { tag: "em", text: "and" }, { text: " small" }],
        },
        {
          tag: "a",
          classes: ["btn"],
          props: { href: "/start", download: true, tabindex: 0 },
          bindings: { href: "cta.url" },
          text: "Start",
        },
        { tag: "img", props: { src: "/a.png", alt: "" } },
        { kind: "code-component", tag: "c-hero3d", props: { count: 3, label: "Hi" } },
      ],
    },
  }).id!;
  run("style.set", { sourceId: section, declarations: { padding: "24px", color: "var(--brand)" } });
  run("style.set", {
    sourceId: section,
    state: ":hover",
    declarations: { color: "red !important" },
  });
  run("style.set", { sourceId: section, breakpointId: "mobile", declarations: { padding: "8px" } });
  run("style.set", { sourceId: "btn", declarations: { background: 'url("a;b}.png")' } });
  run("page.create", { path: "/blog/[slug]", title: "Post" });
  return { state, run, rootNodeId: rootNodeId! };
}

describe("the written files", () => {
  const { doc } = site().state;
  const files = serializeSite(doc);

  test("are these files", () => {
    expect(Object.keys(files)).toEqual([
      "cms.config.json",
      "styles/tokens.css",
      "styles/classes.css",
      "pages/index.page.html",
      "pages/index.page.css",
      "pages/blog/[slug].page.html",
      "pages/blog/[slug].page.css",
    ]);
  });

  test("page HTML", () => {
    expect(files["pages/index.page.html"]).toBe(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Home</title>
<meta name="cms:page" content="n1">
<link rel="stylesheet" href="../styles/tokens.css" data-cms>
<link rel="stylesheet" href="../styles/classes.css" data-cms>
<link rel="stylesheet" href="index.page.css" data-cms>
</head>
<body data-n="n2">
  <section data-n="n3" class="card">
    <h1 data-n="n4">Fast <em data-n="n5">and</em> small</h1>
    <a data-n="n6" class="btn" download href="/start" data-props='{"tabindex":0}' data-bind-href="cta.url">Start</a><img data-n="n7" alt="" src="/a.png">
    <c-hero3d data-n="n8" label="Hi" data-props='{"count":3}'></c-hero3d>
  </section>
</body>
</html>
`);
  });

  test("text needs no id in the file: it is its parent's id and its order key", () => {
    expect(files["pages/index.page.html"]).not.toContain("data-t");
    expect(children(doc, "n4").map((n) => [n.id, n.order, n.text ?? n.tag])).toEqual([
      ["n4.a0", "a0", "Fast "],
      ["n5", "a1", "em"],
      ["n4.a2", "a2", " small"],
    ]);
    expect(children(doc, "n5").map((n) => n.id)).toEqual(["n5.a0"]);
  });

  test("page CSS", () => {
    expect(files["pages/index.page.css"]).toBe(`[data-n="n3"] {
  color: var(--brand);
  padding: 24px;
}
[data-n="n3"]:hover {
  color: red !important;
}

@media (max-width: 767px) {
  [data-n="n3"] {
    padding: 8px;
  }
}
`);
    expect(files["pages/blog/[slug].page.css"]).toBe("");
  });

  test("classes, tokens and config", () => {
    expect(files["styles/classes.css"]).toBe(`/* cms:class k7 card */
.btn {
  background: url("a;b}.png");
}
`);
    expect(files["styles/tokens.css"]).toBe(`:root {
  --brand: #0af; /* cms:token t1 color */
  --gap: 8px;
}
[data-theme="dark"] {
  --brand: #08c;
}
`);
    expect(JSON.parse(files["cms.config.json"]!)).toEqual({
      version: 1,
      breakpoints: [
        { id: "base", label: "Desktop" },
        { id: "tablet", label: "Tablet", maxWidth: 991 },
        { id: "mobile", label: "Mobile", maxWidth: 767 },
      ],
    });
  });

  test("read back as the same document", () => {
    expect(parseSite(files)).toEqual(doc);
  });

  test("serializePage gives the same files as serializeSite", () => {
    for (const page of Object.values(doc.pages)) {
      const { htmlPath, html, cssPath, css } = serializePage(doc, page.id);
      expect(files[htmlPath]).toBe(html);
      expect(files[cssPath]).toBe(css);
    }
    expect(() => serializePage(doc, "nope")).toThrow("page nope does not exist");
  });

  test("serializeSubtree writes part of a page as its files have it", () => {
    const page = Object.values(doc.pages).find((p) => p.path === "/")!;
    const html = files["pages/index.page.html"]!;
    const body = html.slice(html.indexOf("<body"), html.indexOf("\n</html>"));
    const whole = serializeSubtree(doc, page.rootNodeId);
    expect(whole.html).toBe(body);
    // Classes first, as classes.css has them, then the page's own rules.
    const base = (css: string) => css.slice(0, css.indexOf("\n\n@media"));
    expect(whole.css.startsWith(files["styles/classes.css"]!)).toBe(true);
    expect(whole.css).toContain(base(files["pages/index.page.css"]!));
    expect(whole.css).toContain('@media (max-width: 767px) {\n  [data-n="n3"] {');

    const section = serializeSubtree(doc, "n3");
    const lines = body.split("\n").slice(1, -1);
    expect(section.html).toBe(lines.map((line) => line.slice(2)).join("\n"));
    expect(section.css).toContain("/* cms:class k7 card */\n.btn {");
    expect(section.css).toContain('[data-n="n3"]:hover');

    // Only what the part uses: the heading has no class and no style of its own.
    expect(serializeSubtree(doc, "n4")).toEqual({
      html: '<h1 data-n="n4">Fast <em data-n="n5">and</em> small</h1>',
      css: "",
    });
    expect(() => serializeSubtree(doc, "nope")).toThrow("node nope does not exist");
  });

  test("read the same with Windows line endings", () => {
    const crlf = Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, text.replace(/\n/g, "\r\n")]),
    );
    expect(parseSite(crlf)).toEqual(doc);
  });
});

describe("edits made to the files become ordinary changes", () => {
  const { doc } = site().state;
  const files = serializeSite(doc);
  const edit = (path: string, from: string, to: string): SiteFiles => {
    expect(files[path]).toContain(from);
    return { ...files, [path]: files[path]!.replace(from, to) };
  };

  test("a changed CSS value is one patch", () => {
    const next = parseSite(edit("pages/index.page.css", "padding: 24px;", "padding: 32px;"));
    expect(diff(doc, next)).toEqual([
      { op: "patch", table: "styles", id: "n3|base||padding", set: { value: "32px" }, unset: [] },
    ]);
  });

  test("changed text is one patch on the text node", () => {
    const next = parseSite(edit("pages/index.page.html", "Fast <em", "Quick <em"));
    expect(diff(doc, next)).toEqual([
      { op: "patch", table: "nodes", id: "n4.a0", set: { text: "Quick " }, unset: [] },
    ]);
  });

  test("a changed attribute is one patch on one prop", () => {
    const next = parseSite(
      edit("pages/index.page.html", 'href="/start"', 'href="/go" target="_blank"'),
    );
    expect(diff(doc, next)).toEqual([
      {
        op: "patch",
        table: "nodes",
        id: "n6",
        set: { "props.href": "/go", "props.target": "_blank" },
        unset: [],
      },
    ]);
  });

  test("an element added by hand is new records, and nothing else moves", () => {
    const next = parseSite(
      edit("pages/index.page.html", "  </section>", "    <p>New <b>here</b></p>\n  </section>"),
    );
    expect(validate(next)).toEqual([]);
    const changes = diff(doc, next);
    expect(changes.map((c) => c.op)).toEqual(["put", "put", "put", "put"]);
    const added = changes.map((c) => (c.op === "put" ? c.value : {}));
    expect(added.map((n) => n.tag ?? n.text)).toEqual(["p", "New ", "b", "here"]);
    expect(apply(doc, changes)).toEqual(next);
    // The Engine writes the result back; from then on the ids are in the file.
    expect(parseSite(serializeSite(next))).toEqual(next);
  });

  test("a deleted element takes its styles with it", () => {
    const html = files["pages/index.page.html"]!;
    const start = html.indexOf("  <section");
    const end = html.indexOf("</section>") + "</section>\n".length;
    const next = parseSite({
      ...files,
      "pages/index.page.html": html.slice(0, start) + html.slice(end),
    });
    expect(validate(next)).toEqual([]);
    expect(Object.keys(next.nodes).sort()).toEqual(["n10", "n2"]);
    expect(Object.values(next.styles).map((d) => d.sourceId)).toEqual(["btn"]);
  });

  test("elements reordered by hand follow the file", () => {
    const hero = `    <c-hero3d data-n="n8" label="Hi" data-props='{"count":3}'></c-hero3d>\n`;
    const html = files["pages/index.page.html"]!;
    expect(html).toContain(hero);
    // Moved to the top with a stale order key that would sort it last.
    const moved = html
      .replace(hero, "")
      .replace(
        '    <h1 data-n="n4"',
        `${hero.replace('label="Hi"', 'data-o="a9" label="Hi"')}    <h1 data-n="n4"`,
      );
    const next = parseSite({ ...files, "pages/index.page.html": moved });
    expect(validate(next)).toEqual([]);
    expect(children(next, "n3").map((n) => n.id)).toEqual(["n8", "n4", "n6", "n7"]);
    expect(next.nodes.n8!.order).toBe("a9");
    expect(next.nodes.n4!.order > "a9").toBe(true);
  });

  test("a new class used in a page and a new token are created", () => {
    const next = parseSite({
      ...edit("pages/index.page.html", 'class="card"', 'class="card wide"'),
      "styles/tokens.css": files["styles/tokens.css"]!.replace(
        "  --gap: 8px;",
        "  --gap: 8px;\n  --radius: 4px;",
      ),
    });
    expect(validate(next)).toEqual([]);
    expect(next.styleSources.wide).toEqual({ id: "wide", kind: "class", name: "wide" });
    expect(next.nodes.n3!.classes).toEqual(["k7", "wide"]);
    expect(next.tokens.radius).toEqual({
      id: "radius",
      kind: "other",
      name: "radius",
      value: "4px",
      modes: {},
    });
    expect(diff(doc, next).map((c) => `${c.op} ${c.table}`)).toEqual([
      "put tokens",
      "put styleSources",
      "patch nodes",
    ]);
  });
});

describe("white space", () => {
  const html = (body: string): SiteFiles => ({ "pages/index.page.html": body });
  const texts = (doc: Document, parentTag: string) => {
    const parent = Object.values(doc.nodes).find((n) => n.tag === parentTag)!;
    return children(doc, parent.id).map((n) => (n.kind === "text" ? n.text : `<${n.tag}>`));
  };

  test("a line break between inline elements is a space; indentation is nothing", () => {
    const doc = parseSite(html("<div>\n  <b>a</b>\n  <i>b</i>\n</div><p>\n  <b>x</b>\n</p>"));
    expect(texts(doc, "div")).toEqual(["<b>", " ", "<i>"]);
    expect(texts(doc, "p")).toEqual(["<b>"]);
  });

  test("at the edge of an inline element a line break is still a space", () => {
    const doc = parseSite(html("<p>a<span>\n  <b>x</b>\n</span>b</p>"));
    expect(texts(doc, "span")).toEqual([" ", "<b>", " "]);
  });

  test("spaces without a line break are always kept", () => {
    const doc = parseSite(html("<p> <b>a</b> <i>b</i>  </p>"));
    expect(texts(doc, "p")).toEqual([" ", "<b>", " ", "<i>", "  "]);
  });

  test("text keeps its own leading and trailing white space", () => {
    const doc = parseSite(html("<p>\n  Hello\n  <b>world</b> !\n</p>"));
    expect(texts(doc, "p")).toEqual(["\n  Hello\n  ", "<b>", " !\n"]);
  });

  test("inside <pre> everything is content", () => {
    const doc = parseSite(html("<pre>\n\n  a\n  <b>b</b>\n\n</pre>"));
    expect(texts(doc, "pre")).toEqual(["\n  a\n  ", "<b>", "\n\n"]);
    expect(texts(parseSite(serializeSite(doc)), "pre")).toEqual(["\n  a\n  ", "<b>", "\n\n"]);
  });

  test("text the reader would drop or merge is written as <cms-text>", () => {
    const { state, run, rootNodeId } = site();
    run("node.insert", {
      parentId: rootNodeId,
      node: {
        tag: "div",
        children: [{ text: "\n  " }, { text: "" }, { text: "a" }, { text: "b" }, { text: "x\0y" }],
      },
    });
    const { html: out } = serializePage(state.doc, "n1");
    expect(out).toContain(`<div data-n="n11"><cms-text>
  </cms-text><cms-text></cms-text>a<cms-text>b</cms-text><cms-text data-text-json='"x\\u0000y"'></cms-text></div>`);
    expect(parseSite(serializeSite(state.doc))).toEqual(state.doc);
  });
});

describe("structures HTML cannot nest", () => {
  test("are written with their tag in an attribute, and read back exactly", () => {
    const { state, run, rootNodeId } = site();
    run("node.insert", {
      parentId: rootNodeId,
      node: {
        tag: "p",
        children: [
          { tag: "div", text: "a block inside a paragraph" },
          { tag: "script", text: "if (a < b) document.write('</script>')" },
          { tag: "My Tag", text: "not a tag name" },
        ],
      },
    });
    const { html } = serializePage(state.doc, "n1");
    expect(html).toContain('<cms-node data-n="n12" data-tag="div">a block inside a paragraph<');
    expect(html).toContain('<cms-node data-n="n13" data-tag="script">if (a &lt; b)');
    expect(html).toContain('<cms-node data-n="n14" data-tag="My Tag">not a tag name<');
    expect(parseSite(serializeSite(state.doc))).toEqual(state.doc);
  });
});

describe("malformed input", () => {
  const page = (body: string) => `<title>T</title>\n<body>\n${body}\n</body>`;
  const failure = (files: SiteFiles): SourceError => {
    try {
      parseSite(files);
    } catch (error) {
      if (error instanceof SourceError) return error;
      throw error;
    }
    throw new Error("parseSite did not throw");
  };

  test("bad JSON in an attribute names the file and line", () => {
    const error = failure({
      "pages/a.page.html": page("<p>ok</p>\n<div data-props='{oops}'></div>"),
    });
    expect(error.file).toBe("pages/a.page.html");
    expect(error.line).toBe(4);
    expect(error.message).toBe("pages/a.page.html:4: data-props is not valid JSON");
  });

  test("a file Git left half merged is refused, not read as content", () => {
    const merged = page(
      "<h1>Home</h1>\n<<<<<<< HEAD\n<p>Ours</p>\n=======\n<p>Theirs</p>\n>>>>>>> 3f2a1b9\n<p>end</p>",
    );
    const error = failure({ "pages/a.page.html": merged });
    expect(error.file).toBe("pages/a.page.html");
    expect(error.line).toBe(4);
    expect(error.reason).toContain("conflict markers");
    // Windows line endings, the three-way style, and the other owned files alike.
    expect(failure({ "pages/a.page.html": merged.replaceAll("\n", "\r\n") }).line).toBe(4);
    const css =
      "<<<<<<< ours\n.a { color: red; }\n||||||| base\n=======\n.a { color: blue; }\n>>>>>>> theirs\n";
    expect(failure({ "styles/classes.css": css }).file).toBe("styles/classes.css");
    expect(failure({ "pages/a.page.html": page("<p>ok</p>"), "pages/a.page.css": css }).file).toBe(
      "pages/a.page.css",
    );
    expect(
      failure({
        "cms.config.json": `{\n<<<<<<< HEAD\n"name": "A"\n=======\n"name": "B"\n>>>>>>> x\n}`,
      }).line,
    ).toBe(2);

    // Rows of these characters that are not the three markers in order are ordinary text.
    for (const body of [
      "<pre>\n=======\n</pre>",
      "<pre>\n=======\n&gt;&gt;&gt;&gt;&gt;&gt;&gt; x\n</pre>",
      "<script>\n<<<<<<< not closed\n</script>",
      "<script>\n>>>>>>> a\n=======\n<<<<<<< b\n</script>",
    ])
      expect(() => parseSite({ "pages/a.page.html": page(body) })).not.toThrow();
  });

  test("an unknown node kind", () => {
    const error = failure({ "pages/a.page.html": page('<div data-kind="widget"></div>') });
    expect([error.file, error.line]).toEqual(["pages/a.page.html", 3]);
  });

  test("elements inside a text node", () => {
    const error = failure({ "pages/a.page.html": page("<cms-text>a<b>b</b></cms-text>") });
    expect(error.reason).toBe("a text node cannot contain elements");
  });

  test("a truncated HTML file", () => {
    const error = failure({ "pages/a.page.html": "<body>\n<p>fine</p>\n<div class=" });
    expect(error.file).toBe("pages/a.page.html");
    expect(error.reason).toContain("eof-in-tag");
  });

  test("a CSS syntax error", () => {
    const error = failure({
      "pages/a.page.html": page(""),
      "pages/a.page.css": '[data-n="x"] {\n  color: red;\n}\n.oops {\n  color: "unclosed;\n}\n',
    });
    expect(error.file).toBe("pages/a.page.css");
    expect(error.line).toBe(5);
  });

  test("bad notes in CSS", () => {
    expect(failure({ "styles/classes.css": "/* cms:class onlyid */" }).line).toBe(1);
    expect(failure({ "styles/classes.css": "\n/* cms:style {nope} */" }).line).toBe(2);
    expect(failure({ "styles/tokens.css": '\n\n/* cms:token {"id":"a"} */' }).line).toBe(3);
  });

  test("a broken config file", () => {
    const error = failure({ "cms.config.json": '{\n  "version": 1,\n  "breakpoints": [\n}' });
    expect(error.file).toBe("cms.config.json");
    expect(failure({ "cms.config.json": '{"version": 2}' }).reason).toContain("version");
    expect(failure({ "cms.config.json": '{"breakpoints": [{"id": "x"}]}' }).reason).toContain(
      "invalid breakpoint",
    );
  });

  test("two files for one route", () => {
    const error = failure({ "pages/a%62.page.html": page(""), "pages/ab.page.html": page("") });
    expect(error.reason).toBe("the route /ab is already defined by pages/a%62.page.html");
  });

  test("config keys of the wrong type", () => {
    expect(failure({ "cms.config.json": '{"name": 5}' }).reason).toBe("name must be a string");
    expect(failure({ "cms.config.json": '{"settings": []}' }).reason).toBe(
      "settings must be an object",
    );
    expect(failure({ "cms.config.json": '{"customCss": {"pages": "x"}}' }).reason).toContain(
      "customCss can only hold",
    );
  });
});

describe("what belongs to the whole site", () => {
  const FONT = "@font-face { font-family: X; }\n";

  test("custom CSS and config of a site with no page round-trip", () => {
    const files: SiteFiles = {
      "cms.config.json":
        '{"version": 1, "name": "Acme", "settings": {"lang": "en"}, "plugins": ["a"]}',
      "styles/classes.css": FONT,
      "styles/tokens.css": "@media (prefers-color-scheme: dark) {\n  :root { --brand: #fff; }\n}\n",
    };
    const doc = parseSite(files);
    expect(validate(doc)).toEqual([]);
    expect(doc.pages).toEqual({});
    expect(doc.site.site).toEqual({
      id: "site",
      name: "Acme",
      settings: { lang: "en" },
      customCss: { classes: FONT, tokens: files["styles/tokens.css"] },
      config: { plugins: ["a"] },
    });
    const written = serializeSite(doc);
    expect(written["styles/classes.css"]).toBe(`/* cms:custom */\n${FONT}`);
    expect(JSON.parse(written["cms.config.json"]!)).toEqual({
      version: 1,
      name: "Acme",
      settings: { lang: "en" },
      breakpoints: [
        { id: "base", label: "Desktop" },
        { id: "tablet", label: "Tablet", maxWidth: 991 },
        { id: "mobile", label: "Mobile", maxWidth: 767 },
      ],
      plugins: ["a"],
    });
    expect(parseSite(written)).toEqual(doc);
    expect(serializeSite(parseSite(written))).toEqual(written);
  });

  test("nothing of the site is parked in a page's meta", () => {
    const { state } = site();
    const doc = registry.execute(
      "site.update",
      { name: "Shop", customCss: { classes: FONT }, config: { plugins: [] } },
      { doc: state.doc, actor: { kind: "user", id: "u1" }, permissions: "*" },
    ).doc;
    const files = serializeSite(doc);
    expect(files["styles/classes.css"]).toContain(`/* cms:custom */\n${FONT}`);
    expect(files["pages/index.page.html"]).toBe(serializeSite(state.doc)["pages/index.page.html"]);
    const back = parseSite(files);
    expect(back).toEqual(doc);
    for (const page of Object.values(back.pages)) expect(page.meta).toEqual({});
  });

  test("custom CSS a CSS file cannot hold stays in the config file", () => {
    const doc = emptyDocument();
    doc.site.site!.customCss = { classes: "", tokens: "a { color: red }\r\n" };
    const files = serializeSite(doc);
    expect(files["styles/classes.css"]).toBe("");
    expect(files["styles/tokens.css"]).toBe("");
    expect(JSON.parse(files["cms.config.json"]!).customCss).toEqual(doc.site.site!.customCss);
    expect(parseSite(files)).toEqual(doc);
  });
});

describe("comments in a page body", () => {
  const html = (body: string): SiteFiles => ({ "pages/index.page.html": `<body>${body}</body>` });
  const body = (doc: Document) => {
    const text = serializeSite(doc)["pages/index.page.html"]!;
    return text.slice(text.indexOf("<body"), text.indexOf("</body>") + 7);
  };

  test("are nodes, and are written back as comments", () => {
    const doc = parseSite(
      html(
        '\n  <!-- hero starts here -->\n  <section data-n="s"><p data-n="p">a<!--mid-->b</p></section>\n',
      ),
    );
    expect(validate(doc)).toEqual([]);
    const root = Object.values(doc.pages)[0]!.rootNodeId;
    expect(children(doc, root).map((n) => [n.kind, n.text ?? n.tag])).toEqual([
      ["comment", " hero starts here "],
      ["element", "section"],
    ]);
    expect(children(doc, "p").map((n) => [n.id, n.kind, n.text])).toEqual([
      ["p.a0", "text", "a"],
      ["p.a1", "comment", "mid"],
      ["p.a2", "text", "b"],
    ]);
    expect(body(doc)).toBe(
      `<body data-n="${root}">\n  <!-- hero starts here -->\n  <section data-n="s">\n    <p data-n="p">a<!--mid-->b</p>\n  </section>\n</body>`,
    );
    expect(parseSite(serializeSite(doc))).toEqual(doc);
  });

  test("text HTML cannot hold in a comment is escaped, and read back exactly", () => {
    const hard = [
      "a --> b",
      "--!> x",
      ">",
      "->",
      "ends with <!-",
      "x\0y",
      "cr\rlf",
      "\ud800",
      'cms:comment "looks escaped"',
      "cms:comment not json",
      "",
      "-",
      "--",
      "a--b",
      "<!-- nested",
      "</body>",
    ];
    const { state, run, rootNodeId } = site();
    for (const text of hard)
      run("node.insert", { parentId: rootNodeId, node: { kind: "comment", text } });
    expect(validate(state.doc)).toEqual([]);
    const files = serializeSite(state.doc);
    const page = files["pages/index.page.html"]!;
    expect(page).toContain('<!--cms:comment "a --\\u003e b"-->');
    expect(page).toContain('<!--cms:comment "cms:comment \\"looks escaped\\""-->');
    expect(page).toContain("<!--a--b-->");
    expect(page).toContain("<!--\u003c!-- nested-->".replace("\u003c", "<"));
    // Every one of them is a real comment: none needed the wrapper element.
    expect(page).not.toContain("cms-comment");
    const back = parseSite(files);
    expect(back).toEqual(canonicalize(state.doc));
    expect(
      children(back, rootNodeId)
        .filter((n) => n.kind === "comment")
        .map((n) => n.text),
    ).toEqual(hard);
    expect(serializeSite(back)).toEqual(files);
  });

  test("a comment with an id of its own, or where HTML has no comments, gets an element", () => {
    const { state, run, rootNodeId } = site();
    const { id } = run("node.insert", {
      parentId: rootNodeId,
      node: { kind: "comment", text: "moved" },
    });
    run("node.move", { id, parentId: rootNodeId, index: 0 });
    run("node.insert", {
      parentId: rootNodeId,
      node: { tag: "textarea", children: [{ kind: "comment", text: "inside" }] },
    });
    const files = serializeSite(state.doc);
    expect(files["pages/index.page.html"]).toContain(
      `<cms-comment data-n="${id}" data-o="Zz">moved</cms-comment>`,
    );
    expect(files["pages/index.page.html"]).toContain("<cms-comment>inside</cms-comment>");
    expect(parseSite(files)).toEqual(state.doc);
  });
});

describe("text ids", () => {
  test("stay put when siblings are removed, inserted or moved around them", () => {
    const { state, run } = site();
    const before = structuredClone(state.doc.nodes["n4.a2"]);
    run("node.remove", { id: "n4.a0" });
    expect(serializeSite(state.doc)["pages/index.page.html"]).toContain(
      '<h1 data-n="n4"><em data-n="n5" data-o="a1">and</em> small</h1>',
    );
    run("node.insert", { parentId: "n4", index: 0, node: { tag: "b", text: "Very" } });
    run("node.move", { id: "n5", parentId: "n4", index: 0 });
    expect(state.doc.nodes["n4.a2"]).toEqual(before);
    const files = serializeSite(state.doc);
    // Its order key is no longer the one after its previous sibling's, so it is stated;
    // the id still follows from parent and order key and is left out.
    expect(files["pages/index.page.html"]).toContain(
      '<em data-n="n5" data-o="Zz">and</em><b data-n="n11">Very</b><cms-text data-o="a2"> small</cms-text>',
    );
    expect(parseSite(files)).toEqual(state.doc);
  });

  test("text put between two others carries its order key in an element", () => {
    const { state, run } = site();
    const { id } = run("node.insert", { parentId: "n4", index: 1, node: { text: "really " } });
    expect(id).toBe("n4.a0V");
    const files = serializeSite(state.doc);
    expect(files["pages/index.page.html"]).toContain(
      '<h1 data-n="n4">Fast <cms-text data-o="a0V">really </cms-text><em data-n="n5">and</em> small</h1>',
    );
    expect(parseSite(files)).toEqual(state.doc);
  });

  test("a text node moved to another parent keeps its id, which the file then states", () => {
    const { state, run } = site();
    run("node.move", { id: "n4.a0", parentId: "n5", index: 1 });
    const files = serializeSite(state.doc);
    expect(files["pages/index.page.html"]).toContain(
      '<h1 data-n="n4"><em data-n="n5" data-o="a1">and<cms-text data-n="n4.a0">Fast </cms-text></em> small</h1>',
    );
    expect(parseSite(files)).toEqual(state.doc);
  });

  test("hand-written text gets the same ids the command layer would give", () => {
    const doc = parseSite({
      "pages/index.page.html":
        '<body data-n="b"><p data-n="p">Hello <b data-n="x">big</b> world</p></body>',
    });
    expect(children(doc, "p").map((n) => n.id)).toEqual(["p.a0", "x", "p.a2"]);
    expect(children(doc, "x").map((n) => n.id)).toEqual(["x.a0"]);
    expect(serializeSite(doc)["pages/index.page.html"]).toContain(
      '<p data-n="p">Hello <b data-n="x">big</b> world</p>',
    );
  });

  test("an id too long to extend falls back to a random one", () => {
    const { state, run, rootNodeId } = site();
    const long = "x".repeat(39);
    state.doc = apply(state.doc, [
      {
        op: "put",
        table: "nodes",
        id: long,
        value: { ...state.doc.nodes.n4!, id: long, parentId: rootNodeId, order: "b0" },
      },
    ]);
    const { id } = run("node.insert", { parentId: long, node: { text: "hi" } });
    expect(id).toMatch(/^n\d+$/);
    expect(parseSite(serializeSite(state.doc))).toEqual(state.doc);
  });
});

describe("ids that would be ambiguous", () => {
  const page = (body: string) => `<body data-n="root">${body}</body>`;

  test("a node keeps its stated id; a class named the same gets another", () => {
    const doc = parseSite({
      "pages/index.page.html": page('<section data-n="hero" class="hero">x</section>'),
      "pages/index.page.css": '[data-n="hero"] {\n  color: red;\n}\n',
      "styles/classes.css": ".hero {\n  padding: 8px;\n}\n",
    });
    expect(validate(doc)).toEqual([]);
    const cls = Object.values(doc.styleSources)[0]!;
    expect(cls.name).toBe("hero");
    expect(cls.id).not.toBe("hero");
    expect(doc.nodes.hero!.classes).toEqual([cls.id]);
    expect(
      Object.values(doc.styles)
        .map((d) => [d.sourceId, d.property])
        .sort(),
    ).toEqual(
      [
        [cls.id, "padding"],
        ["hero", "color"],
      ].sort(),
    );
    const files = serializeSite(doc);
    expect(files["styles/classes.css"]).toContain(`/* cms:class ${cls.id} hero */`);
    expect(parseSite(files)).toEqual(doc);
  });

  test("a class with a stated id keeps it; the node gets another and keeps its styles", () => {
    const doc = parseSite({
      "pages/index.page.html": page('<section data-n="c1">x</section>'),
      "pages/index.page.css": '[data-n="c1"] {\n  color: red;\n}\n',
      "styles/classes.css": "/* cms:class c1 card */\n.card {\n  padding: 8px;\n}\n",
    });
    expect(validate(doc)).toEqual([]);
    expect(doc.styleSources.c1!.name).toBe("card");
    const section = Object.values(doc.nodes).find((n) => n.tag === "section")!;
    expect(section.id).not.toBe("c1");
    expect(doc.styles[`${section.id}|base||color`]?.value).toBe("red");
    expect(doc.styles["c1|base||padding"]?.value).toBe("8px");
    expect(parseSite(serializeSite(doc))).toEqual(doc);
  });

  test("names every object has are not ids", () => {
    const doc = parseSite({
      "pages/index.page.html": page(
        '<p data-n="constructor">a</p><p data-n="__proto__">b</p><p data-n="toString" class="valueOf">c</p>',
      ),
    });
    expect(validate(doc)).toEqual([]);
    for (const id of [...Object.keys(doc.nodes), ...Object.keys(doc.styleSources)])
      expect(id in {}, id).toBe(false);
    expect(Object.values(doc.styleSources).map((c) => c.name)).toEqual(["valueOf"]);
    expect(parseSite(serializeSite(doc))).toEqual(doc);
  });
});

describe("routes and file names", () => {
  test("the documented mapping", () => {
    expect(routeToStem("/")).toBe("index");
    expect(routeToStem("/about")).toBe("about");
    expect(routeToStem("/blog/[slug]")).toBe("blog/[slug]");
    expect(routeToStem("/docs/[...rest]")).toBe("docs/[...rest]");
    expect(routeToStem("/index")).toBe("%69ndex");
    expect(routeToStem("/a b")).toBe("a%20b");
    expect(routeToStem("/con")).toBe("%63on");
    expect(routeToStem("/x/")).toBe("x/%");
    expect(routeToStem("/..")).toBe("%2E%2E");
    expect(stemToRoute("blog/index")).toBe("/blog/index");
  });

  test("every route has one file name, and it leads back", async () => {
    await fc.assert(
      fc.property(nasty, fc.string(), (a, b) => {
        for (const route of [`/${a}`, `/${b}`, `/${a}/${b}`]) {
          const stem = routeToStem(route);
          expect(stemToRoute(stem)).toBe(route);
          // Safe as a path on every platform.
          expect(stem).toMatch(/^[A-Za-z0-9_\-[\]~+@(),=.%/]+$/);
          for (const segment of stem.split("/")) {
            expect(segment).not.toMatch(/^\.|\.$/);
            expect(segment).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
            expect(segment).not.toBe("");
          }
        }
      }),
      { numRuns: 1000 },
    );
  });
});

describe("canonicalize", () => {
  test("changes only what JSON text cannot hold", () => {
    const { doc } = site().state;
    expect(canonicalize(doc)).toEqual(doc);
    const odd = structuredClone(doc);
    odd.nodes.n3!.props = { zero: -0, list: [-0] };
    (odd.nodes.n3 as Record<string, unknown>).selected = true;
    const clean = canonicalize(odd);
    expect(Object.is(clean.nodes.n3!.props.zero, 0)).toBe(true);
    expect("selected" in clean.nodes.n3!).toBe(false);
    expect(parseSite(serializeSite(odd))).toEqual(clean);
  });
});
