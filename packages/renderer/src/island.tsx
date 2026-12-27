import { type ComponentType, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { ComponentBoundary } from "./boundary.tsx";
import { SLOT_TAG } from "./tags.ts";

/**
 * The client half of islands. A published page is static HTML; each code component
 * in it was server-rendered inside `<cms-island data-island="<tag>" data-props="…">`.
 * This attaches React to those elements only, one root per island, so the rest of
 * the page stays plain HTML and a component that fails to hydrate affects nothing else.
 *
 * Page nodes that were passed to the component as `children` sit in a `<cms-slot>`.
 * They are static HTML, not React, so the slot's markup is handed back as-is.
 *
 * Import this file from the page's client script as `@pagestead/renderer/island`; it does
 * not pull in the renderer.
 */
export function hydrateIslands(
  components: Record<string, ComponentType<any>>,
  root: ParentNode = document,
): Root[] {
  const roots: Root[] = [];
  for (const island of root.querySelectorAll<HTMLElement>("[data-island]")) {
    const tag = island.getAttribute("data-island") ?? "";
    const Component = Object.hasOwn(components, tag) ? components[tag] : undefined;
    if (!Component) continue;
    let props: Record<string, unknown>;
    try {
      props = JSON.parse(island.getAttribute("data-props") ?? "{}");
    } catch {
      continue;
    }
    // The island's own slot, not one that belongs to an island nested inside it.
    const slot = [...island.querySelectorAll(SLOT_TAG)].find(
      (candidate) => candidate.parentElement?.closest("[data-island]") === island,
    );
    const children = slot
      ? createElement(SLOT_TAG, {
          // biome-ignore lint/security/noDangerouslySetInnerHtml: the server's own markup, handed back unchanged
          dangerouslySetInnerHTML: { __html: slot.innerHTML },
        })
      : undefined;
    roots.push(
      hydrateRoot(
        island,
        <ComponentBoundary label={tag} mode="publish">
          <Component {...props}>{children}</Component>
        </ComponentBoundary>,
      ),
    );
  }
  return roots;
}
