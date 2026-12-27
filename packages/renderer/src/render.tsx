import { nodeSelector } from "@pagestead/css";
import {
  controlName,
  entryData,
  getRecord,
  LIST_PROPS,
  listQuery,
  propValues,
  queryEntries,
  RichHtml,
  sanitizeRichText,
  scopeRootId,
  shownEntry,
  TRAP_FIELD,
  variantsOf,
} from "@pagestead/doc";
import {
  BIND_HTML,
  BIND_IF,
  componentIdOfTag,
  type Document,
  type Entry,
  type Node,
  SLOT_NAME_PROP,
  VARIANT_PROP,
  variantSourceId,
} from "@pagestead/schema";
import {
  type ComponentType,
  createContext,
  createElement,
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { applyImportant, elementAttributes, reactAttributes, resolveProps } from "./attrs.ts";
import { ComponentBoundary, errorMessage, IssueCard } from "./boundary.tsx";
import {
  bindingLiteral,
  interpolate,
  isHidden,
  plainValue,
  type RenderMode,
  resolveBinding,
} from "./expr.ts";
import type { ImageMap, PageImages } from "./images.ts";
import { pageLang } from "./lang.ts";
import { makeInert } from "./sanitize.ts";
import {
  type ComponentSnapshot,
  createDocStore,
  type NodeSnapshot,
  type NodeStore,
} from "./store.ts";
import { ISLAND_TAG, SLOT_TAG } from "./tags.ts";

/** key: custom tag, e.g. "c-hero3d" */
export type ComponentMap = Record<string, ComponentType<any>>;

export interface RenderOptions {
  mode: RenderMode;
  components?: ComponentMap;
  /** What `{path}` text and bindings resolve against. */
  data?: Record<string, unknown>;
  /**
   * On a page made for the entries of a collection: which one it shows. The canvas falls
   * back to the first, so there is something to design with.
   */
  entryId?: string;
  /** `renderPageToHtml` in publish mode: the uploaded photos the host has smaller copies of. */
  images?: ImageMap;
  /**
   * `renderPageToHtml` only: told when a code component throws and is left out of the
   * page (or drawn as a card, in canvas mode), so the caller can report it.
   */
  onComponentError?: (tag: string, error: unknown) => void;
}

export interface RenderContextValue {
  /** Published pages only: where each of the site's own forms is sent, by node id. */
  forms?: ReadonlyMap<string, string>;
  /** Published pages only: the photos that come in several sizes. */
  images?: PageImages;
  store: NodeStore;
  mode: RenderMode;
  components: ComponentMap;
  data: Record<string, unknown> | undefined;
  onNodeRender?: (nodeId: string) => void;
  /**
   * Server only. Renders a code component to a string on its own, so a throw is
   * caught per component: error boundaries do not run during server rendering.
   */
  renderIsolated?: (element: ReactElement) => string;
  onComponentError?: (tag: string, error: unknown) => void;
  /** Set while the nodes being drawn are a component's master, drawn for one instance. */
  instance?: InstanceFrame;
  /** The master itself is the page: the variants it is shown in. */
  previewVariants?: readonly string[];
  /** The color props that instances around this place set, as CSS variables. */
  colors?: ReadonlySet<string>;
  /** The entry `{entry.…}` reads here. */
  entryId?: string;
  /** The language dates are written in. */
  lang?: string;
}

/**
 * What an element carries so that styles find it. `sources` are the component-owned style
 * sources it stands for (a master node, that node in a variant); `styled` are the sources
 * with declarations, which is all a published page needs classes for.
 */
interface Hooks {
  /** The page node this element is, for the canvas to select and for `[data-n]` rules. */
  dataN?: string;
  sources: string[];
  styled: string[];
  classNames: string[];
  /** Inline declarations: the color props of an instance. */
  style: string;
}

/** One instance being drawn. Its master's nodes are rendered with this in their context. */
interface InstanceFrame {
  /** The master's root element, which is the instance on the page. */
  rootId: string;
  /** What the instance node itself contributes to that element. */
  carry: Hooks;
  variantIds: readonly string[];
  /** master node id -> the instance's slot node for it. */
  fills: ReadonlyMap<string, string>;
  /** The context the instance sits in: its slot content is drawn there, not in the master. */
  outer: RenderContextValue;
  depth: number;
}

/** Deeper than any real design; a document with a cycle of components stops here. */
const MAX_DEPTH = 24;

export const RenderContext = createContext<RenderContextValue | null>(null);

function useRenderContext(): RenderContextValue {
  const ctx = useContext(RenderContext);
  if (!ctx) throw new Error("node views must be rendered inside PageRenderer");
  return ctx;
}

function useNode(store: NodeStore, id: string): NodeSnapshot | undefined {
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe(id, onChange),
    [store, id],
  );
  const read = useCallback(() => store.getSnapshot(id), [store, id]);
  return useSyncExternalStore(subscribe, read, read);
}

