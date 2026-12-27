/**
 * The one code component the parity fixtures use. The published side renders it on the
 * server with the React of this process; the canvas imports it as a browser module that
 * takes React from the runtime symbol, the way a site's built components do. Both sides
 * must run the same code, so the component is a factory over `createElement` whose own
 * source text is what the browser module is made from: it may not close over anything.
 */

export const COMPONENT_TAG = "c-statcard";
export const COMPONENT_NAME = "StatCard";
/** Must match the only shape of path the canvas agrees to import from. */
export const COMPONENT_MODULE = "/_code/parity-components.js";

type CreateElement = (type: string, props: object | null, ...children: unknown[]) => unknown;

interface StatCardProps {
  label?: string;
  value?: string;
  tone?: string;
  children?: unknown;
}

export const statCardFactory = (h: CreateElement) =>
  function StatCard(props: StatCardProps) {
    const dark = props.tone === "dark";
    return h(
      "article",
      {
        style: {
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
          padding: "20px 24px",
          borderRadius: "14px",
          border: "1px solid #d8d6cf",
          background: dark ? "#16161a" : "#faf9f6",
          color: dark ? "#f5f5f2" : "#16161a",
        },
      },
      h(
        "span",
        { style: { fontSize: "13px", letterSpacing: "0.04em", opacity: 0.7 } },
        props.label,
      ),
      h("strong", { style: { fontSize: "34px", lineHeight: 1.1 } }, props.value, " ", "units"),
      props.children,
    );
  };

/** The module the canvas imports: tag -> loader of a module whose default is the component. */
export function componentModuleSource(runtimeKey: string): string {
  return [
    `const React = globalThis[Symbol.for(${JSON.stringify(runtimeKey)})].react;`,
    `const factory = ${statCardFactory.toString()};`,
    "const component = factory(React.createElement);",
    `export const loaders = { ${JSON.stringify(COMPONENT_TAG)}: async () => ({ default: component }) };`,
    "",
  ].join("\n");
}
