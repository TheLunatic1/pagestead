import { children, getRecord } from "@pagestead/doc";
import { Id } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

/** Tags that are a document's frame or run code, never an element placed on a page. */
const NOT_AN_ELEMENT = new Set([
  "html",
  "head",
  "body",
  "title",
  "base",
  "meta",
  "link",
  "script",
  "style",
  "noscript",
  "template",
  "slot",
  "frame",
  "frameset",
]);

/** Elements that can hold nothing, so a node with children cannot become one. */
const VOID = new Set([
  "area",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "source",
  "track",
  "wbr",
]);

export const nodeSetTag = defineCommand({
  name: "node.setTag",
  description:
    "Change which HTML element a node is (div to section, h2 to h3, a to button), keeping its content, attributes, classes and styles.",
  input: z.object({
    id: Id,
    tag: z
      .string()
      .regex(/^[a-z][a-z0-9]*$/, "a tag is lower-case letters and digits, starting with a letter"),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const node = getRecord(ctx.doc.nodes, input.id) ?? reject(`node ${input.id} does not exist`);
    if (node.kind !== "element") reject(`a ${node.kind} node has no tag to change`);
    if (node.parentId === null) reject("the root of a page is always <body>");
    if (NOT_AN_ELEMENT.has(input.tag)) reject(`<${input.tag}> cannot be placed on a page`);
    if (VOID.has(input.tag) && children(ctx.doc, node.id).length > 0)
      reject(`<${input.tag}> cannot hold content; remove what is inside first`);
    if (node.tag === input.tag) return { changes: [] };
    return {
      changes: [{ op: "patch", table: "nodes", id: node.id, set: { tag: input.tag }, unset: [] }],
    };
  },
});

export const elementCommands = [nodeSetTag];