const TAG = /^[A-Za-z][A-Za-z0-9-]*$/;
const VOID = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
/** Elements whose content is not HTML: their text must reach the page unescaped. */
const RAW_TEXT = new Set(["script", "style"]);
/** Elements that can only hold text, which React requires as one string. */
const TEXT_ONLY = new Set(["textarea", "title"]);

/**
 * The selector hook (see `nodeSelector` in @pagestead/css) plus the node's classes.
 * canvas: every element gets data-n. publish: a node gets its generated class only
 * when a local style targets it, and data-n never appears.
 */
function hookAttributes(
  ctx: RenderContextValue,
  hooks: Hooks,
  staticClass: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const names = [...hooks.classNames];
  if (staticClass) names.push(staticClass);
  if (ctx.mode === "canvas") {
    if (hooks.dataN !== undefined) out["data-n"] = hooks.dataN;
    if (ctx.entryId !== undefined) out["data-entry"] = ctx.entryId;
    if (hooks.sources.length > 0) out["data-c"] = hooks.sources.join(" ");
  } else
    for (const sourceId of hooks.styled) names.push(nodeSelector(sourceId, "publish").className!);
  if (names.length > 0) out.class = names.join(" ");
  return out;
}

function mergeHooks(into: Hooks, from: Hooks): void {
  if (from.dataN !== undefined) into.dataN = from.dataN;
  into.sources.push(...from.sources);
  into.styled.push(...from.styled);
  into.classNames.push(...from.classNames);
  into.style = [into.style, from.style].filter((part) => part !== "").join("; ");
}

/**
 * The hooks of one node where it is being drawn. A node of a page is itself (`data-n`).
 * A node of a master stands for its style sources; drawn for an instance it has no
 * `data-n` of its own, and the master's root element takes on what the instance carries.
 */
function hooksOf(ctx: RenderContextValue, snap: NodeSnapshot): Hooks {
  const { id } = snap.node;
  const frame = ctx.instance;
  const hooks: Hooks = { sources: [], styled: [], classNames: [...snap.classNames], style: "" };
  if (snap.owner !== undefined) {
    hooks.sources.push(id);
    if (snap.hasLocalStyle) hooks.styled.push(id);
    for (const variantId of frame ? frame.variantIds : (ctx.previewVariants ?? [])) {
      if (!snap.styledVariants.includes(variantId)) continue;
      const sourceId = variantSourceId(id, variantId);
      hooks.sources.push(sourceId);
      hooks.styled.push(sourceId);
    }
  } else if (snap.hasLocalStyle) hooks.styled.push(id);
  if (!frame) hooks.dataN = id;
  else if (frame.rootId === id) mergeHooks(hooks, frame.carry);
  return hooks;
}

/** Attributes of the page root as plain HTML attributes, for the real <body>. */
export function rootAttributes(
  ctx: RenderContextValue,
  snap: NodeSnapshot,
): Record<string, string> {
  const { attrs, className } = elementAttributes(resolveProps(snap.node, ctx.mode, ctx.data));
  return { ...attrs, ...hookAttributes(ctx, hooksOf(ctx, snap), className) };
}

