import type { NodeInput, StyleRuleInput } from "@pagestead/commands";
import { children } from "@pagestead/doc";
import { BASE_BREAKPOINT, type Document, type Node, type StyleDecl } from "@pagestead/schema";

/** breakpoint -> state -> property -> value, in the order first written. */
type Rules = Map<string, Map<string, Map<string, string>>>;

function addDecl(rules: Rules, decl: StyleDecl): void {
  let byState = rules.get(decl.breakpointId);
  if (!byState) {
    byState = new Map();
    rules.set(decl.breakpointId, byState);
  }
  let declarations = byState.get(decl.state);
  if (!declarations) {
    declarations = new Map();
    byState.set(decl.state, declarations);
  }
  declarations.set(decl.property, decl.value);
}

/** True when breakpoint `outer` applies at every width at which `inner` does. */
function covers(doc: Document, outer: string, inner: string): boolean {
  const a = doc.breakpoints[outer];
  const b = doc.breakpoints[inner];
  if (!a || !b) return outer === inner;
  return (
    (a.minWidth ?? 0) <= (b.minWidth ?? 0) && (a.maxWidth ?? Infinity) >= (b.maxWidth ?? Infinity)
  );
}

/**
 * Add a later source's declarations on top of the earlier ones, as the cascade would:
 * sources have equal weight and are printed one after another, so wherever a later
 * source's rule applies it beats every earlier rule for the same property and state,
 * whatever breakpoint that earlier rule was written at.
 */
function layer(doc: Document, rules: Rules, decls: readonly StyleDecl[]): void {
  for (const decl of decls)
    for (const [breakpointId, byState] of rules)
      if (covers(doc, decl.breakpointId, breakpointId))
        byState.get(decl.state)?.delete(decl.property);
  for (const decl of decls) addDecl(rules, decl);
}

function sourceDecls(doc: Document): Map<string, StyleDecl[]> {
  const bySource = new Map<string, StyleDecl[]>();
  for (const decl of Object.values(doc.styles)) {
    const list = bySource.get(decl.sourceId);
    if (list) list.push(decl);
    else bySource.set(decl.sourceId, [decl]);
  }
  return bySource;
}

function captureOne(doc: Document, node: Node, bySource: Map<string, StyleDecl[]>): NodeInput {
  if (node.kind === "text" || node.kind === "comment")
    return { kind: node.kind, text: node.text ?? "" };

  const out: NodeInput = {};
  if (node.kind !== "element") out.kind = node.kind;
  if (node.tag !== undefined) out.tag = node.tag;
  if (Object.keys(node.props).length > 0) out.props = structuredClone(node.props);
  if (Object.keys(node.bindings).length > 0) out.bindings = { ...node.bindings };

  // Classes belong to one site, so what they declare is written onto the node itself:
  // each class in cascade order, then the node's own style, which wins over all of them
  // just as it does on the page.
  const rules: Rules = new Map();
  for (const sourceId of [...node.classes, node.id])
    layer(doc, rules, bySource.get(sourceId) ?? []);

  const styleRules: StyleRuleInput[] = [];
  for (const [breakpointId, byState] of rules) {
    for (const [state, declarations] of byState) {
      if (declarations.size === 0) continue;
      const record = Object.fromEntries(declarations);
      if (breakpointId === BASE_BREAKPOINT && state === "") out.styles = record;
      else styleRules.push({ breakpointId, state, declarations: record });
    }
  }
  if (styleRules.length > 0) {
    const key = (rule: StyleRuleInput) => `${rule.breakpointId}\n${rule.state}`;
    out.styleRules = styleRules.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  }

  const kids = children(doc, node.id);
  if (kids.length > 0) out.children = kids.map((kid) => captureOne(doc, kid, bySource));
  return out;
}

/**
 * A node and everything in it as `node.insert` input: structure, attributes, and every
 * style at every breakpoint and in every state. The result names no class and no id, so
 * it can be kept as a library item and inserted into any page of any site.
 */
export function captureNode(doc: Document, id: string): NodeInput | undefined {
  const node = doc.nodes[id];
  if (!node) return undefined;
  return captureOne(doc, node, sourceDecls(doc));
}

/** Whether anything in the subtree takes styles from a class (which capturing inlines). */
export function usesClasses(doc: Document, id: string): boolean {
  const node = doc.nodes[id];
  if (!node) return false;
  return node.classes.length > 0 || children(doc, id).some((kid) => usesClasses(doc, kid.id));
}
