import { customCssNodeIds } from "@pagestead/css";
import { children, componentRoot } from "@pagestead/doc";
import { type Component, type Document, type Node, variantSourceId } from "@pagestead/schema";

/** Everything one node component needs to draw itself. Stable while none of it changes. */
export interface NodeSnapshot {
  node: Node;
  /** Ids of the node's children, in sibling order. */
  childIds: readonly string[];
  /** `node.classes` resolved to class names. */
  classNames: readonly string[];
  /**
   * Whether a style declaration or the page's custom CSS targets this node (publish
   * mode adds its class only then).
   */
  hasLocalStyle: boolean;
  /** The component whose master this node is part of, if any. */
  owner: string | undefined;
  /** Ids of that component's variants that restyle this node. */
  styledVariants: readonly string[];
}

/** A component and the element its instances draw. Stable while neither changes. */
export interface ComponentSnapshot {
  component: Component;
  rootId: string | undefined;
}

/**
 * What the renderer reads from. Each node component subscribes to its own id only,
 * so the store decides exactly which components re-render after an edit.
 *
 * Contract (that of `useSyncExternalStore`): `getSnapshot(id)` returns the same
 * object until that node's snapshot really changes, and listeners for an id are
 * called after it does.
 */
export interface NodeStore {
  subscribe(nodeId: string, onChange: () => void): () => void;
  getSnapshot(nodeId: string): NodeSnapshot | undefined;
  subscribeComponent(componentId: string, onChange: () => void): () => void;
  getComponent(componentId: string): ComponentSnapshot | undefined;
  /** Told when an entry, a collection or a page's address changed: what lists show. */
  subscribeContent(onChange: () => void): () => void;
  /** A document with the content as it is now; the same object while that is unchanged. */
  getContent(): Document;
}

/** A NodeStore over whole documents: hand it each new document and it notifies what changed. */
export interface DocStore extends NodeStore {
  getDoc(): Document;
  setDoc(doc: Document): void;
}

const localCache = new WeakMap<Document["styles"], Set<string>>();

function styledSources(doc: Document): Set<string> {
  let set = localCache.get(doc.styles);
  if (!set) {
    set = new Set();
    for (const decl of Object.values(doc.styles)) set.add(decl.sourceId);
    localCache.set(doc.styles, set);
  }
  return set;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function snapshot(doc: Document, id: string, previous?: NodeSnapshot): NodeSnapshot | undefined {
  const node = doc.nodes[id];
  if (!node) return undefined;
  const childIds = children(doc, id).map((child) => child.id);
  const classNames: string[] = [];
  for (const classId of node.classes) {
    const name = doc.styleSources[classId]?.name;
    if (name !== undefined) classNames.push(name);
  }
  const styled = styledSources(doc);
  const component = doc.components?.[node.pageId];
  const owner = component?.id;
  const hasLocalStyle =
    styled.has(id) || (owner === undefined && customCssNodeIds(doc, node.pageId).has(id));
  const styledVariants = (component?.variants ?? [])
    .filter((variant) => styled.has(variantSourceId(id, variant.id)))
    .map((variant) => variant.id);
  // `apply` keeps untouched records identical, so identity is a sound "unchanged" test.
  if (
    previous &&
    previous.node === node &&
    previous.hasLocalStyle === hasLocalStyle &&
    previous.owner === owner &&
    sameList(previous.styledVariants, styledVariants) &&
    sameList(previous.childIds, childIds) &&
    sameList(previous.classNames, classNames)
  )
    return previous;
  return { node, childIds, classNames, hasLocalStyle, owner, styledVariants };
}

function componentSnapshot(
  doc: Document,
  id: string,
  previous?: ComponentSnapshot,
): ComponentSnapshot | undefined {
  const component = doc.components?.[id];
  if (!component) return undefined;
  const rootId = componentRoot(doc, component)?.id;
  if (previous && previous.component === component && previous.rootId === rootId) return previous;
  return { component, rootId };
}

/**
 * The default store. Snapshots are built on first read; `setDoc` recomputes only
 * the ones that have been read and notifies the nodes whose snapshot changed.
 */
export function createDocStore(initial: Document): DocStore {
  let doc = initial;
  const snapshots = new Map<string, NodeSnapshot | undefined>();
  const listeners = new Map<string, Set<() => void>>();
  const components = new Map<string, ComponentSnapshot | undefined>();
  const componentListeners = new Map<string, Set<() => void>>();
  let content = initial;
  const contentListeners = new Set<() => void>();

  return {
    getContent: () => content,
    subscribeContent(onChange) {
      contentListeners.add(onChange);
      return () => {
        contentListeners.delete(onChange);
      };
    },
    getComponent(id) {
      if (!components.has(id)) components.set(id, componentSnapshot(doc, id));
      return components.get(id);
    },
    subscribeComponent(id, onChange) {
      const set = componentListeners.get(id) ?? new Set();
      componentListeners.set(id, set);
      set.add(onChange);
      return () => {
        set.delete(onChange);
        if (set.size === 0 && componentListeners.get(id) === set) componentListeners.delete(id);
      };
    },
    getDoc: () => doc,
    getSnapshot(id) {
      if (!snapshots.has(id)) snapshots.set(id, snapshot(doc, id));
      return snapshots.get(id);
    },
    subscribe(id, onChange) {
      const set = listeners.get(id) ?? new Set();
      listeners.set(id, set);
      set.add(onChange);
      return () => {
        set.delete(onChange);
        if (set.size === 0 && listeners.get(id) === set) listeners.delete(id);
      };
    },
    setDoc(next) {
      if (next === doc) return;
      doc = next;
      const newContent =
        next.entries !== content.entries ||
        next.collections !== content.collections ||
        next.pages !== content.pages;
      if (newContent) content = next;
      const changed: string[] = [];
      for (const [id, previous] of snapshots) {
        const current = snapshot(doc, id, previous);
        if (current === previous) continue;
        if (current === undefined && !listeners.has(id)) snapshots.delete(id);
        else snapshots.set(id, current);
        changed.push(id);
      }
      const changedComponents: string[] = [];
      for (const [id, previous] of components) {
        const current = componentSnapshot(doc, id, previous);
        if (current === previous) continue;
        if (current === undefined && !componentListeners.has(id)) components.delete(id);
        else components.set(id, current);
        changedComponents.push(id);
      }
      for (const id of changed) for (const listener of [...(listeners.get(id) ?? [])]) listener();
      for (const id of changedComponents)
        for (const listener of [...(componentListeners.get(id) ?? [])]) listener();
      if (newContent) for (const listener of [...contentListeners]) listener();
    },
  };
}
