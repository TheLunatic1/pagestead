import {
  compileCustom,
  compileSource,
  compileSurroundings,
  compileTokens,
  isValidState,
  nodeSelector,
  sourceOrder,
} from "@pagestead/css";
import { styleOwner } from "@pagestead/doc";
import { RUNTIME_CSS } from "@pagestead/renderer";
import { BASE_BREAKPOINT, type Breakpoint, type Change, type Document } from "@pagestead/schema";
import { EDITING_ATTR } from "./text-edit.ts";

/**
 * Rules of the editing surface itself. Kept minimal: the page must look as it ships.
 * The text being typed in is found by the canvas's own marker, never by
 * `contenteditable`: a page may carry that attribute itself, and its outline ships.
 */
export const CANVAS_CSS = `${RUNTIME_CSS}
[${EDITING_ATTR}]{outline:none;cursor:text}
html{overflow-x:hidden}`;

/** The media query of a breakpoint, or null for one that always applies. */
function mediaOf(breakpoint: Breakpoint): string | null {
  const parts: string[] = [];
  if (breakpoint.minWidth !== undefined) parts.push(`(min-width: ${breakpoint.minWidth}px)`);
  if (breakpoint.maxWidth !== undefined) parts.push(`(max-width: ${breakpoint.maxWidth}px)`);
  return parts.length > 0 ? parts.join(" and ") : null;
}

/**
 * Breakpoints in the order their rules must be printed for the narrower one to win:
 * unconditional, max-width from wide to narrow, min-width from narrow to wide, ranges.
 */
function cascadeOrder(doc: Document): Breakpoint[] {
  const group = (bp: Breakpoint) =>
    bp.minWidth === undefined
      ? bp.maxWidth === undefined
        ? 0
        : 1
      : bp.maxWidth === undefined
        ? 2
        : 3;
  return Object.values(doc.breakpoints).sort((a, b) => {
    if (group(a) !== group(b)) return group(a) - group(b);
    if (group(a) === 0) return a.id === BASE_BREAKPOINT ? -1 : b.id === BASE_BREAKPOINT ? 1 : 0;
    if (group(a) === 1) return b.maxWidth! - a.maxWidth!;
    return a.minWidth! - b.minWidth! || (b.maxWidth ?? 0) - (a.maxWidth ?? 0);
  });
}

/**
 * The page's stylesheet as one <style> element per style source, in cascade order
 * (tokens, classes, local styles), so an edit recompiles one small rule instead of
 * the whole sheet. Each block of custom CSS has its own element where it falls in that
 * order. After them, a sheet that shows one node in a state being styled, and last a
 * sheet of live previews; both are written straight to the CSSOM.
 */
export class StyleSheets {
  private readonly tokens = this.element("tokens");
  private readonly tokensCustom = this.element("custom-tokens");
  private readonly surroundings = this.element("surroundings");
  private readonly sheets = new Map<string, HTMLStyleElement>();
  private readonly classesCustom = this.element("custom-classes");
  private readonly pageCustom = this.element("custom-page");
  private readonly state = this.element("state");
  private readonly preview = this.element("preview");
  private readonly direct = this.element("direct");
  private readonly directRules = new Map<string, CSSStyleRule>();
  private shown: { id: string; state: string } | null = null;
  private doc: Document | undefined;
  private pageId = "";
  /** The last page shown: the one a component is being edited from. */
  private fromPage: string | undefined;

  constructor() {
    const runtime = this.element("runtime");
    runtime.textContent = CANVAS_CSS;
    document.head.append(
      runtime,
      this.tokens,
      this.tokensCustom,
      this.surroundings,
      this.classesCustom,
      this.pageCustom,
      this.state,
      this.preview,
      this.direct,
    );
  }

  private element(role: string): HTMLStyleElement {
    const style = document.createElement("style");
    style.dataset.cms = role;
    return style;
  }

  /** Rebuild every sheet: first load, another page, or a change to the cascade order. */
  reset(doc: Document, pageId: string): void {
    this.doc = doc;
    this.pageId = pageId;
    if (Object.hasOwn(doc.pages, pageId)) this.fromPage = pageId;
    for (const sheet of this.sheets.values()) sheet.remove();
    this.sheets.clear();
    this.tokens.textContent = compileTokens(doc);
    for (const sourceId of sourceOrder(doc, pageId)) this.write(sourceId);
    this.writeCustom();
    this.writeState();
  }

