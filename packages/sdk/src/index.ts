/**
 * What a site author imports in `code/components/*.tsx`. It has no dependencies and
 * almost no code: a component describes the props the Studio may edit, the Engine
 * reads that description from the built module, and the Inspector draws one control
 * per prop.
 *
 * ```tsx
 * import { defineProps, type PropValues } from "@pagestead/sdk";
 *
 * export const props = defineProps({
 *   title: { type: "text", default: "Hello" },
 *   tone: { type: "select", options: ["light", "dark"] },
 * });
 *
 * export default function Hello({ title, tone }: PropValues<typeof props>) { … }
 * ```
 */

interface PropBase {
  /** The name shown in the Inspector. Default: the prop's own name. */
  label?: string;
}

/** A line of text. */
export interface TextProp extends PropBase {
  type: "text";
  default?: string;
}

export interface NumberProp extends PropBase {
  type: "number";
  default?: number;
  min?: number;
  max?: number;
  step?: number;
}

/** On or off. */
export interface BooleanProp extends PropBase {
  type: "boolean";
  default?: boolean;
}

/** One of a fixed list of strings. */
export interface SelectProp<Option extends string = string> extends PropBase {
  type: "select";
  options: readonly Option[];
  default?: Option;
}

export type PropDef = TextProp | NumberProp | BooleanProp | SelectProp;

/** Prop name -> how the Studio edits it. */
export type PropSchema = Record<string, PropDef>;

type ValueOf<Def> = Def extends { type: "text" }
  ? string
  : Def extends { type: "number" }
    ? number
    : Def extends { type: "boolean" }
      ? boolean
      : Def extends { type: "select"; options: readonly (infer Option)[] }
        ? Option
        : never;

/**
 * The props a component receives for a schema. Every prop is optional: a node on a
 * page carries only the values someone has set, so give each one a fallback.
 */
export type PropValues<Schema extends PropSchema> = {
  -readonly [Name in keyof Schema]?: ValueOf<Schema[Name]>;
};

/** Declares a component's editable props. Returns the schema unchanged; it exists for the types. */
export function defineProps<const Schema extends PropSchema>(schema: Schema): Schema {
  return schema;
}
