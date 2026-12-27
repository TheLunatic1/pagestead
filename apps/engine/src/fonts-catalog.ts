import { z } from "zod";

/**
 * The families the Engine can download into a site. Only fonts whose licence lets anyone
 * redistribute them (SIL Open Font License 1.1, Apache 2.0) are listed, because a site
 * that installs one ships the files itself.
 *
 * Every row was checked against the Fontsource metadata (`api.fontsource.org/v1/fonts/<id>`)
 * when this list was written: id, family name, category, licence, whether a variable
 * build exists, the static weights, and whether there is an italic. Nothing asks that
 * service at run time; a new family is added here, by hand, after the same check.
 */
export const FontCategory = z.enum(["sans-serif", "serif", "monospace", "display", "handwriting"]);
export type FontCategory = z.infer<typeof FontCategory>;

export const FontLicense = z.enum(["OFL-1.1", "Apache-2.0"]);
export type FontLicense = z.infer<typeof FontLicense>;

export const CatalogEntry = z.object({
  /** The Fontsource id: lowercase words joined by dashes. Part of every stored file name. */
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  family: z.string().min(1),
  category: FontCategory,
  /** One file covers every weight (a `wght` axis) instead of one file per weight. */
  variable: z.boolean(),
  weights: z.array(z.number().int().min(1).max(1000)).min(1),
  italics: z.boolean(),
  license: FontLicense,
});
export type CatalogEntry = z.infer<typeof CatalogEntry>;

/** Where Fontsource takes every family below from. */
export const CATALOG_UPSTREAM = "https://github.com/google/fonts";

const row = (
  id: string,
  family: string,
  category: FontCategory,
  variable: boolean,
  weights: number[],
  italics: boolean,
  license: FontLicense = "OFL-1.1",
): CatalogEntry => ({ id, family, category, variable, weights, italics, license });

const W100_900 = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const W200_900 = W100_900.slice(1);
const W300_900 = W100_900.slice(2);
const W100_700 = W100_900.slice(0, 7);
const W200_800 = W100_900.slice(1, 8);
const W300_700 = W100_900.slice(2, 7);
const W400_700 = W100_900.slice(3, 7);

export const FONT_CATALOG: readonly CatalogEntry[] = [
  row("inter", "Inter", "sans-serif", true, W100_900, true),
  row("roboto", "Roboto", "sans-serif", true, W100_900, true),
  row("open-sans", "Open Sans", "sans-serif", true, [300, 400, 500, 600, 700, 800], true),
  row("lato", "Lato", "sans-serif", false, [100, 300, 400, 700, 900], true),
  row("montserrat", "Montserrat", "sans-serif", true, W100_900, true),
  row("poppins", "Poppins", "sans-serif", false, W100_900, true),
  row("source-sans-3", "Source Sans 3", "sans-serif", true, W200_900, true),
  row("nunito", "Nunito", "sans-serif", true, W200_900, true),
  row("work-sans", "Work Sans", "sans-serif", true, W100_900, true),
  row("dm-sans", "DM Sans", "sans-serif", true, W100_900, true),
  row("manrope", "Manrope", "sans-serif", true, W200_800, false),
  row("space-grotesk", "Space Grotesk", "sans-serif", true, W300_700, false),
  row("ibm-plex-sans", "IBM Plex Sans", "sans-serif", true, W100_700, true),
  row("raleway", "Raleway", "sans-serif", true, W100_900, true),
  row("rubik", "Rubik", "sans-serif", true, W300_900, true),
  row("karla", "Karla", "sans-serif", true, W200_800, true),
  row("outfit", "Outfit", "sans-serif", true, W100_900, false),
  row("plus-jakarta-sans", "Plus Jakarta Sans", "sans-serif", true, W200_800, true),
  row("figtree", "Figtree", "sans-serif", true, W300_900, true),
  row("geist", "Geist", "sans-serif", true, W100_900, true),
  row("bricolage-grotesque", "Bricolage Grotesque", "sans-serif", true, W200_800, false),
  row("oswald", "Oswald", "sans-serif", true, [200, 300, 400, 500, 600, 700], false),
  row("bebas-neue", "Bebas Neue", "sans-serif", false, [400], false),
  row("source-serif-4", "Source Serif 4", "serif", true, W200_900, true),
  row("merriweather", "Merriweather", "serif", true, W300_900, true),
  row("playfair-display", "Playfair Display", "serif", true, [400, 500, 600, 700, 800, 900], true),
  row("lora", "Lora", "serif", true, W400_700, true),
  row("dm-serif-display", "DM Serif Display", "serif", false, [400], true),
  row("ibm-plex-serif", "IBM Plex Serif", "serif", false, W100_700, true),
  row("roboto-slab", "Roboto Slab", "serif", true, W100_900, false, "Apache-2.0"),
  row("libre-baskerville", "Libre Baskerville", "serif", true, W400_700, true),
  row("crimson-pro", "Crimson Pro", "serif", true, W200_900, true),
  row("fraunces", "Fraunces", "serif", true, W100_900, true),
  row("ibm-plex-mono", "IBM Plex Mono", "monospace", false, W100_700, true),
  row("jetbrains-mono", "JetBrains Mono", "monospace", true, [...W100_700, 800], true),
  row("fira-code", "Fira Code", "monospace", true, W300_700, false),
  row("roboto-mono", "Roboto Mono", "monospace", true, W100_700, true),
  row("abril-fatface", "Abril Fatface", "display", false, [400], false),
  row("caveat", "Caveat", "handwriting", true, W400_700, false),
  row("pacifico", "Pacifico", "handwriting", false, [400], false),
];
