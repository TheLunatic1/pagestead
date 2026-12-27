export type Group = "components" | "functions" | "other";

export const groupOf = (path: string): Group =>
  path.startsWith("code/functions/")
    ? "functions"
    : /^code\/components\/.*\.[tj]sx$/.test(path)
      ? "components"
      : "other";

const COMPONENT = (name: string) => `import { defineProps, type PropValues } from "@pagestead/sdk";

// Each entry becomes a control in the Inspector.
export const props = defineProps({
  title: { type: "text", default: "${name}" },
});

export default function ${name}({ title }: PropValues<typeof props>) {
  return <div>{title}</div>;
}
`;
const FUNCTION = `import type { FunctionContext } from "@pagestead/sdk/functions";

// Secrets come from "Secrets and log": env.NAME
export async function GET(request: Request, { env, content, store }: FunctionContext) {
  const visits = await store.add("visits");
  return { hello: "world", visits };
}
`;

/** The path and the first text of a new file, from what somebody typed as its name. */
export function newFile(group: Group, typed: string): { path: string; text: string } {
  const name = typed.trim().replace(/^\/+/, "");
  if (group === "components") {
    const plain = name
      .replace(/\.[tj]sx?$/, "")
      .replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ?? "").toUpperCase());
    const word = plain.replace(/^\d+/, "");
    const own = `${word.charAt(0).toUpperCase()}${word.slice(1)}` || "Component";
    return { path: `code/components/${own}.tsx`, text: COMPONENT(own) };
  }
  if (group === "functions") {
    const own = name
      .replace(/\.[tj]s$/, "")
      .replace(/^api\//, "")
      .replace(/[^\w[\]/-]+/g, "-");
    return { path: `code/functions/${own || "function"}.ts`, text: FUNCTION };
  }
  return { path: `code/${name.replace(/^code\//, "")}`, text: "" };
}
