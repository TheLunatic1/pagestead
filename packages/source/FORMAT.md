# Site file format (version 1)

`@pagestead/source` turns a `Document` into the files of a site repo and back.

```ts
serializeSite(doc): SiteFiles             // site-relative POSIX path -> text
serializePage(doc, pageId): { htmlPath, html, cssPath, css }
parseSite(files): Document                // throws SourceError { file, line, reason }
canonicalize(doc): Document
```

Guarantees, checked by property tests over random valid documents:

- `parseSite(serializeSite(doc))` deep-equals `canonicalize(doc)`.
- `serializeSite(parseSite(files))` is byte-identical to `files` when `files` came from
  `serializeSite`; for hand-written files it is stable from the first write on.
- `canonicalize` changes only what JSON text cannot hold: `-0` becomes `0`, undefined members
  and fields the schema does not define are dropped. Ids, order keys, text and every string
  survive exactly.

`serializeSite` expects a valid document (`validate(doc)` has no issues).

## Files

| File | Holds |
| --- | --- |
| `pages/<stem>.page.html` | one page: id, title, meta, node tree |
| `pages/<stem>.page.css` | local styles of that page's nodes |
| `components/<id>.html` | one component designed in the Studio: its master, props, variants, slots |
| `components/<id>.css` | the styles of the master's nodes, and of each variant |
| `styles/classes.css` | base element styles and classes, with their styles |
| `styles/tokens.css` | tokens |
| `languages/<code>.json` | the translations into one language |
| `cms.config.json` | format version, site name and settings, breakpoints |

The path constants and helpers (`PAGE_DIR`, `CONFIG_FILE`, `isSiteFile`, `pageRoute`,
`pageFiles`, ...) are exported, so nothing else needs to spell these names.

A site repo holds more than these files. `code/` and `public/` are the person's, and
`library/` is the site's own library: the blocks someone saved to use again, one JSON file per
item, `library/<id>.json`. An item is `{version: 1, name, category, createdAt, node}`, where
`node` is the tree `node.insert` takes (kind, tag, text, props, bindings, classes, styles,
styleRules, children), written with a fixed field order and sorted keys so that the same item
always gives the same bytes. The id is the file name: 1 to 64 letters, digits, `-` or `_`,
starting with a letter or digit. A file is at most 256 KB and a site holds at most 500 items. These files are not part of the document
and this package neither reads nor writes them: the Engine does (`apps/engine/src/library.ts`,
served at `/_api/library`), from disk on every request. Which built-in items a site hides is a
site setting instead, `settings.libraryHidden` in `cms.config.json`.

`public/uploads/` holds the images added from the Studio (dropped on the canvas, or picked for
an image element), flat, one file each. The Engine writes them (`apps/engine/src/media.ts`,
`/_api/media`): the name is lowercase `a-z 0-9 . _ -` with the extension of what the bytes
are (`.png`, `.jpg`, `.gif`, `.webp`, `.avif`, `.svg`), a second file of the same name gets
`-2`, and an SVG is stored sanitized. A page refers to one by its URL, `/uploads/<name>`, as
to any other file in `public/`; nothing in the document lists them, and this package neither
reads nor writes them.

All files are UTF-8 with LF line endings. On reading, CRLF and CR are turned into LF and a
leading byte-order mark is dropped. A repo should set `* text=auto eol=lf` in `.gitattributes`.

### Route to file name

`/` is `index`, `/about` is `about`, `/blog/[slug]` is `blog/[slug]`. The file name is the only
home of the route, so the mapping is exact in both directions (`routeToStem`, `stemToRoute`):

- Kept as they are: `A-Z a-z 0-9 _ - [ ] ~ + @ ( ) , =`, and `.` inside a segment.
- Everything else is percent-encoded as UTF-8 (`/a b` is `a%20b`); a lone surrogate is `%uXXXX`.
- An empty segment is `%` (`/x/` is `x/%`). A leading or trailing dot is encoded.
- Windows device names get their first letter encoded (`/con` is `%63on`).
- `/index` is `%69ndex`, so it cannot collide with the home page.

