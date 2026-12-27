import {
  type EditedNode,
  EditedNode as EditedNodeSchema,
  textEditSteps,
} from "@pagestead/canvas-protocol";
import { apply, getRecord } from "@pagestead/doc";
import { type Change, Id, type JsonValue } from "@pagestead/schema";
import { z } from "zod";
import { nodeInsert, nodeRemove, nodeSetText } from "./core.ts";
import { defineCommand, reject } from "./registry.ts";

/** What fills an element, as against how it is built or looks. */
const CONTENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  a: ["href"],
  img: ["src", "alt"],
};

const SCHEMES: ReadonlySet<string> = new Set(["http", "https", "mailto", "tel", "sms"]);

/** Browsers skip spaces and control characters in front of and inside a scheme, so this does. */
function isSafeAddress(address: string): boolean {
  const compact = [...address].filter((char) => char > " ").join("");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)?.[1];
  return scheme === undefined || SCHEMES.has(scheme.toLowerCase());
}

const Value = z.string().max(4000).nullable().optional();

export const nodeSetContent = defineCommand({
  name: "node.setContent",
  description:
    "Change what an element shows without touching its design: src and alt of an image, href of a link. null removes the attribute.",
  input: z.strictObject({ id: Id, src: Value, alt: Value, href: Value }),
  permission: "content.write",
  destructive: false,
  run(ctx, { id, ...values }) {
    const node = getRecord(ctx.doc.nodes, id) ?? reject(`node ${id} does not exist`);
    const tag = (node.tag ?? "").toLowerCase();
    const allowed = node.kind === "element" ? (CONTENT_ATTRIBUTES[tag] ?? []) : [];
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) continue;
      if (!allowed.includes(name)) reject(`<${tag}> has no ${name} to change`);
      if (Object.hasOwn(node.bindings, name))
        reject(`the ${name} comes from an entry; change it there`);
      if (value === null) unset.push(`props.${name}`);
      else if (name !== "alt" && !isSafeAddress(value))
        reject("this kind of address is not allowed");
      else set[`props.${name}`] = value;
    }
    if (Object.keys(set).length + unset.length === 0) reject("nothing to change");
    // The other sizes on offer are of the picture that was there before.
    if (values.src !== undefined)
      for (const name of ["srcset", "sizes"])
        if (Object.hasOwn(node.props, name)) unset.push(`props.${name}`);
    return { changes: [{ op: "patch", table: "nodes", id, set, unset }] };
  },
});

export const nodeEditText = defineCommand({
  name: "node.editText",
  description:
    'Rewrite the text of an element: its runs of text and line breaks, around the inline elements it already has. content is a list of {type: "text", text}, {type: "break", id?} and {type: "element", id, children?}; an inline element left out is deleted.',
  input: z.object({ id: Id, content: z.array(EditedNodeSchema).max(5000) }),
  permission: "content.write",
  destructive: false,
  run(ctx, input) {
    const steps = textEditSteps(ctx.doc, input.id, input.content as EditedNode[]);
    if (steps === null) reject("the text no longer matches what is on the page");
    const changes: Change[] = [];
    let doc = ctx.doc;
    for (const step of steps) {
      const command =
        step.name === "node.setText"
          ? nodeSetText
          : step.name === "node.insert"
            ? nodeInsert
            : nodeRemove;
      const made = command.run({ ...ctx, doc }, command.input.parse(step.input) as never).changes;
      changes.push(...made);
      doc = apply(doc, made);
    }
    return { changes };
  },
});

export const writingCommands = [nodeSetContent, nodeEditText];
