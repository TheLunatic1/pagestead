import { CLASS_ORDER_SETTING, classOrder, explicitClassOrder } from "@pagestead/css";
import { getRecord, isLeafKind } from "@pagestead/doc";
import {
  type Change,
  type Document,
  Id,
  type JsonValue,
  SITE_ID,
  type StyleSource,
  styleDeclId,
} from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

const ClassName = z.string().regex(/^-?[_a-zA-Z][_a-zA-Z0-9-]*$/, "invalid class name");

/** A tag source (a base element style) is not a class, though it lives in the same table. */
function requireClass(doc: Document, id: string): StyleSource {
  const source = getRecord(doc.styleSources, id);
  return source && source.kind === "class" ? source : reject(`class ${id} does not exist`);
}

function classNamed(doc: Document, name: string, exceptId?: string): boolean {
  return Object.values(doc.styleSources).some(
    (source) => source.kind === "class" && source.name === name && source.id !== exceptId,
  );
}

function orderChange(order: string[]): Change {
  return order.length > 0
    ? {
        op: "patch",
        table: "site",
        id: SITE_ID,
        set: { [`settings.${CLASS_ORDER_SETTING}`]: order },
        unset: [],
      }
    : {
        op: "patch",
        table: "site",
        id: SITE_ID,
        set: {},
        unset: [`settings.${CLASS_ORDER_SETTING}`],
      };
}

/** How many nodes use each class. */
export function classUsage(doc: Document): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  for (const node of Object.values(doc.nodes))
    for (const id of node.classes) {
      const list = usage.get(id);
      if (list) list.push(node.id);
      else usage.set(id, [node.id]);
    }
  return usage;
}

export const classCreate = defineCommand({
  name: "class.create",
  description:
    "Create a reusable class. Style it with style.set (sourceId = the class id), then add it to nodes with node.setClasses.",
  input: z.object({
    name: ClassName,
    /** Base-breakpoint declarations to start with. */
    declarations: z.record(z.string().min(1), z.string().min(1)).default({}),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    if (classNamed(ctx.doc, input.name)) reject(`a class named ${input.name} already exists`);
    const id = ctx.newId();
    const changes: Change[] = [
      { op: "put", table: "styleSources", id, value: { id, kind: "class", name: input.name } },
    ];
    for (const [property, value] of Object.entries(input.declarations)) {
      const declId = `${id}|base||${property}`;
      changes.push({
        op: "put",
        table: "styles",
        id: declId,
        value: { id: declId, sourceId: id, breakpointId: "base", state: "", property, value },
      });
    }
    return { changes, result: { id } };
  },
});

export const classRename = defineCommand({
  name: "class.rename",
  description: "Rename a class everywhere it is used.",
  input: z.object({ id: Id, name: ClassName }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireClass(ctx.doc, input.id);
    if (classNamed(ctx.doc, input.name, input.id))
      reject(`a class named ${input.name} already exists`);
    return {
      changes: [
        { op: "patch", table: "styleSources", id: input.id, set: { name: input.name }, unset: [] },
      ],
    };
  },
});

export const classRemove = defineCommand({
  name: "class.remove",
  description:
    'Delete a class and its styles. If elements use it: "detach" (the default) takes it off them, "refuse" rejects and says how many use it.',
  input: z.object({ id: Id, inUse: z.enum(["detach", "refuse"]).default("detach") }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const source = requireClass(ctx.doc, input.id);
    const changes: Change[] = [];
    const users = Object.values(ctx.doc.nodes).filter((node) => node.classes.includes(input.id));
    if (users.length > 0 && input.inUse === "refuse")
      reject(
        `class ${source.name} is used by ${users.length} ${users.length === 1 ? "element" : "elements"}; pass inUse: "detach" to take it off them`,
      );
    for (const node of users)
      if (node.classes.includes(input.id))
        changes.push({
          op: "patch",
          table: "nodes",
          id: node.id,
          set: { classes: node.classes.filter((c) => c !== input.id) },
          unset: [],
        });
    for (const decl of Object.values(ctx.doc.styles))
      if (decl.sourceId === input.id) changes.push({ op: "del", table: "styles", id: decl.id });
    changes.push({ op: "del", table: "styleSources", id: input.id });
    const order = explicitClassOrder(ctx.doc);
    if (order.includes(input.id)) changes.push(orderChange(order.filter((id) => id !== input.id)));
    return { changes };
  },
});

export const nodeSetClasses = defineCommand({
  name: "node.setClasses",
  description: "Set the classes on a node, in cascade order (later classes win).",
  input: z.object({ id: Id, classes: z.array(Id) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const node = getRecord(ctx.doc.nodes, input.id) ?? reject(`node ${input.id} does not exist`);
    if (isLeafKind(node.kind)) reject(`a ${node.kind} node has no classes`);
    const classes = [...new Set(input.classes)];
    for (const id of classes) requireClass(ctx.doc, id);
    return {
      changes: [
        {
          op: "patch",
          table: "nodes",
          id: node.id,
          set: { classes: classes as JsonValue },
          unset: [],
        },
      ],
    };
  },
});

export const classDuplicate = defineCommand({
  name: "class.duplicate",
  description:
    "Copy a class with all its styles under a new name (by default the old name with -copy). No element uses the copy yet.",
  input: z.object({ id: Id, name: ClassName.optional() }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const source = requireClass(ctx.doc, input.id);
    let name = input.name;
    if (name !== undefined) {
      if (classNamed(ctx.doc, name)) reject(`a class named ${name} already exists`);
    } else {
      name = `${source.name}-copy`;
      for (let n = 2; classNamed(ctx.doc, name); n++) name = `${source.name}-copy-${n}`;
    }
    const id = ctx.newId();
    const changes: Change[] = [
      { op: "put", table: "styleSources", id, value: { id, kind: "class", name } },
    ];
    for (const decl of Object.values(ctx.doc.styles)) {
      if (decl.sourceId !== input.id) continue;
      const declId = styleDeclId(id, decl.breakpointId, decl.state, decl.property);
      changes.push({
        op: "put",
        table: "styles",
        id: declId,
        value: { ...decl, id: declId, sourceId: id },
      });
    }
    // The copy starts right after the original, where it overrides it and nothing else.
    const order = classOrder(ctx.doc);
    const at = order.indexOf(input.id);
    changes.push(orderChange([...order.slice(0, at + 1), id, ...order.slice(at + 1)]));
    return { changes, result: { id, name } };
  },
});

export const classReorder = defineCommand({
  name: "class.reorder",
  description:
    "Move a class in the cascade: before another class, or last (beforeId null). A later class overrides an earlier one. Where an element lists two classes, that element's order still decides between those two.",
  input: z.object({ id: Id, beforeId: Id.nullable().default(null) }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    requireClass(ctx.doc, input.id);
    if (input.beforeId !== null) requireClass(ctx.doc, input.beforeId);
    if (input.beforeId === input.id) return { changes: [] };
    const rest = classOrder(ctx.doc).filter((id) => id !== input.id);
    const at = input.beforeId === null ? -1 : rest.indexOf(input.beforeId);
    const next = at < 0 ? [...rest, input.id] : [...rest.slice(0, at), input.id, ...rest.slice(at)];
    if (next.join("\n") === explicitClassOrder(ctx.doc).join("\n")) return { changes: [] };
    // The position the class really took, which an element's own order may have changed.
    return { changes: [orderChange(next)], result: { requested: next.indexOf(input.id) } };
  },
});

export const classCommands = [
  classCreate,
  classRename,
  classRemove,
  classDuplicate,
  classReorder,
  nodeSetClasses,
];