Routes that differ only in letter case give file names that differ only in case, which a
case-insensitive file system cannot hold side by side.

## Page HTML

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Home</title>
<meta name="cms:page" content="p1">
<meta name="description" content="...">
<link rel="stylesheet" href="../styles/tokens.css" data-cms>
<link rel="stylesheet" href="../styles/classes.css" data-cms>
<link rel="stylesheet" href="index.page.css" data-cms>
</head>
<body data-n="n2">
  <section data-n="n3" class="card">
    <!-- Headline -->
    <h1 data-n="n4">Fast <em data-n="n5">and</em> small</h1>
  </section>
</body>
</html>
```

The file is a complete HTML document: it opens in a browser with its styles applied.

### Head

| Markup | Model |
| --- | --- |
| `<title>` | `page.title` |
| `<meta name="cms:page">` | `page.id` |
| `<meta name="cms:collection">` | `page.collectionId` |
| `<meta name="K" content="V">` | `page.meta[K] = V` (string values; `K` not starting with `cms:`) |
| `<meta name="cms:meta" content='{...}'>` | every other meta entry, as one JSON object |
| `<meta name="cms:title" content='"..."'>` | the title as JSON, when it has characters HTML cannot carry |
| attributes of `<html>` | `page.meta["cms:html"]`, an object of strings |
| any other head markup | `page.meta["cms:head"]`, the source text, pieces joined by a line feed |
| elements with `data-cms`, `<meta charset>` | written for preview; ignored on reading |

A `<meta>` with other attributes (`property`, `media`, `http-equiv`), a second `<title>`, a
second `<meta>` of the same name, links, scripts, styles and comments all go to `cms:head`
untouched. `cms:head` and `cms:html` are written in their natural place only if they read back
unchanged; otherwise they stay in the `cms:meta` object like any other value.

Some meta keys have a meaning when the page is published; all are optional strings:

| Key | Meaning |
| --- | --- |
| `description` | `<meta name="description">` |
| `lang` | the `lang` of `<html>` |
| `canonical` | `<link rel="canonical">` |
| `robots` | `<meta name="robots">`; a value with `noindex` also keeps the page out of `sitemap.xml` |
| `og:image` | the picture shown when the page is shared; adds `twitter:card` |
| `cms:head` | written at the end of `<head>` as it is, on the published page only |
| `cms:css` | the page's custom CSS (see below) |
| `cms:order` | the page's place among the pages, a fractional order key; pages without one come after, by path |

The page route is not in the file; it is the file name.

### Nodes

Every element is one node and carries `data-n="<id>"`. The `<body>` is the page's root node.

| Attribute | Meaning |
| --- | --- |
| `data-n` | node id |
| `data-kind` | node kind, when it is not the one the element name implies |
| `data-tag` | the node's tag, when the element name is not the tag |
| `data-notag` | on `<body>` only: the root node has no tag |
| `data-o` | order key, when it is not the default (below) |
| `data-text` | the `text` field of a node that is not a text node |
| `class` | names of the node's classes, in cascade order |
| `data-classes` | class ids as a JSON array, when names cannot express them |
| `data-props` | props that are not plain attributes, as a JSON object |
| `data-bind-<prop>` | a binding expression |
| `data-bindings` | bindings that are not plain attributes, as a JSON object |
| anything else | a prop |

`data-tag`, `data-o` and `data-text` have a `-json` twin (`data-o-json='"..."'`) used when the
string contains NUL or a lone surrogate, which HTML cannot carry.

**Kinds.** The element name implies the kind: `c-*` is `code-component`, the wrapper elements
below imply theirs, everything else is `element`. A node without a tag, or whose tag cannot be a
real element in that place, is written as its kind's wrapper with the tag in `data-tag`:

| Kind | Wrapper |
| --- | --- |
| `element` | `cms-node` |
| `text` | `cms-text` |
| `comment` | `cms-comment` |
| `richtext` | `cms-richtext` |
| `component` | `cms-component` |
| `code-component` | `cms-code` |
| `slot` | `cms-slot` |
| `collection-list` | `cms-list` |
| `html-block` | `cms-html` |

`x-<id>` implies `component` (an instance) when the site has a component of that id, and is an
ordinary element otherwise; an element that happens to have the tag of a component says
`data-kind="element"`.

So `<c-hero3d>` is a code component with tag `c-hero3d`, `<cms-slot>` is a slot without a tag,
and `<div data-kind="html-block">` is an html-block with tag `div`.

**Props.** A prop is a plain attribute when its name is a lowercase attribute name (or one of
the mixed-case SVG names such as `viewBox`) that is not reserved, and its value is a string or
`true`. `true` is a bare attribute (`disabled`); a string is always written with a value
(`alt=""`). The two are told apart in the source text, so a tool that rewrites `disabled` as
`disabled=""` changes the value. Numbers, `false`, `null`, arrays, objects, other names and
unrepresentable strings go into `data-props`, with keys sorted.

**Classes.** `class="btn card"` lists class names. If a name is shared by several classes, the
one with the smallest id owns it; a node that uses another one of them lists ids in
`data-classes` instead. A `class` attribute with a name that cannot be a class of the model
(`md:flex`, `w-1/2`) is kept whole as the prop `class`.

**Order.** Children are written in sibling order. A child's default order key is the key after
its previous sibling's (`generateKeyBetween(previous, null)`; `a0` for a first child), so a list
built in sequence needs no `data-o` at all, and a node inserted between two others carries one
`data-o` while its neighbours carry none. On reading, the file's sequence is the truth: a stated
key that would sort a node before its previous sibling (an element moved by hand) is replaced
by the default.

### Ids

An id is one or more runs of `A-Z a-z 0-9 _ -` joined by single dots, at most 40 characters:
`n3`, `hero-title`, `n3.a0`. The names of members every JavaScript object has (`__proto__`,
`constructor`, `toString`, ...) and `prototype` are not ids. A node and a class never share an
id, because a style names its source by id alone; `validate` refuses a document where they do.

### Text

Text nodes have ids, and text cannot carry attributes. So a text node's id is one the file can
work out again without being told: its parent's id, a dot, and the order key it was created
with. The first text in `<h1 data-n="n4">` is `n4.a0`; text after one element is `n4.a2`. The
command layer assigns exactly this id when it creates the node (`leafNodeId` in `@pagestead/schema`),
and the id then never changes: not when the words change, not when siblings are added, removed
or reordered, not when the text itself is moved. If that id cannot be used (it is taken, or
would be longer than an id may be) the node gets a random one like any element.

Text is written bare when the reader will work out the same id and order key from where it
stands: it has the id above, and its order key is the default one (see Order). Otherwise it is
written as an element:

```html
<h1 data-n="n4">Fast <cms-text data-o="a0V">really </cms-text><em data-n="n5">and</em> small</h1>
```

- `<cms-text data-o="...">` when only the order key is not the default (text inserted between
  two nodes, or text whose earlier sibling was removed). The id is still parent plus order key.
- `<cms-text data-n="...">` when the id is not that one (text moved to another parent, or one
  of the random ids above).
- `<cms-text>` also when bare text could not be read back exactly: it is empty, follows
  another bare text node (they would merge), is the last child of `<body>`, has props,
  bindings, classes or a tag, or would be taken for layout (next section). Text with NUL or a
  lone surrogate goes in `data-text-json`.

Escaping: `&`, `<`, a non-breaking space (`&nbsp;`) and a carriage return (`&#13;`) in text;
`&`, `"`, `&nbsp;` and `&#13;` in attribute values. Nothing else is touched.