interface DomProps {
  props: Record<string, unknown>;
  important: [string, string][];
}

export function domProps(
  ctx: RenderContextValue,
  snap: NodeSnapshot,
  tag: string,
  resolved: Record<string, unknown>,
  hooks: Hooks = hooksOf(ctx, snap),
): DomProps {
  if (hooks.style !== "") {
    const own = typeof resolved.style === "string" ? resolved.style : "";
    resolved = { ...resolved, style: own === "" ? hooks.style : `${hooks.style}; ${own}` };
  }
  const { attrs, className } = elementAttributes(resolved);
  const { props, important } = reactAttributes(tag.toLowerCase(), attrs);
  const { class: classes, ...hook } = hookAttributes(ctx, hooks, className);
  Object.assign(props, hook);
  if (classes !== undefined) props.className = classes;
  if (important.length > 0)
    props.ref = (element: Element | null) => applyImportant(element, important);
  return { props, important };
}

function textOf(ctx: RenderContextValue, node: Node): string {
  const bound = node.bindings.text;
  if (bound !== undefined) {
    const value = plainValue(resolveBinding(bound, ctx.data));
    if (["string", "number", "boolean", "bigint"].includes(typeof value)) return String(value);
    if (!node.text) return ctx.mode === "canvas" ? bindingLiteral(bound) : "";
  }
  return interpolate(node.text ?? "", ctx.data, ctx.mode);
}

export function renderChildren(childIds: readonly string[]): ReactNode {
  return childIds.length > 0 ? childIds.map((id) => <NodeView key={id} id={id} />) : undefined;
}

function invalidTag(ctx: RenderContextValue, snap: NodeSnapshot, tag: string): ReactNode {
  if (ctx.mode !== "canvas") return null;
  return <IssueCard nodeId={snap.node.id} title={`"${tag}" is not a valid tag name`} />;
}

const FORM_CONTROL: ReadonlySet<string> = new Set(["input", "select", "textarea"]);

/**
 * An element. `content`, when given, is what it holds in place of its own children: a list
 * draws them once per entry.
 */
function ElementView(given: { snap: NodeSnapshot; content?: ReactNode }): ReactNode {
  const { snap } = given;
  const ctx = useRenderContext();
  const frame = ctx.instance;
  // A slot of the master the instance fills: the element is the master's, what is in it
  // is the instance's, and on the page the element answers to the instance's slot node.
  const fill = useNode(ctx.store, frame?.fills.get(snap.node.id) ?? "");
  const tag = snap.node.tag ?? "div";
  if (!TAG.test(tag)) return invalidTag(ctx, snap, tag);
  const hooks = hooksOf(ctx, snap);
  if (frame && fill) mergeHooks(hooks, hooksOf(frame.outer, fill));
  const resolved = resolveProps(snap.node, ctx.mode, ctx.data);
  if (snap.node.kind === "collection-list") for (const name of LIST_PROPS) delete resolved[name];
  const { props } = domProps(ctx, snap, tag, resolved, hooks);
  // An empty slot has no height, so nothing could be dropped in it: the canvas gives it some.
  if (ctx.mode === "canvas" && fill?.childIds.length === 0) props["data-slot-empty"] = "";
  const lower = tag.toLowerCase();
  if (RAW_TEXT.has(lower) || TEXT_ONLY.has(lower))
    return <TextElement tag={tag} props={props} childIds={snap.childIds} />;
  // A field nobody named is sent under its element's id; without a name it would not be sent.
  if (ctx.forms && FORM_CONTROL.has(lower) && props.name === undefined)
    props.name = controlName(snap.node);
  if (lower === "img" && ctx.images && props.srcSet === undefined) {
    const sources = ctx.images.sources(props.src, snap.node);
    if (sources)
      return (
        // Only the image has a box here, so it is laid out by what the designer put it in.
        <picture style={{ display: "contents" }}>
          {sources.map((source) => (
            <source key={source.srcSet} hidden type="image/webp" {...source} />
          ))}
          {createElement(tag, props)}
        </picture>
      );
  }
  if (VOID.has(lower)) return createElement(tag, props);
  if (frame && fill)
    return createElement(
      tag,
      props,
      <RenderContext.Provider value={frame.outer}>
        {renderChildren(fill.childIds)}
      </RenderContext.Provider>,
    );
  const bound = snap.node.bindings[BIND_HTML];
  const html = bound === undefined ? undefined : resolveBinding(bound, ctx.data);
  // Markdown is made into safe HTML with all it can say; any other string is cut to a few tags.
  if (html instanceof RichHtml)
    return createElement(tag, {
      ...props,
      dangerouslySetInnerHTML: { __html: ctx.images?.inHtml(html.html) ?? html.html },
    });
  if (typeof html === "string")
    return createElement(tag, {
      ...props,
      dangerouslySetInnerHTML: { __html: sanitizeRichText(html) },
    });
  const action = ctx.forms?.get(snap.node.id);
  if (action !== undefined)
    return createElement(
      tag,
      { ...props, action, method: "post" },
      // Nobody sees it, nobody can reach it with the keyboard: only a program fills it in.
      <input
        key={TRAP_FIELD}
        type="text"
        name={TRAP_FIELD}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        style={{ display: "none" }}
      />,
      renderChildren(snap.childIds),
    );
  return createElement(tag, props, given.content ?? renderChildren(snap.childIds));
}

