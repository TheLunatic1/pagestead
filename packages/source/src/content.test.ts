import { validate } from "@pagestead/doc";
import {
  type Document,
  emptyDocument,
  FieldType,
  type JsonValue,
  upgradeDocument,
} from "@pagestead/schema";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { canonicalize, isSiteFile, parseSite, type SiteFiles, serializeSite } from "./index.ts";

const RUNS = Number(process.env.CMS_FC_RUNS ?? 1000);

const POSTS = `${JSON.stringify({
  name: "Posts",
  fields: [
    { name: "title", type: "text", required: true },
    { name: "date", type: "date" },
    { name: "author", type: "reference", collection: "people" },
    { name: "body", type: "richtext" },
  ],
})}\n`;
const PEOPLE = JSON.stringify({ name: "People", fields: [{ name: "name", type: "text" }] });
const site = (files: SiteFiles): SiteFiles => ({ "cms.config.json": "{}", ...files });
const only = (doc: Document, slug: string) =>
  Object.values(doc.entries).find((entry) => entry.slug === slug)!;

describe("content files", () => {
  test("an entry written by hand needs no id, no status and no slug", () => {
    const files = site({
      "collections/posts.json": POSTS,
      "collections/people.json": PEOPLE,
      "content/people/jane.md": "---\nname: Jane\n---\n",
      "content/posts/hello.md":
        "---\ntitle: Hello\ndate: 2026-01-31\nauthor: jane\n---\n\n# Hi\n\nSome *words*.\n",
    });
    const doc = parseSite(files);
    expect(validate(doc)).toEqual([]);
    const hello = only(doc, "hello");
    expect(hello).toMatchObject({
      collectionId: "posts",
      status: "published",
      values: {
        title: "Hello",
        date: "2026-01-31",
        author: only(doc, "jane").id,
        body: "# Hi\n\nSome *words*.",
      },
    });
    // Written back, it is the same file with its id.
    expect(serializeSite(doc)["content/posts/hello.md"]).toBe(
      `---\ntitle: Hello\ndate: 2026-01-31\nauthor: jane\nid: ${hello.id}\n---\n\n# Hi\n\nSome *words*.\n`,
    );
    expect(parseSite(files)).toEqual(doc);
  });

  test("a file with no front matter is all text; a draft says so", () => {
    const doc = parseSite(
      site({
        "collections/posts.json": POSTS,
        "content/posts/bare.md": "Just text\n",
        "content/posts/later.md": "---\nstatus: draft\ntitle: Later\n---\n",
      }),
    );
    expect(only(doc, "bare").values).toEqual({ body: "Just text" });
    expect(only(doc, "later").status).toBe("draft");
    expect(serializeSite(doc)["content/posts/later.md"]).toContain("status: draft\n");
  });

  test("a copied file gets an id of its own", () => {
    const text = "---\ntitle: One\nid: abc\n---\n";
    const doc = parseSite(
      site({
        "collections/posts.json": POSTS,
        "content/posts/one-copy.md": text,
        "content/posts/one.md": text,
      }),
    );
    expect(Object.keys(doc.entries)).toHaveLength(2);
    expect(validate(doc)).toEqual([]);
  });

  test("what is not ours is left alone", () => {
    for (const path of [
      "content/README.md",
      "content/posts/README.md",
      "content/posts/deep/x.md",
      "content/posts/x.txt",
      "content/posts/con.md",
      "collections/Posts.json",
    ])
      expect(isSiteFile(path), path).toBe(false);
    // A folder no collection describes: the person's own Markdown.
    expect(parseSite(site({ "content/notes/x.md": "---\n: [" })).entries).toEqual({});
  });

  test.each([
    ["---\ntitle: One\n", /content\/posts\/x\.md:1: .*closing ---/],
    ["---\ntitle: One\nbad: [\n---\n", /content\/posts\/x\.md:[34]: .*not valid YAML/],
    ["---\n- a\n---\n", /field: value/],
    ["---\nstatus: soon\n---\n", /"draft" or "published"/],
  ])("says where a broken entry is broken: %j", (text, message) => {
    expect(() =>
      parseSite(site({ "collections/posts.json": POSTS, "content/posts/x.md": text })),
    ).toThrow(message);
  });

  test("says what is wrong with a collection", () => {
    expect(() =>
      parseSite(site({ "collections/posts.json": '{"name":"P","fields":[{"name":"Bad"}]}' })),
    ).toThrow(/collections\/posts\.json:1: .*fields\.0/);
  });

  test("sites and documents from before collections existed open unchanged", () => {
    const { collections: _, entries: __, ...old } = emptyDocument();
    expect(validate(old as Document)).toEqual([]);
    expect(upgradeDocument(old)).toEqual(emptyDocument());
    const files = serializeSite(old as Document);
    expect(Object.keys(files).filter((path) => /^co(llections|ntent)\//.test(path))).toEqual([]);
    expect(parseSite(files)).toEqual(canonicalize(emptyDocument()));
  });
});

const nasty = fc.oneof(
  fc.string({ unit: "binary", maxLength: 12 }),
  fc.string({ maxLength: 12 }),
  fc.constantFrom(
    "",
    " ",
    "---",
    "\n---\n",
    "---\nid: x\n---",
    "\n\ntext\n\n",
    "yes",
    "null",
    "~",
    "1e3",
    "0x1f",
    "2026-01-31",
    "# not a comment",
    "a: b",
    "- item",
    "'",
    '"',
    "*alias",
    "&anchor",
    "!tag",
    "a\r\nb",
    "tab\there",
    "  indented\n    more\n",
    "<<<<<<< a\nx\n=======\ny\n>>>>>>> b",
    "id:other",
    "\ud800",
    "\u0085\u2028\ufeff",
    "漢字 ✓",
  ),
);
/**
 * Not a lone backslash: after it, `JSON.parse` in Node 24 (V8 13.6) reads the key `"` of the
 * next object as a backslash too, and the test runs on Node. The Engine runs on Bun.
 */
const key = nasty.filter((text) => text !== "\\");
const json = fc
  .letrec<{ value: JsonValue }>((tie) => ({
    value: fc.oneof(
      { maxDepth: 3 },
      nasty,
      fc.double({ noNaN: true, noDefaultInfinity: true }),
      fc.boolean(),
      fc.constant(null),
      fc.array(tie("value"), { maxLength: 3 }),
      fc.dictionary(key, tie("value"), { maxKeys: 3 }),
    ) as fc.Arbitrary<JsonValue>,
  }))
  .value.map((value) => JSON.parse(JSON.stringify(value)) as JsonValue);

const fieldName = fc.constantFrom("title", "body", "date", "author", "tags", "x1", "someThing");
const collectionId = fc.constantFrom("posts", "people", "a-b");
const slug = fc.constantFrom("one", "two", "tree-3", "4", "नमस्ते", "id", "a_b", "é");
const field = fc.record(
  {
    name: fieldName,
    type: fc.constantFrom(...FieldType.options),
    label: nasty,
    required: fc.boolean(),
    collection: collectionId,
  },
  { requiredKeys: ["name", "type"] },
);

const content = fc
  .record({
    collections: fc.uniqueArray(
      fc.record(
        {
          id: collectionId,
          name: nasty.filter((text) => text !== ""),
          singular: nasty,
          sort: nasty,
          fields: fc.uniqueArray(field, { selector: ({ name }) => name, maxLength: 5 }),
        },
        { requiredKeys: ["id", "name", "fields"] },
      ),
      { selector: ({ id }) => id, minLength: 1, maxLength: 3 },
    ),
    entries: fc.uniqueArray(
      fc.record({
        id: fc.constantFrom("e1", "e2", "e3", "one", "two", "id", "a-b"),
        in: fc.nat(2),
        slug,
        status: fc.constantFrom("draft" as const, "published" as const),
        values: fc.dictionary(
          fc.oneof({ weight: 4, arbitrary: fieldName }, { weight: 1, arbitrary: key }),
          fc.oneof({ weight: 3, arbitrary: nasty }, { weight: 1, arbitrary: slug }, json),
          { maxKeys: 5 },
        ),
      }),
      { selector: ({ id }) => id, maxLength: 6 },
    ),
  })
  .map(({ collections, entries }) => {
    const doc = emptyDocument();
    for (const collection of collections) doc.collections[collection.id] = collection;
    const seen = new Set<string>();
    for (const { in: at, ...entry } of entries) {
      const { id } = collections[at % collections.length]!;
      const place = `${id}/${entry.slug}`;
      if (seen.has(place)) continue;
      seen.add(place);
      const values = { ...entry.values };
      for (const name of ["id", "slug", "status"]) delete values[name];
      doc.entries[entry.id] = { ...entry, collectionId: id, values };
    }
    return doc;
  });

test(
  "content -> files -> content is the identity, and the files are stable",
  async () => {
    await fc.assert(
      fc.property(content, (doc) => {
        expect(validate(doc)).toEqual([]);
        const files = serializeSite(doc);
        for (const text of Object.values(files)) expect(text).not.toContain("\r");
        const back = parseSite(files);
        expect(back).toEqual(canonicalize(doc));
        expect(serializeSite(back)).toEqual(files);
      }),
      { numRuns: RUNS },
    );
  },
  60_000 + RUNS * 50,
);