### Comments

A comment in the body is a node of kind `comment` whose `text` is what stands between `<!--`
and `-->`, kept exactly, white space included. It is a real HTML comment in the file, on a line
of its own, and is never rendered: not on the canvas, not on the published page.

Its id follows the same rule as text (parent, dot, order key), and it is written as
`<cms-comment>` in the same cases: with `data-o` or `data-n` when the order key or the id is
not the one its place gives, and always when it has props, bindings, classes or a tag, or sits
inside an element whose content the parser reads as text (`script`, `style`, `textarea`,
`title`).

HTML cannot hold every string inside a comment. Text that is safe is written as it is. Text
that contains `-->` or `--!>`, starts with `>` or `->`, ends with `<!-`, holds a carriage
return, NUL or a lone surrogate, or itself starts with `cms:comment `, is written as

```html
<!--cms:comment "a --\u003e b"-->
```

that is, the word `cms:comment`, one space, and the text as a JSON string in which every `<`
and `>` is written `\u003c` and `\u003e`. JSON escapes everything HTML would alter, and with no
angle bracket left the comment cannot end early. A comment that starts with `cms:comment ` but
is not followed by one JSON string is read as ordinary text, and written back in the escaped
form, so the two are never confused.

Comments in the head are part of `cms:head`. Comments inside `<cms-text>` and `<cms-comment>`
are not kept.

