import { type ItemMeta, item, type LibraryItem, type Spec } from "../build.ts";
import type { SectionGroup } from "../groups.ts";

/** The made-up company the built-in sections talk about. */
export const BRAND = "Acme";

export function section(
  id: string,
  name: string,
  group: SectionGroup,
  keywords: string[],
  spec: Spec,
): LibraryItem {
  const meta: ItemMeta = { id, name, group, keywords: [group.toLowerCase(), ...keywords] };
  return item("sections", meta, spec);
}
