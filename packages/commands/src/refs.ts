import type { JsonValue } from "@pagestead/schema";
import { CommandError } from "./registry.ts";

const REF = /^steps\[(\d+)\]\.result((?:\.[A-Za-z_$][\w$]*|\[\d+\])*)$/;

function bad(message: string): never {
  throw new CommandError("invalid_input", message);
}

function lookup(path: string, results: readonly (JsonValue | undefined)[], step: number): unknown {
  const match = REF.exec(path.trim());
  if (!match)
    bad(
      `bad $ref "${path}": write it as steps[N].result or steps[N].result.field (for example steps[0].result.id)`,
    );
  const index = Number(match[1]);
  if (index >= step)
    bad(
      step === 0
        ? `bad $ref "${path}": a step can only refer to earlier steps, and step 0 is the first`
        : `bad $ref "${path}": step ${step} can only refer to earlier steps (0 to ${step - 1})`,
    );
  let value: unknown = results[index];
  for (const part of match[2]!.match(/[A-Za-z_$][\w$]*|\d+/g) ?? []) {
    if (Array.isArray(value)) value = value[Number(part)];
    else if (typeof value === "object" && value !== null)
      // Own members only: a path such as `result.constructor` must find nothing.
      value = Object.hasOwn(value, part) ? (value as Record<string, unknown>)[part] : undefined;
    else value = undefined;
    if (value === undefined) break;
  }
  if (value === undefined)
    bad(
      `$ref "${path}" found nothing: the result of step ${index} is ${JSON.stringify(results[index] ?? null)}`,
    );
  return value;
}

/**
 * Replace every `{"$ref": "steps[N].result.path"}` inside `value` with the value it
 * points at in the result of an earlier step of the same batch. Throws CommandError
 * ("invalid_input") for a reference that is malformed, points forward, or finds nothing.
 */
export function resolveRefs(
  value: unknown,
  results: readonly (JsonValue | undefined)[],
  step: number,
): unknown {
  if (Array.isArray(value)) return value.map((item) => resolveRefs(item, results, step));
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 1 && keys[0] === "$ref" && typeof record.$ref === "string")
    return lookup(record.$ref, results, step);
  const out: Record<string, unknown> = {};
  for (const key of keys)
    Object.defineProperty(out, key, {
      value: resolveRefs(record[key], results, step),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return out;
}