### White space

The writer adds line breaks and indentation, so the reader must know layout from content. The
rule is the same for generated and hand-written files and looks only at the markup:

1. Inside `pre`, `textarea`, `listing`, `script`, `style` (and the other raw-text elements),
   at any depth, every character is content.
2. Text with anything other than white space is content, kept exactly, with its own leading
   and trailing white space.
3. White space without a line feed is content, kept exactly.
4. White space with a line feed is a single space if it has inline content on both sides: an
   inline sibling element or, at an end, the edge of an inline parent. Otherwise it is layout
   and is dropped.
5. White space after the last child of `<body>` is dropped (parsers move what follows
   `</body>` into it).

"Inline" is decided by element name alone: a fixed list of block-level HTML and structural SVG
names, plus `cms-*` (except `cms-text`) and `c-*`, are not inline; every other element is. A
comment counts as not inline: a line break next to one is layout.

The writer puts one element per line, indented two spaces per level, wherever rule 4 reads the
break as layout. Two neighbouring inline elements with nothing between them share a line, and
text is never moved or re-wrapped. Rule 4 means a line break between two links renders, and
reads, as a space: written back, it is a space.

### What nesting HTML cannot express

HTML parsers move, drop or re-nest some structures: a `<div>` inside a `<p>`, a `<tr>` directly
in a `<table>`, elements inside `<script>`, uppercase tag names. The writer does not restate
those rules. It writes the page, reads its own output back, and compares node by node; anything
that did not survive is rewritten in a guarded form (the wrapper element with `data-tag`, props
as JSON, text as `<cms-text>`) and the check runs again. A page of well-formed HTML passes on
the first read. The result is always a file that reads back as exactly the document.

### Reading files written by hand

No ids are required. An element without a valid `data-n` gets an id derived from a hash of
its parent's id, its element name and its position among same-named siblings; text and comments
get the id their place gives them (parent, dot, order key), which is the id the command layer
would have given; a page without `cms:page` gets one from its route (`index`, `about`,
`blog-slug`). The same files always give the same ids, and once the result is written back the
element ids are in the files.

If an id appears twice (a copied element, a copied page), the first occurrence in path and
document order keeps it and the copy gets a derived id. Stated ids across the whole site are
set aside before any id is derived. An element whose stated id is the id of a class gets a
derived id as well, and the `[data-n]` rules of its page follow it to the new id.

`class="name"` with no such class creates the class. An id in `data-classes` that no class has
is dropped.

### Files Git left half merged

