import { createRegistry } from "@pagestead/commands";
import { describe, expect, it } from "vitest";
import { formFields, formInput } from "./command-form.ts";

const registry = createRegistry();

describe("formFields", () => {
  it("reads every registered command", () => {
    for (const command of registry.list()) {
      const fields = formFields(command.input);
      expect(fields.length, command.name).toBeGreaterThan(0);
      for (const field of fields) expect(field.name, command.name).not.toBe("");
    }
  });
  it("classifies fields", () => {
    expect(formFields(registry.get("node.move")!.input)).toEqual([
      { name: "id", kind: "string", required: true },
      { name: "parentId", kind: "string", required: true },
      { name: "index", kind: "number", required: true },
    ]);
    const style = formFields(registry.get("style.set")!.input);
    expect(style.find((f) => f.name === "breakpointId")).toEqual({
      name: "breakpointId",
      kind: "string",
      required: false,
    });
    expect(style.find((f) => f.name === "declarations")?.kind).toBe("json");
    expect(
      formFields(registry.get("node.insert")!.input).find((f) => f.name === "node")?.kind,
    ).toBe("json");
  });
});

describe("formInput", () => {
  const fields = formFields(registry.get("style.set")!.input);
  it("builds input the command accepts", () => {
    const input = formInput(fields, {
      sourceId: "abc",
      breakpointId: "",
      state: "",
      declarations: '{"color":"red"}',
    });
    expect(input).toEqual({ sourceId: "abc", declarations: { color: "red" } });
    expect(registry.get("style.set")!.input.safeParse(input).success).toBe(true);
  });
  it("reports bad JSON and numbers", () => {
    expect(() => formInput(fields, { sourceId: "a", declarations: "{oops" })).toThrow(
      "declarations",
    );
    const move = formFields(registry.get("node.move")!.input);
    expect(() => formInput(move, { id: "a", parentId: "b", index: "x" })).toThrow("index");
    expect(formInput(move, { id: "a", parentId: "b", index: "2" })).toEqual({
      id: "a",
      parentId: "b",
      index: 2,
    });
  });
});