  private writeCustom(): void {
    const doc = this.doc!;
    const blocks: [HTMLStyleElement, string][] = [
      [this.surroundings, compileSurroundings(doc, this.pageId, this.fromPage)],
      [this.tokensCustom, compileCustom(doc, "tokens", "canvas")],
      [this.classesCustom, compileCustom(doc, "classes", "canvas")],
      [this.pageCustom, compileCustom(doc, { pageId: this.pageId }, "canvas")],
    ];
    for (const [sheet, css] of blocks) if (sheet.textContent !== css) sheet.textContent = css;
  }

  private write(sourceId: string): void {
    const doc = this.doc!;
    const css = compileSource(doc, sourceId, "canvas");
    let sheet = this.sheets.get(sourceId);
    if (css === "") {
      sheet?.remove();
      this.sheets.delete(sourceId);
      return;
    }
    if (!sheet) {
      sheet = this.element("source");
      sheet.dataset.source = sourceId;
      this.sheets.set(sourceId, sheet);
      // Classes go before their custom CSS and every local sheet. Local sheets each
      // target one node with equal specificity, so their order among themselves does
      // not matter.
      if (doc.styleSources[sourceId]) this.classesCustom.before(sheet);
      else this.pageCustom.before(sheet);
    }
    if (sheet.textContent !== css) sheet.textContent = css;
  }

  /** Apply one update. Only the sources named by the changes are recompiled. */
  update(doc: Document, changes: readonly Change[]): void {
    this.doc = doc;
    const touched = new Set<string>();
    let rebuild = false;
    let custom = false;
    for (const change of changes) {
      if (change.table === "styles") touched.add(change.id.slice(0, change.id.indexOf("|")));
      else if (change.table === "nodes") {
        // A node's class list feeds the order of the class sheets.
        const classes =
          change.op === "put"
            ? change.value.classes
            : change.op === "patch"
              ? change.set.classes
              : undefined;
        if (Array.isArray(classes) && classes.length > 0) rebuild = true;
        touched.add(change.id);
        // An instance may bring a component the page did not draw before.
        if (change.op === "put" && change.value.kind === "component") rebuild = true;
      } else if (change.table === "pages") custom = true;
      else if (change.table === "site") {
        // Settings hold the fonts, the dark-mode switch and the class order, which the
        // token sheet and the order of the class sheets are made from.
        const settings =
          change.op !== "patch" ||
          [...Object.keys(change.set), ...change.unset].some((path) => path.startsWith("settings"));
        if (settings) rebuild = true;
        else custom = true;
      } else rebuild = true;
    }
    // A component's rules and its variants' are told apart by order alone, so a first
    // rule for one of their sources cannot simply go last.
    const ordered = (sourceId: string): boolean => {
      if (this.sheets.has(sourceId)) return false;
      const owner = styleOwner(doc, sourceId);
      const scope = owner === undefined ? undefined : doc.nodes[owner]?.pageId;
      return scope !== undefined && Object.hasOwn(doc.components, scope);
    };
    if (rebuild || [...touched].some(ordered)) this.reset(doc, this.pageId);
    else {
      for (const sourceId of touched) this.write(sourceId);
      if (custom || Object.hasOwn(doc.components, this.pageId)) this.writeCustom();
      this.writeState();
    }
    this.clearPreview();
  }

  /**
   * Show node `id` as it looks in `state` (":hover", ":focus"…) without the pointer or
   * focus being there: what its classes and its own style declare for that state is
   * applied to it unconditionally, breakpoint by breakpoint. `null` or "" ends it.
   */
  setState(id: string | null, state: string): void {
    this.shown = id !== null && state !== "" && isValidState(state) ? { id, state } : null;
    this.writeState();
  }