A file that holds Git's conflict markers is not read: `parseSite` throws a `SourceError` naming
the file and the line of the first marker, in any of the files above. The markers are a line
starting with `<<<<<<<`, later a line that is exactly `=======`, later a line starting with
`>>>>>>>`; all three, in that order. Read as content they would become text of the page, both
versions with them, and be written back escaped.

## CSS

```css
[data-n="n3"] {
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
/* cms:style {"source":"n3","breakpoint":"base","state":"","property":"x","value":"}"} */

/* cms:custom */
.hero > p { color: red }
```

- A rule's selector is `[data-n="<id>"]` (page files), or `.<name>` for a class and a bare
  element name (`h1`) for a base element style (`classes.css`), followed by the state: a chain of pseudo-classes and pseudo-elements such as `:hover` or `::before`.
- Rules outside `@media` belong to the `base` breakpoint. Each other breakpoint has one
  `@media` block, with the query built from its widths: `(max-width: 991px)`,
  `(min-width: 1200px)`, or both joined by `and`. Blocks follow the breakpoint order of the
  config file.
- Page rules are in document order of their nodes; in `classes.css` the base element rules
  come first, by element name, then the class rules by class name; states and
  properties sorted. Values are written and read verbatim, including `!important`, comments,
  `url(...)` and custom properties.
- A declaration is written as CSS only if it reads back unchanged, which the writer checks by
  parsing it. Anything else (a value with an unbalanced brace, a property with a space, a line
  break, a state that is not a pseudo chain, a breakpoint without widths or with the same
  widths as an earlier one) is written as a `/* cms:style {...} */` line holding the five
  fields as JSON.

### CSS the model has no place for

Everything after the line `/* cms:custom */` is kept byte for byte and never parsed. When a
file is read, whatever above that line cannot be mapped is moved below it, in source order
and with its source text: other selectors, selector lists, `@font-face`, `@keyframes`,
`@import`, unmatched `@media` queries, comments, rules containing comments or nested rules, and
rules that repeat a property (a fallback for older browsers). An unmappable rule inside a
breakpoint's `@media` block is kept in a block with the same query.

The text is stored where it belongs: a page file's in that page's meta as `cms:css`, and that
of `styles/classes.css` and `styles/tokens.css` in the site record (`site.customCss.classes`,
`site.customCss.tokens`). It needs no page: a site with custom CSS and no pages reads and
writes like any other. Custom CSS that a file cannot hold byte for byte (an empty string, a
carriage return, NUL, a lone surrogate) is kept in `cms.config.json` under `customCss` instead.

All of it ships: the published page and the canvas put the tokens' custom CSS after the
tokens, the classes' after the classes, and a page's after that page's local rules. In a
page's custom CSS a `[data-n="id"]` selector means that node in both places; publishing
rewrites it to the node's published hook.

Two things are dropped on reading: a `[data-n]` rule for a node that is not on the page (the
node was deleted; its styles go with it, as in `node.remove`), and a declaration that a later
rule for the same selector, breakpoint and property overrides.

### Classes

A class is declared by a rule (`.btn { ... }`, possibly empty), by a note
`/* cms:class <id> <name> */`, or by being used in a page. Without a note the id is the name.
The writer omits the note when the id equals the name, no other class has the name, and the
class has at least one rule. Classes that share a name with an earlier one are written as a
note plus `cms:style` lines.

### Base element styles

```css
h1 {
  font-size: var(--text-4xl);
}
a:hover {
  color: var(--color-accent);
}
```

A rule in `classes.css` whose selector is a bare element name, with an optional state, is the
base style of that element: a style source of kind `tag` whose `name` is the element. It
applies to every such element without being listed on any node, and no node's `class` can name
it. Without a note its id is `tag-<name>`; `/* cms:tag <id> <name> */` states another, and is
written under the same conditions as a class's note (the id is not the implied one, another
tag source has the name, or it has no rule). A class may share an element's name: `.h1` and
`h1` are two sources. Any other selector (`h1 > em`, `ul li`, `h1, h2`) is custom CSS, as before.

