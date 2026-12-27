import type { NodeInput } from "@pagestead/commands";
import { componentRoot, instancesOf } from "@pagestead/doc";
import type { Document, Node } from "@pagestead/schema";
import { describe, expect, it } from "vitest";
import { compile } from "../build.ts";
import { buildTemplate, STARTER_COMPONENTS, TEMPLATES } from "../index.ts";
import { type ButtonOptions, type ButtonVariant, box, button, buttonOnDark } from "../parts.ts";
import { withButtonInstances } from "./buttons.ts";

const starter = STARTER_COMPONENTS.find((entry) => entry.id === "button")!;
const { doc } = buildTemplate(TEMPLATES[0]!);
const only = (spec: Parameters<typeof compile>[0]): NodeInput =>
  withButtonInstances(compile(box({}, [spec])), doc).children![0]!;
const plain = (variant: ButtonVariant, options?: ButtonOptions) =>
  only(button(variant, "Go", { href: "/x", ...options }));

/** Whether a node is in a set of tabs, whose parts are worked by its styles. */
function inTabs(site: Document, node: Node): boolean {
  if (node.props.role === "radiogroup") return true;
  const parent = node.parentId === null ? undefined : site.nodes[node.parentId];
  return parent !== undefined && inTabs(site, parent);
}

/** The plain library buttons a site still has: links with a button's transition. */
function leftOver(site: Document): string[] {
  const transition = starter.node.styles!.transition;
  return Object.values(site.styles)
    .filter((decl) => decl.property === "transition" && decl.value === transition)
    .map((decl) => site.nodes[decl.sourceId])
    .filter((node) => node?.tag === "a" && node.pageId !== "button" && !inTabs(site, node))
    .map((node) => Object.keys(node!.props).sort().join());
}

describe("buttons of a template", () => {
  it("takes the variants that match, with nothing of its own", () => {
    expect(plain("primary")).toEqual({
      kind: "component",
      tag: "x-button",
      props: { label: "Go", link: "/x" },
    });
    expect(plain("secondary").props).toMatchObject({ variant: "secondary" });
    expect(plain("ghost", { size: "sm" })).toEqual({
      kind: "component",
      tag: "x-button",
      props: { label: "Go", link: "/x", variant: "ghost small" },
    });
    expect(plain("primary", { size: "lg" }).props).toMatchObject({ variant: "large" });
  });

  it("keeps what differs as the instance's own styles", () => {
    const pill = plain("primary", { styles: { "border-radius": "0" }, mobile: { width: "100%" } });
    expect(pill.styles).toEqual({ "border-radius": "0" });
    expect(pill.styleRules).toEqual([
      { breakpointId: "mobile", state: "", declarations: { width: "100%" } },
    ]);
    // Small sets `padding` after Link took the sides away, so the sides are said again.
    const link = plain("link", { size: "sm" });
    expect(link.props).toMatchObject({ variant: "link small" });
    expect(link.styles).toEqual({ "padding-left": "0", "padding-right": "0" });
    const dark = only(buttonOnDark("Go"));
    expect(dark.props).toMatchObject({ variant: "ghost" });
    expect(Object.keys(dark.styles!).sort()).toEqual(["border", "color"]);
  });

  it("keeps what a screen reader says", () => {
    expect(plain("primary", { props: { "aria-label": "Go there" } }).props).toEqual({
      label: "Go",
      link: "/x",
      "spoken-label": "Go there",
    });
  });

  it("leaves alone what the component cannot stand for", () => {
    expect(plain("primary", { type: "submit" }).tag).toBe("button");
    expect(plain("primary", { props: { id: "go" } }).tag).toBe("a");
    const inWidget = only({ ...box({}, [button("primary", "Go")]), tag: "details" });
    expect(inWidget.children![0]!.tag).toBe("a");
  });

  it.each(TEMPLATES.map((template) => [template.id, template] as const))(
    "%s has the component, used by every plain button",
    (_, template) => {
      const site = buildTemplate(template).doc;
      const component = site.components.button!;
      expect(component.variants.map((look) => look.name)).toEqual(
        starter.variants.map((look) => look.name),
      );
      expect(componentRoot(site, component)?.tag).toBe("a");
      expect(instancesOf(site, "button").length).toBeGreaterThan(0);
      expect(leftOver(site)).toEqual([]);
    },
  );
});
