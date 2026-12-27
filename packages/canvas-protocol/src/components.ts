import { z } from "zod";

/**
 * Code components as the Engine describes them to the Studio, and the Studio to the
 * canvas. The prop definitions are the wire form of `@pagestead/sdk`'s types: whatever a
 * site author exported is parsed with these before anyone draws a control from it.
 */

const Label = z.string().max(80).optional();
const Finite = z.number().finite();

export const PropDef = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), default: z.string().optional(), label: Label }),
  z.object({
    type: z.literal("number"),
    default: Finite.optional(),
    min: Finite.optional(),
    max: Finite.optional(),
    step: Finite.positive().optional(),
    label: Label,
  }),
  z.object({ type: z.literal("boolean"), default: z.boolean().optional(), label: Label }),
  z.object({
    type: z.literal("select"),
    options: z.array(z.string().max(200)).min(1).max(200),
    default: z.string().optional(),
    label: Label,
  }),
]);
export type PropDef = z.infer<typeof PropDef>;

export const PropSchema = z.record(z.string().min(1).max(80), PropDef);
export type PropSchema = z.infer<typeof PropSchema>;

/** Why a component cannot be shown: where in the site's code, and what went wrong. */
export const ComponentError = z.object({
  /** Site-relative POSIX path. */
  file: z.string(),
  /** 1-based. */
  line: z.number().int().optional(),
  message: z.string(),
});
export type ComponentError = z.infer<typeof ComponentError>;

export const ComponentInfo = z.object({
  /** The custom tag a page uses: "c-hero3d". */
  tag: z.string().min(3).max(120),
  /** For people: "Hero3D". */
  name: z.string().max(120),
  /** Site-relative POSIX path of the source file. */
  file: z.string(),
  props: PropSchema,
  /** The component draws its `children`, so page elements may be dropped into it. */
  slot: z.boolean(),
  /** Set while the file does not build; the canvas shows it in place of the component. */
  error: ComponentError.optional(),
});
export type ComponentInfo = z.infer<typeof ComponentInfo>;

/** Every code component of a site, and the browser module that loads them. */
export const ComponentsState = z.object({
  /** Grows with every change, so a late answer to an older state can be dropped. */
  version: z.number().int().min(0),
  /** URL path of the module under `/_code/`; null when the site has no component that builds. */
  module: z.string().max(300).nullable(),
  components: z.array(ComponentInfo).max(2000),
});
export type ComponentsState = z.infer<typeof ComponentsState>;

/** What the Engine sends on the sync socket, next to the document protocol. */
export const ComponentsMessage = ComponentsState.extend({ type: z.literal("components") });
export type ComponentsMessage = z.infer<typeof ComponentsMessage>;

/** The only place the canvas may import component code from. */
export const CODE_PATH = "/_code/";

/** The values a new node of this component starts with: every declared default. */
export function defaultProps(schema: PropSchema): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [name, def] of Object.entries(schema))
    if (def.default !== undefined) out[name] = def.default;
  return out;
}

/** Tags of the components that draw their children. */
export function slotTags(components: readonly ComponentInfo[]): Set<string> {
  return new Set(components.filter((c) => c.slot && !c.error).map((c) => c.tag));
}
