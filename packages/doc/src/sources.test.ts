import { type Document, emptyDocument } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { classSource, classSources, tagSources } from "./sources.ts";

function doc(): Document {
  const base = emptyDocument();
  return {
    ...base,
    styleSources: {
      card: { id: "card", kind: "class", name: "card" },
      "tag-h1": { id: "tag-h1", kind: "tag", name: "h1" },
      h1: { id: "h1", kind: "class", name: "h1" },
    },
  };
}

describe("style sources by kind", () => {
  it("lists classes without the base element styles", () => {
    expect(classSources(doc()).map((source) => source.id)).toEqual(["card", "h1"]);
  });

  it("lists the base element styles without the classes", () => {
    expect(tagSources(doc()).map((source) => source.id)).toEqual(["tag-h1"]);
  });

  it("finds a class by id, and nothing for a tag source or an unknown id", () => {
    expect(classSource(doc(), "card")?.name).toBe("card");
    expect(classSource(doc(), "tag-h1")).toBeUndefined();
    expect(classSource(doc(), "missing")).toBeUndefined();
    // A member every object has is not a record.
    expect(classSource(doc(), "constructor")).toBeUndefined();
  });
});
