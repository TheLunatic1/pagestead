import type { NodeInput, StyleRuleInput } from "@pagestead/commands";
import { BASE_BREAKPOINT, componentTag, type Document, VARIANT_PROP } from "@pagestead/schema";
import { declarationsByRule, getStarterComponent, type StarterComponent } from "../components.ts";

/**
 * Turns the plain buttons of a section into instances of the starter component Button, so
 * restyling that one component restyles every button of a site made from a template. What
 * a button has beyond the component and its variants becomes the instance's own styles.
 */

type Rules = Map<string, Record<string, string>>;

const WIDGET_TAGS = new Set(["details", "dialog", "form"]);
const WIDGET_ROLES = new Set(["radiogroup", "tablist", "menu", "listbox", "dialog"]);

/** Whether what is inside this node is worked by it: tabs, a dialog, a slider, a form. */
function isWidget(node: NodeInput): boolean {
  const props = node.props ?? {};
  return (
    WIDGET_TAGS.has(node.tag ?? "") ||
    WIDGET_ROLES.has(String(props.role ?? "")) ||
    Object.hasOwn(props, "popover") ||
    // A region that takes focus is only a wide table that scrolls.
    (Object.hasOwn(props, "tabindex") && props.role !== "region")
  );
}

/** A link drawn by the library's `button()` with nothing the component has no property for. */
function isPlainButton(node: NodeInput, starter: StarterComponent): boolean {
  return (
    node.tag === starter.node.tag &&
    // The one declaration every button has and no other link does.
    node.styles?.transition === starter.node.styles?.transition &&
    typeof node.text === "string" &&
    !node.children?.length &&
    Object.keys(node.props ?? {}).every((name) => name === "href" || name === "aria-label") &&
    typeof node.props?.href === "string"
  );
}

/** Whether setting `property` also resets `other`: `padding` and `padding-left`. */
function covers(property: string, other: string): boolean {
  return other.startsWith(`${property}-`) && !/^border-(radius|spacing|collapse)/.test(other);
}

/** `over` laid on `base`, the way a later rule of the same weight is. */
function layered(base: Rules, over: Rules): Rules {
  const out: Rules = new Map([...base].map(([key, styles]) => [key, { ...styles }]));
  for (const [key, declarations] of over) {
    const styles = out.get(key) ?? {};
    for (const [property, value] of Object.entries(declarations)) {
      for (const other of Object.keys(styles)) if (covers(property, other)) delete styles[other];
      styles[property] = value;
    }
    out.set(key, styles);
  }
  return out;
}

/** The declarations that turn the look `from` into the look `to`. */
function difference(from: Rules, to: Rules): Rules {
  const out: Rules = new Map();
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const before = from.get(key) ?? {};
    const after = to.get(key) ?? {};
    const own: Record<string, string> = {};
    for (const [property, value] of Object.entries(after))
      if (before[property] !== value) own[property] = value;
    for (const [property, value] of Object.entries(before))
      if (!Object.hasOwn(after, property) && value !== "initial") own[property] = "initial";
    // A shorthand written here also resets what the two agree on.
    for (const [property, value] of Object.entries(after))
      if (Object.keys(own).some((other) => covers(other, property))) own[property] = value;
    if (Object.keys(own).length > 0) out.set(key, own);
  }
  return out;
}

const sizeOf = (rules: Rules): number =>
  [...rules.values()].reduce((sum, styles) => sum + Object.keys(styles).length, 0);

/** Every choice of at most one variant per group, the default look first. */
function choices(starter: StarterComponent): StarterComponent["variants"][] {
  let out: StarterComponent["variants"][] = [[]];
  for (const group of new Set(starter.variants.map((look) => look.group)))
    out = out.flatMap((chosen) => [
      chosen,
      ...starter.variants.filter((look) => look.group === group).map((look) => [...chosen, look]),
    ]);
  return out;
}

interface Look {
  variants: string[];
  rules: Rules;
}

function looksOf(starter: StarterComponent): Look[] {
  const base = declarationsByRule(starter.node);
  return choices(starter).map((chosen) => {
    let rules = base;
    // In the component's order, which is the order the stylesheet has them in.
    for (const look of starter.variants)
      if (chosen.includes(look))
        rules = layered(
          rules,
          new Map(
            look.rootStyles.map((rule) => [
              `${rule.breakpointId}|${rule.state}`,
              rule.declarations,
            ]),
          ),
        );
    return { variants: chosen.map((look) => look.name), rules };
  });
}

function instanceOf(
  node: NodeInput,
  starter: StarterComponent,
  looks: Look[],
  doc: Document,
): NodeInput {
  const wanted = declarationsByRule(node);
  let best: { look: Look; own: Rules } | undefined;
  for (const look of looks) {
    const own = difference(look.rules, wanted);
    // Of two that are as near, the one that says more: a large button with text of its own
    // size is still a large button.
    if (
      !best ||
      sizeOf(own) < sizeOf(best.own) ||
      (sizeOf(own) === sizeOf(best.own) && look.variants.length > best.look.variants.length)
    )
      best = { look, own };
  }
  const { look, own } = best!;
  const component = doc.components[starter.id];
  const variants = look.variants.map((name) => {
    const found = component?.variants.find((variant) => variant.name === name);
    if (!found) throw new Error(`the site's ${starter.name} component has no variant ${name}`);
    return found.id;
  });
  const out: NodeInput = {
    kind: "component",
    tag: componentTag(starter.id),
    props: {
      label: node.text ?? "",
      link: node.props?.href ?? "",
      ...(typeof node.props?.["aria-label"] === "string"
        ? { "spoken-label": node.props["aria-label"] }
        : {}),
      ...(variants.length > 0 ? { [VARIANT_PROP]: variants.join(" ") } : {}),
    },
  };
  const styleRules: StyleRuleInput[] = [];
  for (const [key, declarations] of own) {
    const [breakpointId = BASE_BREAKPOINT, state = ""] = key.split("|");
    if (breakpointId === BASE_BREAKPOINT && state === "") out.styles = declarations;
    else styleRules.push({ breakpointId, state, declarations });
  }
  if (styleRules.length > 0) out.styleRules = styleRules;
  return out;
}

/** The section with its plain buttons as instances. The site `doc` must have the component. */
export function withButtonInstances(section: NodeInput, doc: Document): NodeInput {
  const starter = getStarterComponent("button")!;
  const looks = looksOf(starter);
  const walk = (node: NodeInput): NodeInput => {
    if (isPlainButton(node, starter)) return instanceOf(node, starter, looks, doc);
    if (!node.children || isWidget(node)) return node;
    return { ...node, children: node.children.map(walk) };
  };
  return walk(section);
}