Added to format version 1 without a version change: every file written before it reads as it
did, with one difference. A bare element rule above the custom marker used to be moved below
it and kept as text; it is now read into the model. It styles the same elements with the same
weight either way.

### Tokens

```css
:root {
  --brand: #0af; /* cms:token t1 color */
  --gap: 8px;
}
[data-theme="dark"] {
  --brand: #08c;
}
```

A token is a custom property on `:root`; a mode override is the same property under
`[data-theme="<mode>"]`. The trailing note gives id and kind; without it the id is the name and
the kind is `other`. The kinds are `color`, `font` (a font family), `font-size`, `spacing`,
`radius`, `shadow`, `size` (any other length) and `other`. A token that does not fit (a value that is not valid CSS, a mode name that
is not an identifier, a name already used by another token) is written whole as
`/* cms:token {...} */`. A `:root` or mode rule containing anything but token declarations is
custom CSS.

## Components

A component designed in the Studio is two files named after its id: a lowercase letter, then up
to 29 of `a-z 0-9 -`. The HTML file is a page file whose body holds exactly one element, the
master; the CSS file is a page's CSS file.

```html
<!-- components/button.html -->
<title>Button</title>
<meta name="cms:page" content="button">
<meta name="cms:meta" content='{"cms:component":{"props":[{"label":"Label","name":"label","type":"text"},{"label":"Link","name":"link","type":"link"}],"slots":[],"variants":[{"group":"Style","id":"ghost","name":"Ghost","props":{}}]}}'>
...
<body data-n="f1">
  <a data-n="b1" href="#" data-bind-href="props.link"><cms-text data-bind-text="props.label">Get started</cms-text></a>
</body>
```

```css
/* components/button.css */
[data-n="b1"] { background-color: var(--color-accent); }
[data-n="b1.ghost"] { background-color: transparent; }
```

An instance, on a page or inside another component, is a tag `x-<id>`. Attributes are its prop
values, `variant` lists its variants (at most one of each group), and what it puts in a slot is
in a `<cms-slot name="...">`:

```html
<x-button data-n="p7" label="Buy" link="/buy" variant="ghost"></x-button>
<x-card data-n="p8" title="Plans">
  <cms-slot data-n="p9" name="content"><p data-n="p10">Content of this card alone.</p></cms-slot>
</x-card>
```

- **Declaration.** `<title>` is the component's name. `cms:component` holds `props`, `variants`
  and `slots`. A prop is `{name, type, label?, default?, options?}` with a type of `text`,
  `richtext`, `image`, `link`, `boolean`, `select` or `color`; `variant`, `class`, `style`, `id`
  and `slot` are not prop names. A variant is `{id, name, group, props}`, where `props` are the
  values its instances have unless they set their own. A slot is `{name, nodeId}`.
- **Where a prop lands** is a binding in the master: `data-bind-text="props.x"` on a text node,
  `data-bind-<attribute>`, `cms:html` (formatted text) or `cms:if` (whether the element is
  there) in `data-bindings`. What the master has in that place is what an instance shows until
  it sets the prop. A `color` prop has no binding: it is the CSS variable `--<name>` on the
  instance's element, which the master's styles read as `var(--<name>, <default>)`.
- **Styles.** `[data-n="<node>.<variant>"]` restyles a master node in a variant. An instance's
  own styles are ordinary rules of its page under its own id and win over the component's.
- **Formatted text** is reduced to inline tags (`b strong i em u s code mark small sub sup span
  a br`; `a` keeps a safe `href`) when it is drawn. Anything else shows as text.
- **Published**, an instance is the master's elements themselves: no `x-` tag, no wrapper, no
  script. The master's rules are printed once however many instances a page has.
- A component file that is not valid (its name, its declaration, a second outer element, a
  component inside itself) is refused like any other broken site file. Files of `components/`
  in subfolders or with other extensions are not the format's and are left alone.