function useContent(store: NodeStore): Document {
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribeContent(onChange),
    [store],
  );
  const read = useCallback(() => store.getContent(), [store]);
  return useSyncExternalStore(subscribe, read, read);
}

/** What is inside reads this entry as `{entry.…}`. */
function EntryScope(props: {
  doc: Document;
  entry: Entry | undefined;
  children: ReactNode;
}): ReactNode {
  const ctx = useRenderContext();
  const { doc, entry } = props;
  // The same object until something the entry shows changes, so an edit elsewhere in the
  // content redraws nothing here.
  const data = entry && entryData(doc, entry, ctx.lang);
  const inner = useMemo<RenderContextValue>(
    () =>
      data === undefined && ctx.data?.entry === undefined
        ? ctx
        : { ...ctx, data: { ...ctx.data, entry: data }, entryId: entry?.id },
    [ctx, data, entry?.id],
  );
  return <RenderContext.Provider value={inner}>{props.children}</RenderContext.Provider>;
}

/**
 * A list of entries: its own element once, and what is in it once per entry. On the canvas
 * every copy carries the same node ids, so a click in any of them edits the one design, and
 * a list that has nothing to show yet draws the design itself.
 */
function CollectionListView({ snap }: { snap: NodeSnapshot }): ReactNode {
  const ctx = useRenderContext();
  const doc = useContent(ctx.store);
  const entries = useMemo(() => {
    const around = ctx.entryId === undefined ? undefined : getRecord(doc.entries, ctx.entryId);
    const list = listQuery(snap.node, around);
    return list && queryEntries(doc, list.collectionId, list.query);
  }, [doc, snap, ctx.entryId]);
  // No collection chosen: a plain element until there is.
  if (!entries) return <ElementView snap={snap} />;
  const children = renderChildren(snap.childIds);
  let content: ReactNode[] = entries.map((entry) => (
    <EntryScope key={entry.id} doc={doc} entry={entry}>
      {children}
    </EntryScope>
  ));
  if (content.length === 0 && ctx.mode === "canvas")
    content = [
      <EntryScope key="" doc={doc} entry={undefined}>
        {children}
      </EntryScope>,
    ];
  return <ElementView snap={snap} content={content} />;
}

function useComponent(store: NodeStore, id: string): ComponentSnapshot | undefined {
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribeComponent(id, onChange),
    [store, id],
  );
  const read = useCallback(() => store.getComponent(id), [store, id]);
  return useSyncExternalStore(subscribe, read, read);
}

