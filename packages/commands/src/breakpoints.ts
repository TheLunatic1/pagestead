import { getRecord } from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  type Breakpoint,
  type Change,
  type Document,
  Id,
  isId,
  type JsonValue,
  styleDeclId,
} from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

const Label = z.string().trim().min(1).max(40);
/** Wider than any screen sold, narrow enough to catch a typo with two digits too many. */
const Width = z.number().int().min(1).max(10000);

function requireBreakpoint(doc: Document, id: string): Breakpoint {
  return getRecord(doc.breakpoints, id) ?? reject(`breakpoint ${id} does not exist`);
}

/**
 * A breakpoint other than base is a media query, so it needs a width, a range that is
 * not empty, and widths no other breakpoint has: two with the same query would be one
 * `@media` block in the site's CSS files.
 */
function requireUsable(doc: Document, candidate: Breakpoint): void {
  const { minWidth, maxWidth } = candidate;
  if (minWidth === undefined && maxWidth === undefined)
    reject("a breakpoint needs a maximum or a minimum width");
  if (minWidth !== undefined && maxWidth !== undefined && minWidth > maxWidth)
    reject("the minimum width is larger than the maximum width");
  for (const other of Object.values(doc.breakpoints))
    if (other.id !== candidate.id && other.minWidth === minWidth && other.maxWidth === maxWidth)
      reject(`${other.label} already has these widths`);
}

function slug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

export const breakpointAdd = defineCommand({
  name: "breakpoint.add",
  description:
    "Add a breakpoint: a screen width range that can have its own styles. maxWidth styles screens up to that width (desktop first); minWidth styles screens from that width up.",
  input: z.object({
    label: Label,
    maxWidth: Width.optional(),
    minWidth: Width.optional(),
    /** Left out: made from the label. */
    id: Id.optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    let id = input.id;
    if (id !== undefined) {
      if (getRecord(ctx.doc.breakpoints, id)) reject(`breakpoint ${id} already exists`);
    } else {
      const wanted = slug(input.label);
      id = isId(wanted) && !getRecord(ctx.doc.breakpoints, wanted) ? wanted : ctx.newId();
    }
    const breakpoint: Breakpoint = { id, label: input.label };
    if (input.minWidth !== undefined) breakpoint.minWidth = input.minWidth;
    if (input.maxWidth !== undefined) breakpoint.maxWidth = input.maxWidth;
    requireUsable(ctx.doc, breakpoint);
    return {
      changes: [
        {
          op: "put",
          table: "breakpoints",
          id,
          value: breakpoint as unknown as Record<string, JsonValue>,
        },
      ],
      result: { id },
    };
  },
});

export const breakpointUpdate = defineCommand({
  name: "breakpoint.update",
  description:
    "Rename a breakpoint or change its widths. A null width removes that limit. The base breakpoint has no widths.",
  input: z.object({
    id: Id,
    label: Label.optional(),
    maxWidth: Width.nullable().optional(),
    minWidth: Width.nullable().optional(),
  }),
  permission: "design.write",
  destructive: false,
  run(ctx, input) {
    const current = requireBreakpoint(ctx.doc, input.id);
    const next: Breakpoint = { ...current };
    const set: Record<string, JsonValue> = {};
    const unset: string[] = [];
    if (input.label !== undefined && input.label !== current.label) {
      next.label = input.label;
      set.label = input.label;
    }
    for (const field of ["minWidth", "maxWidth"] as const) {
      const value = input[field];
      if (value === undefined || (value ?? undefined) === current[field]) continue;
      if (current.id === BASE_BREAKPOINT) reject("the base breakpoint has no widths");
      if (value === null) {
        delete next[field];
        unset.push(field);
      } else {
        next[field] = value;
        set[field] = value;
      }
    }
    if (Object.keys(set).length + unset.length === 0) reject("nothing to change");
    if (current.id !== BASE_BREAKPOINT) requireUsable(ctx.doc, next);
    return { changes: [{ op: "patch", table: "breakpoints", id: current.id, set, unset }] };
  },
});

export const breakpointRemove = defineCommand({
  name: "breakpoint.remove",
  description:
    "Delete a breakpoint. Its styles are deleted with it, or moved to the breakpoint named by moveStylesTo (where that one already sets a property, its own value stays).",
  input: z.object({ id: Id, moveStylesTo: Id.optional() }),
  permission: "design.write",
  destructive: true,
  run(ctx, input) {
    const breakpoint = requireBreakpoint(ctx.doc, input.id);
    if (breakpoint.id === BASE_BREAKPOINT) reject("the base breakpoint cannot be removed");
    const target = input.moveStylesTo;
    if (target !== undefined) {
      if (target === breakpoint.id)
        reject("styles cannot be moved to the breakpoint being removed");
      requireBreakpoint(ctx.doc, target);
    }
    const changes: Change[] = [];
    for (const decl of Object.values(ctx.doc.styles)) {
      if (decl.breakpointId !== breakpoint.id) continue;
      changes.push({ op: "del", table: "styles", id: decl.id });
      if (target === undefined) continue;
      const id = styleDeclId(decl.sourceId, target, decl.state, decl.property);
      if (getRecord(ctx.doc.styles, id)) continue;
      changes.push({
        op: "put",
        table: "styles",
        id,
        value: { ...decl, id, breakpointId: target },
      });
    }
    changes.push({ op: "del", table: "breakpoints", id: breakpoint.id });
    return { changes };
  },
});

export const breakpointCommands = [breakpointAdd, breakpointUpdate, breakpointRemove];
