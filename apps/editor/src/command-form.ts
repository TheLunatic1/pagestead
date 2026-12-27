import type { z } from "zod";

export interface FormField {
  name: string;
  kind: "string" | "number" | "json";
  required: boolean;
}

interface Def {
  type?: string;
  innerType?: z.ZodType;
}

/**
 * The fields of a command's input, read from its zod schema, so every command gets
 * a form without anyone writing one. Strings and numbers get plain fields; anything
 * else (records, arrays, node trees) is entered as JSON.
 */
export function formFields(schema: z.ZodType): FormField[] {
  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> }).shape;
  if (!shape) return [{ name: "", kind: "json", required: true }];
  return Object.entries(shape).map(([name, field]) => {
    let inner = field;
    let required = true;
    for (;;) {
      const def = (inner as unknown as { def?: Def }).def;
      if ((def?.type === "default" || def?.type === "optional") && def.innerType) {
        required = false;
        inner = def.innerType;
      } else break;
    }
    const type = (inner as unknown as { def?: Def }).def?.type;
    return {
      name,
      kind: type === "string" ? "string" : type === "number" ? "number" : "json",
      required,
    };
  });
}

/** The command input from what was typed. Throws with a readable message on bad JSON or numbers. */
export function formInput(fields: readonly FormField[], values: Record<string, string>): unknown {
  const single = fields.length === 1 && fields[0]!.name === "";
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const text = (values[field.name] ?? "").trim();
    if (text === "") {
      // An empty text field is still a value for a required string (node.setText to "").
      if (field.required && field.kind === "string") out[field.name] = "";
      continue;
    }
    if (field.kind === "string") out[field.name] = values[field.name];
    else if (field.kind === "number") {
      const number = Number(text);
      if (!Number.isFinite(number)) throw new Error(`${field.name}: not a number`);
      out[field.name] = number;
    } else {
      try {
        out[field.name] = JSON.parse(text);
      } catch {
        throw new Error(`${field.name || "input"}: not valid JSON`);
      }
    }
  }
  return single ? out[""] : out;
}