  private writeState(): void {
    const sheet = this.state.sheet;
    const doc = this.doc;
    if (!sheet) return;
    while (sheet.cssRules.length > 0) sheet.deleteRule(0);
    const node = this.shown && doc ? doc.nodes[this.shown.id] : undefined;
    if (!this.shown || !doc || !node) return;
    const { id, state } = this.shown;
    // Twice the attribute: the weight of the real `[data-n]:hover` rule, so it beats the
    // node's stateless rules at every breakpoint exactly as the real one does.
    const hook = nodeSelector(id, "canvas").selector;
    const selector = hook + hook;
    for (const sourceId of [...node.classes, id]) {
      for (const breakpoint of cascadeOrder(doc)) {
        const prefix = `${sourceId}|${breakpoint.id}|${state}|`;
        const decls = Object.values(doc.styles).filter((decl) => decl.id.startsWith(prefix));
        if (decls.length === 0) continue;
        const media = mediaOf(breakpoint);
        let rule: CSSStyleRule;
        try {
          const at = sheet.insertRule(
            media ? `@media ${media}{${selector}{}}` : `${selector}{}`,
            sheet.cssRules.length,
          );
          const made = sheet.cssRules[at]!;
          rule = (made instanceof CSSMediaRule ? made.cssRules[0] : made) as CSSStyleRule;
        } catch {
          continue;
        }
        // Through the CSSOM, like previews: an invalid value is dropped, never injected.
        for (const decl of decls) rule.style.setProperty(decl.property, decl.value);
      }
    }
  }

  /**
   * Show declarations on a node without touching the document (scrubbing, resizing).
   * Values go through the CSSOM, which drops anything that is not a valid declaration.
   */
  setPreview(sourceId: string, state: string, declarations: Record<string, string>): void {
    const sheet = this.preview.sheet;
    if (!sheet || !isValidState(state)) return;
    const selector = nodeSelector(sourceId, "canvas").selector + state;
    let rule = sheet.cssRules[0] as CSSStyleRule | undefined;
    if (!rule || rule.selectorText !== selector) {
      this.clearPreview();
      try {
        sheet.insertRule(`${selector}{}`, 0);
      } catch {
        return;
      }
      rule = sheet.cssRules[0] as CSSStyleRule;
    }
    for (const [property, value] of Object.entries(declarations)) {
      if (value === "") rule.style.removeProperty(property);
      else rule.style.setProperty(property, value);
    }
  }

  clearPreview(): void {
    const sheet = this.preview.sheet;
    while (sheet && sheet.cssRules.length > 0) sheet.deleteRule(0);
    this.clearDirect();
  }

  /**
   * Show declarations on a node while it is dragged on the page itself (resizing, spacing,
   * free position). Several nodes can be shown at once, and the rule outweighs the node's
   * own rules in every state, so what is dragged is what is seen. An empty value removes
   * a property. Through the CSSOM, like every preview.
   */
  setDirect(sourceId: string, declarations: Record<string, string>): void {
    const sheet = this.direct.sheet;
    if (!sheet) return;
    let rule = this.directRules.get(sourceId);
    if (!rule) {
      const hook = nodeSelector(sourceId, "canvas").selector;
      try {
        const at = sheet.insertRule(`${hook}${hook}${hook}{}`, sheet.cssRules.length);
        rule = sheet.cssRules[at] as CSSStyleRule;
      } catch {
        return;
      }
      this.directRules.set(sourceId, rule);
    }
    for (const [property, value] of Object.entries(declarations)) {
      if (value === "") rule.style.removeProperty(property);
      else rule.style.setProperty(property, value);
    }
  }

  /**
   * What `read` returns while `declarations` apply to a node, for measuring how the layout
   * answers a change without making one. Nothing is painted in between, transitions are
   * off so the answer is the final one, and the rule is taken away in two steps so that
   * its going does not start a transition either. `read` must force layout (it is called
   * once more for that).
   */
  probe<T>(sourceId: string, declarations: Record<string, string>, read: () => T): T {
    const sheet = this.direct.sheet;
    if (!sheet) return read();
    const hook = nodeSelector(sourceId, "canvas").selector;
    let rule: CSSStyleRule;
    try {
      // One more hook than a direct rule has, so a drag still settling does not outweigh it.
      const at = sheet.insertRule(`${hook}${hook}${hook}${hook}{}`, sheet.cssRules.length);
      rule = sheet.cssRules[at] as CSSStyleRule;
    } catch {
      return read();
    }
    rule.style.setProperty("transition", "none", "important");
    for (const [property, value] of Object.entries(declarations))
      rule.style.setProperty(property, value, "important");
    try {
      return read();
    } finally {
      for (const property of Object.keys(declarations)) rule.style.removeProperty(property);
      read();
      const at = [...sheet.cssRules].indexOf(rule);
      if (at >= 0) sheet.deleteRule(at);
    }
  }

  clearDirect(): void {
    const sheet = this.direct.sheet;
    while (sheet && sheet.cssRules.length > 0) sheet.deleteRule(0);
    this.directRules.clear();
  }
}
