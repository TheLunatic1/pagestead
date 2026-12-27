import { describe, expect, expectTypeOf, it } from "vitest";
import { defineProps, type PropValues } from "./index.ts";

describe("defineProps", () => {
  it("returns the schema it was given", () => {
    const schema = { title: { type: "text", default: "Hello" } } as const;
    expect(defineProps(schema)).toBe(schema);
  });

  it("types the component's props from the schema", () => {
    const props = defineProps({
      title: { type: "text", default: "Hello" },
      tone: { type: "select", options: ["light", "dark"] },
      count: { type: "number" },
      featured: { type: "boolean" },
    });
    expectTypeOf<PropValues<typeof props>>().toEqualTypeOf<{
      title?: string;
      tone?: "light" | "dark";
      count?: number;
      featured?: boolean;
    }>();
  });
});