/** slot name -> id of the slot node, for the children of one instance. Stable while unchanged. */
function useFills(store: NodeStore, childIds: readonly string[]): string {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const stops = childIds.map((id) => store.subscribe(id, onChange));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [store, childIds],
  );
  const read = useCallback(() => {
    const fills: [string, string][] = [];
    for (const id of childIds) {
      const node = store.getSnapshot(id)?.node;
      const name = node?.props[SLOT_NAME_PROP];
      if (node?.kind === "slot" && typeof name === "string") fills.push([name, id]);
    }
    return JSON.stringify(fills);
  }, [store, childIds]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * An instance of a designed component: the master's root element and everything in it,
 * drawn in place. No element of the renderer's own is added, so what is published is the
 * plain markup of the master, and the same rules style every instance.
 */
function InstanceView({
  snap,
  componentId,
}: {
  snap: NodeSnapshot;
  componentId: string;
}): ReactNode {
  const ctx = useRenderContext();
  const found = useComponent(ctx.store, componentId);
  const fillsKey = useFills(ctx.store, snap.childIds);
  const inner = useMemo<RenderContextValue | undefined>(() => {
    if (!found || found.rootId === undefined) return undefined;
    const { component } = found;
    const depth = (ctx.instance?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) return undefined;
    const given = resolveProps(snap.node, ctx.mode, ctx.data);
    const variants = variantsOf(component, given[VARIANT_PROP]);
    const props = propValues(component, given, variants);
    const carry = hooksOf(ctx, snap);
    const vars: string[] = [];
    const colors = new Set(ctx.colors);
    for (const prop of component.props) {
      const value = props[prop.name];
      // CSS variables inherit: without this, an instance in the slot of another would
      // take that one's color for its own.
      if (prop.type === "color" && value === undefined && colors.delete(prop.name))
        vars.push(`--${prop.name}: initial`);
      // One declaration and no more: the value must not be able to start another.
      if (prop.type === "color" && typeof value === "string" && !/[;{}]/.test(value)) {
        vars.push(`--${prop.name}: ${value}`);
        colors.add(prop.name);
      }
    }
    mergeHooks(carry, { sources: [], styled: [], classNames: [], style: vars.join("; ") });
    const byName = new Map(JSON.parse(fillsKey) as [string, string][]);
    const fills = new Map<string, string>();
    for (const slot of component.slots) {
      const fillId = byName.get(slot.name);
      if (fillId !== undefined) fills.set(slot.nodeId, fillId);
    }
    return {
      ...ctx,
      data: { ...ctx.data, props },
      previewVariants: undefined,
      colors,
      instance: {
        rootId: found.rootId,
        carry,
        variantIds: variants.map((variant) => variant.id),
        fills,
        outer: { ...ctx, colors },
        depth,
      },
    };
  }, [ctx, found, snap, fillsKey]);
  if (!inner) {
    if (ctx.mode !== "canvas") return null;
    return <IssueCard nodeId={snap.node.id} title={`Component "${componentId}" cannot be drawn`} />;
  }
  return (
    <RenderContext.Provider value={inner}>
      <NodeView id={inner.instance!.rootId} />
    </RenderContext.Provider>
  );
}

/**
 * Elements whose content is a single run of text: <script>, <style>, <title>,
 * <textarea>. It is the text of their text children, read through the store so an
 * edit to a child still updates the element. Text is not interpolated here:
 * `{name}` is ordinary syntax in scripts and styles.
 */
function TextElement(props: {
  tag: string;
  props: Record<string, unknown>;
  childIds: readonly string[];
}): ReactNode {
  const { store, mode } = useRenderContext();
  const { childIds } = props;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const stops = childIds.map((id) => store.subscribe(id, onChange));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [store, childIds],
  );
  const read = useCallback(
    () => childIds.map((id) => store.getSnapshot(id)?.node.text ?? "").join(""),
    [store, childIds],
  );
  const text = useSyncExternalStore(subscribe, read, read);
  const final: Record<string, unknown> = { ...props.props };
  const lower = props.tag.toLowerCase();
  if (lower === "title") return createElement(props.tag, final, text);
  if (lower === "textarea") return createElement(props.tag, { ...final, defaultValue: text });
  // On the canvas page scripts must not run, however the markup reaches the browser.
  if (mode === "canvas" && lower === "script") final.type = "text/plain";
  // The only sequence that can end a raw text element; the backslash is inert in JS strings and CSS.
  final.dangerouslySetInnerHTML = { __html: text.replace(/<\/(?=script|style)/gi, "<\\/") };
  return createElement(props.tag, final);
}

