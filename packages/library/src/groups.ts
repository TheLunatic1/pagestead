/** Add-panel categories of the built-in elements, in display order. Every element's `group` is one of these. */
export const ELEMENT_GROUPS = [
  "Layout",
  "Text",
  "Buttons",
  "Media",
  "Forms",
  "Navigation",
  "Interactive",
  "Members",
  "Store",
  "Embeds",
] as const;

/** Categories of the built-in sections, in the order a page usually uses them. */
export const SECTION_GROUPS = [
  "Header",
  "Hero",
  "Features",
  "Logos",
  "Stats",
  "Pricing",
  "Testimonials",
  "Team",
  "Gallery",
  "Blog",
  "FAQ",
  "Contact",
  "Call to action",
  "Footer",
] as const;

export type ElementGroup = (typeof ELEMENT_GROUPS)[number];
export type SectionGroup = (typeof SECTION_GROUPS)[number];
