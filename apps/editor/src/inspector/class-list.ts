import { classSources } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";

/**
 * The classes an element could still be given, by name, each as "id\nname" (a string, so
 * a selector returning the list stays equal while nothing changed). Base element styles
 * live in the same table and are left out: an element has those by its tag, not by choice.
 */
export function attachableClasses(doc: Document, nodeId: string | undefined): string[] {
  const has = new Set(nodeId === undefined ? [] : (doc.nodes[nodeId]?.classes ?? []));
  return classSources(doc)
    .filter((source) => !has.has(source.id))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((source) => `${source.id}\n${source.name}`);
}