function HtmlBlockView({ snap }: { snap: NodeSnapshot }): ReactNode {
  const ctx = useRenderContext();
  const tag = snap.node.tag ?? "div";
  if (!TAG.test(tag)) return invalidTag(ctx, snap, tag);
  const { html, ...rest } = resolveProps(snap.node, ctx.mode, ctx.data);
  const markup = typeof html === "string" ? html : "";
  const { props, important } = domProps(ctx, snap, tag, rest);
  if (ctx.mode === "canvas")
    return <InertHtml tag={tag} props={props} important={important} html={markup} />;
  return createElement(tag, { ...props, dangerouslySetInnerHTML: { __html: markup } });
}

/**
 * Raw HTML on the canvas. The markup is parsed inside a <template>, where scripts
 * do not run and nothing loads, stripped of handlers and script URLs, and only then
 * moved into the page. Nothing is emitted during server rendering: there is no way
 * to make arbitrary markup inert as a string.
 */
function InertHtml(props: {
  tag: string;
  props: Record<string, unknown>;
  important: [string, string][];
  html: string;
}): ReactNode {
  const host = useRef<Element | null>(null);
  const { html, important } = props;
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const template = element.ownerDocument.createElement("template");
    template.innerHTML = html;
    makeInert(template.content);
    element.replaceChildren(template.content);
  }, [html]);
  const ref = useCallback(
    (element: Element | null) => {
      host.current = element;
      applyImportant(element, important);
    },
    [important],
  );
  return createElement(props.tag, { ...props.props, ref });
}

function CodeComponentView({ snap }: { snap: NodeSnapshot }): ReactNode {
  const ctx = useRenderContext();
  const { node } = snap;
  const tag = node.tag ?? "";
  const Component = Object.hasOwn(ctx.components, tag) ? ctx.components[tag] : undefined;
  const componentProps = resolveProps(node, ctx.mode, ctx.data);

  // The wrapper carries the node's selector hook and classes, never its props as attributes.
  const { class: classes, ...hook } = hookAttributes(ctx, hooksOf(ctx, snap), "");
  const wrapper: Record<string, unknown> = { ...hook };
  if (classes !== undefined) wrapper.className = classes;
  if (ctx.mode === "publish") {
    // Everything a client script needs to hydrate this one component (see island.tsx).
    wrapper["data-island"] = tag;
    wrapper["data-props"] = JSON.stringify(componentProps);
  }

  if (!Component) {
    if (ctx.mode !== "canvas") return null;
    return createElement(
      ISLAND_TAG,
      wrapper,
      <IssueCard title={`Component "${tag}" is not registered`} />,
    );
  }

  const slot =
    snap.childIds.length > 0
      ? createElement(SLOT_TAG, null, renderChildren(snap.childIds))
      : undefined;
  const element = <Component {...componentProps}>{slot}</Component>;

  if (ctx.renderIsolated) {
    let html: string;
    try {
      html = ctx.renderIsolated(
        <RenderContext.Provider value={ctx}>{element}</RenderContext.Provider>,
      );
    } catch (error) {
      ctx.onComponentError?.(tag, error);
      if (ctx.mode !== "canvas") return null;
      return createElement(
        ISLAND_TAG,
        wrapper,
        <IssueCard title={`${tag} failed to render`} detail={errorMessage(error)} />,
      );
    }
    return createElement(ISLAND_TAG, { ...wrapper, dangerouslySetInnerHTML: { __html: html } });
  }

  return createElement(
    ISLAND_TAG,
    wrapper,
    <ComponentBoundary label={tag} mode={ctx.mode} resetKeys={[snap, Component, ctx.data]}>
      {element}
    </ComponentBoundary>,
  );
}

