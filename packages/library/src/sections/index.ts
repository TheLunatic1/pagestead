import type { LibraryItem } from "../build.ts";
import { BLOG } from "./blog.ts";
import { CONTACT } from "./contact.ts";
import { CTA } from "./cta.ts";
import { FAQ } from "./faq.ts";
import { FEATURE_SECTIONS } from "./features.ts";
import { FOOTERS } from "./footer.ts";
import { GALLERY } from "./gallery.ts";
import { HEADERS } from "./header.ts";
import { HEROES } from "./hero.ts";
import { LOGOS } from "./logos.ts";
import { PRICING } from "./pricing.ts";
import { STAT_SECTIONS } from "./stats.ts";
import { TEAM } from "./team.ts";
import { TESTIMONIALS } from "./testimonials.ts";

/** Every built-in section, in the order of `SECTION_GROUPS`. */
export const SECTIONS: LibraryItem[] = [
  ...HEADERS,
  ...HEROES,
  ...FEATURE_SECTIONS,
  ...LOGOS,
  ...STAT_SECTIONS,
  ...PRICING,
  ...TESTIMONIALS,
  ...TEAM,
  ...GALLERY,
  ...BLOG,
  ...FAQ,
  ...CONTACT,
  ...CTA,
  ...FOOTERS,
];