Sites from before components have no such folder; they read, and are written back, unchanged. A
stored document without the `components` table reads as one with an empty table
(`upgradeDocument`, `@pagestead/schema`), so the format version is still 1.

## Collections and entries

`collections/<id>.json` is a collection without its id. `content/<collection>/<slug>.md` is an
entry; its slug is the file name:

```md
---
title: Hello
date: 2026-01-02
cover:
  src: /uploads/hello.jpg
  alt: A harbour
author: ada
status: draft
id: k3v9x2ab
---

The field named `body`, as Markdown.
```

- `status` is written for drafts only: without it an entry is published.
- The text under the front matter is the field `body` when that is rich or long text. Other rich
  text fields are in the front matter.
- A reference is the slug of the entry it points to. When there is no such entry the id is
  kept as `id:<id>`, so nothing is lost.
- A file without an `id` is given one. A folder in `content/` with no collection file is left
  alone. Files already in the folder of a new collection are taken in, never overwritten.
- A list is an element with `data-kind="collection-list"`; a page made for a collection has
  `<meta name="cms:collection" content="<id>">` in its head.
- The props of a list are `collection`, `sort` (a field, `-` in front for descending), `limit`,
  `offset`, `except` (leave out the entry the list is drawn in) and `where`, an array of
  `{field, op, value}` in `data-props`. With `entry` in place of `value` a filter takes the
  value from the entry the list is drawn in: a field of it, or `id`.

## cms.config.json

```json
{
  "version": 1,
  "name": "Northwind Coffee",
  "settings": { "locale": "en" },
  "breakpoints": [
    { "id": "base", "label": "Desktop" },
    { "id": "tablet", "label": "Tablet", "maxWidth": 991 },
    { "id": "mobile", "label": "Mobile", "maxWidth": 767 }
  ]
}
```

| Key | Model |
| --- | --- |
| `version` | the format version; another value is an error |
| `name` | `site.name`; left out when empty |
| `settings` | `site.settings`, an object; left out when empty |
| `breakpoints` | the breakpoint table |
| `customCss` | `{ "classes"?, "tokens"? }`: only the custom CSS its own file cannot hold |
| any other key | `site.config[key]`, kept as it is |

The design system keeps what CSS has no place for in `settings`, each key optional:

| Setting | Holds |
| --- | --- |
| `fonts` | self-hosted font families: `[{family, fallback, source, catalogId?, license?, faces: [{file, weight, style, format, axes?}]}]`; `file` is a file name in `public/fonts/` |
| `darkMode` | `"manual"`: the `dark` values apply only where the page sets `data-theme="dark"`; absent, they also follow the visitor's system |
| `classOrder` | class ids in cascade order, for classes no node orders |
| `tokenOrder`, `tokenGroups` | the order and grouping of tokens in the Theme panel |
| `themePreset` | the id of the theme preset last applied |
| `favicon` | the address of the site icon, published as `<link rel="icon">` on every page |

A translation is a setting too, but not in this file: the settings `t:<code>:<hash>` hold
`[text, translation]` and are written to `languages/<code>.json` as one object, `{text: translation}`,
sorted by text. The hash is made from the text again on reading, so a file can be written by hand.

Breakpoints are listed base first, then `maxWidth` from wide to narrow, then `minWidth` from
narrow to wide. A missing file or key means the three defaults, an empty name and no settings.
Keys are written in the order of the table, the others sorted after them. The five keys of the
table are never members of `site.config`.

## Known limits

- A page whose own text has the three conflict-marker lines in order at the start of lines
  (inside a `<script>`, say; in ordinary text `<` is written `&lt;`) is refused as half merged.

- Records with fields the schema does not define lose them (`canonicalize` says so).
- `[data-n]` rules for nodes that no longer exist are dropped.
- An id that text or a comment had can be given again after that node is removed, to new text
  created at the same place.
- Text or a comment whose order key is not the default one is written as an element even
  though nothing else about it is unusual.