/**
 * One node. It subscribes to its own snapshot (record, child ids, class names) and
 * takes only its id as a prop, so an edit re-renders the nodes whose snapshot
 * changed and nothing above, beside or below them.
 */
export const NodeView = memo(function NodeView({ id }: { id: string }): ReactNode {
  const ctx = useRenderContext();
  const snap = useNode(ctx.store, id);
  if (!snap) return null;
  ctx.onNodeRender?.(id);
  const condition = snap.node.bindings[BIND_IF];
  if (condition !== undefined && isHidden(condition, ctx.data)) return null;
  switch (snap.node.kind) {
    case "component": {
      const componentId = componentIdOfTag(snap.node.tag);
      // Any other node of this kind has no behaviour: a plain element, as before.
      if (componentId === undefined) return <ElementView snap={snap} />;
      return <InstanceView snap={snap} componentId={componentId} />;
    }
    case "text":
      return textOf(ctx, snap.node);
    case "comment":
      // Kept for whoever reads the site's files; a page never shows or ships it.
      return null;
    case "code-component":
      return <CodeComponentView snap={snap} />;
    case "html-block":
      return <HtmlBlockView snap={snap} />;
    case "element":
      return <ElementView snap={snap} />;
    case "collection-list":
      return <CollectionListView snap={snap} />;
    default:
      // slot and richtext have no behaviour of their own yet: each is
      // drawn as a plain element (its tag, or a div) around its children.
      return <ElementView snap={snap} />;
  }
});

const RootView = memo(function RootView(props: {
  id: string;
  mount: "body" | "inline";
}): ReactNode {
  const { id, mount } = props;
  const ctx = useRenderContext();
  const snap = useNode(ctx.store, id);
  const attrs = snap ? rootAttributes(ctx, snap) : {};
  const signature = JSON.stringify(attrs);

  useLayoutEffect(() => {
    if (mount !== "body") return;
    const { body } = document;
    const wanted = Object.entries(JSON.parse(signature) as Record<string, string>);
    const before = wanted.map(([name]) => [name, body.getAttribute(name)] as const);
    for (const [name, value] of wanted) body.setAttribute(name, value);
    return () => {
      for (const [name, value] of before) {
        if (value === null) body.removeAttribute(name);
        else body.setAttribute(name, value);
      }
    };
  }, [mount, signature]);

  if (!snap) return null;
  ctx.onNodeRender?.(id);
  const children = renderChildren(snap.childIds);
  if (mount === "inline") {
    const { class: classes, ...rest } = attrs;
    const { props, important } = reactAttributes("div", rest);
    return (
      <div
        {...props}
        className={classes}
        data-cms-root=""
        ref={(element) => applyImportant(element, important)}
      >
        {children}
      </div>
    );
  }
  // No element of the renderer's own: the root's children must be the children of
  // <body> itself, or `body > main` in a site's CSS matches only once published.
  return children;
});

const NO_COMPONENTS: ComponentMap = {};

export interface PageRendererProps extends RenderOptions {
  doc: Document;
  pageId: string;
  /**
   * A live store. Without one the renderer keeps its own over `doc`; passing a new
   * `doc` then still re-renders only the nodes that changed.
   */
  store?: NodeStore;
  /** Where the page root's attributes and styles go. See `PageRenderer`. Default "body". */
  mount?: "body" | "inline";
  /** Called with a node's id each time its component renders (tests, profiling). */
  onNodeRender?: (nodeId: string) => void;
  /** With a component's id as `pageId`: the variants to show its master in. */
  previewVariants?: readonly string[];
}

/**
 * The page as a React tree, for the canvas.
 *
 * The page root is the node with tag `body`. It is not drawn as an element here,
 * because the document the canvas lives in already has a <body>, and the root's
 * styles (background, font, margin, min-height, grid or flex layout of the
 * top-level sections) only mean the same thing as on the published page when they
 * apply to that real <body>. So:
 *
 * - `mount: "body"` (default). Mount in the canvas frame with
 *   `createRoot(document.body).render(<PageRenderer … />)`. The renderer outputs the
 *   root's children and nothing around them, so they are the direct children of
 *   <body> as on the published page (`body > main` matches in both), and mirrors the
 *   root's attributes onto that <body>: `data-n`, classes and its other attributes
 *   (restored on unmount). The compiled `[data-n="<root id>"]` rule therefore matches
 *   the real <body>, exactly as `renderPageToHtml` produces. <body> must hold nothing
 *   else, and the frame's document must also contain `RUNTIME_CSS`, the token sheet
 *   and the source sheets from @pagestead/css (`compileTokens`, then `compileSource` per id
 *   in `sourceOrder`), and nothing else that styles <body>.
 * - `mount: "inline"`. For previews embedded in another page (thumbnails, the
 *   editor's own chrome): a `<div data-cms-root>` stands in for <body> and carries
 *   the root's attributes; the real <body> is left alone. Viewport-dependent body
 *   styles are approximate in this mode.
 *
 * Server rendering: use `renderPageToHtml`, which writes the real <body> and
 * isolates failing components (an error boundary cannot do that on the server).
 */
export function PageRenderer(props: PageRendererProps): ReactElement {
  const { doc, pageId, mode, components, data, onNodeRender } = props;
  const [own] = useState(() => createDocStore(doc));
  // After commit, so the nodes that changed re-render themselves and nothing else does.
  useLayoutEffect(() => own.setDoc(doc), [own, doc]);
  const store = props.store ?? own;
  const lang = pageLang(getRecord(doc.pages, pageId), doc);
  const ctx = useMemo<RenderContextValue>(
    () => ({ store, mode, components: components ?? NO_COMPONENTS, data, onNodeRender, lang }),
    [store, mode, components, data, onNodeRender, lang],
  );
  const rootId = scopeRootId(doc, pageId);
  return (
    <RenderContext.Provider value={ctx}>
      <MasterScope componentId={pageId} variants={props.previewVariants}>
        <PageScope pageId={pageId} entryId={props.entryId}>
          {rootId === undefined ? null : <RootView id={rootId} mount={props.mount ?? "body"} />}
        </PageScope>
      </MasterScope>
    </RenderContext.Provider>
  );
}

function PageScope(props: {
  pageId: string;
  entryId: string | undefined;
  children: ReactNode;
}): ReactNode {
  const doc = useContent(useRenderContext().store);
  const entry = shownEntry(doc, props.pageId, props.entryId);
  // Always the same element here, so a page that gets its first entry is not drawn anew.
  return (
    <EntryScope doc={doc} entry={entry}>
      {props.children}
    </EntryScope>
  );
}

const NO_VARIANTS: readonly string[] = [];

/**
 * When what is drawn as the page is a component's master: its props read as they would
 * for an instance that sets none, in the variants being previewed.
 */
function MasterScope(props: {
  componentId: string;
  variants: readonly string[] | undefined;
  children: ReactNode;
}): ReactNode {
  const ctx = useRenderContext();
  const found = useComponent(ctx.store, props.componentId);
  const variants = props.variants ?? NO_VARIANTS;
  const inner = useMemo<RenderContextValue>(() => {
    if (!found) return ctx;
    const chosen = variantsOf(found.component, variants.join(" "));
    return {
      ...ctx,
      data: { ...ctx.data, props: propValues(found.component, {}, chosen) },
      previewVariants: chosen.map((variant) => variant.id),
    };
  }, [ctx, found, variants]);
  return <RenderContext.Provider value={inner}>{props.children}</RenderContext.Provider>;
}
