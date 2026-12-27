import { imageCopy, imageWidths, type SiteImage, UPLOADS_URL } from "@pagestead/doc";
import type { Document, Node } from "@pagestead/schema";

/** On a published page: the site's photos that come in several sizes, by address. */
export type ImageMap = ReadonlyMap<string, SiteImage>;

export interface ImageSource {
  srcSet: string;
  media?: string;
}

export interface PageImages {
  /** The `<source>`s an image is offered with, or nothing when there are no copies of it. */
  sources(src: unknown, node?: Node): ImageSource[] | undefined;
  /** The same for the images inside rich text, which is HTML by now. */
  inHtml(html: string): string;
}

const PX = /^(\d+(?:\.\d+)?)px$/;
/** Selectors that see an element between an image and what it is in, although it has no box. */
const STRUCTURAL = /[>+~]|:(?:first|last|nth|only|empty)/;

const px = (value: number) => `${Math.floor(value * 100) / 100}px`;

/** When an image drawn as wide as the screen needs no more than `width` pixels. */
const fits = (width: number): string =>
  // Beyond two pixels to a point nobody sees the difference, and phones have three.
  [
    `(max-width: ${px(width / 2)})`,
    `(max-width: ${px(width / 1.5)}) and (max-resolution: 1.5dppx)`,
    `(max-width: ${px(width)}) and (max-resolution: 1dppx)`,
  ].join(", ");

/**
 * A copy has to take the place of the photo itself, which is what the canvas shows. With
 * widths in `srcset` it would not: the browser then lays the image out by `sizes`, and an
 * image with no width of its own, or one that decides how wide a column is, would move
 * things. So each copy is given as what it is, the same picture with fewer pixels to the
 * point (`0.2x`): its natural size is the original's. Which one is loaded follows from the
 * screen, or from the width the image is given in pixels.
 */
export function pageImages(doc: Document, pageId: string, known: ImageMap): PageImages | undefined {
  if (known.size === 0) return undefined;
  const custom = [
    ...Object.values(doc.site.site?.customCss ?? {}),
    doc.pages[pageId]?.meta["cms:css"],
  ];
  if (custom.some((css) => typeof css === "string" && STRUCTURAL.test(css))) return undefined;

  let widths: Map<string, string[]> | undefined;
  const widthsOf = (id: string): string[] => {
    if (!widths) {
      widths = new Map();
      for (const { sourceId, property, value } of Object.values(doc.styles))
        if (property === "width") widths.set(sourceId, [...(widths.get(sourceId) ?? []), value]);
    }
    return widths.get(id) ?? [];
  };
  /** How wide the image is at most, when that is said in pixels everywhere it is said. */
  const fixedWidth = (node: Node | undefined): number | undefined => {
    if (!node) return undefined;
    const all = [node.id, ...node.classes].flatMap(widthsOf).map((value) => PX.exec(value.trim()));
    if (all.length === 0 || all.includes(null)) return undefined;
    return Math.max(...all.map((match) => Number(match![1])));
  };

  const sources: PageImages["sources"] = (src, node) => {
    if (typeof src !== "string" || !src.startsWith(UPLOADS_URL)) return undefined;
    const image = known.get(src);
    const all = image ? imageWidths(image) : [];
    const largest = all.at(-1);
    if (!image || largest === undefined) return undefined;
    const one = (width: number, media?: string): ImageSource => ({
      srcSet: `${imageCopy(src, width)} ${Number((width / image.width).toFixed(6))}x`,
      media,
    });
    const fixed = fixedWidth(node);
    if (fixed !== undefined) {
      const enough = (pixels: number) => all.find((width) => width >= pixels) ?? largest;
      const [normal, sharp] = [enough(fixed), enough(fixed * 2)];
      return normal === sharp ? [one(sharp)] : [one(normal, "(max-resolution: 1dppx)"), one(sharp)];
    }
    return all.map((width) => one(width, width === largest ? undefined : fits(width)));
  };
  return {
    sources,
    inHtml: (html) =>
      html.replace(/<img src="([^"]*)"[^>]*>/g, (tag, src: string) => {
        const found = sources(src);
        if (!found) return tag;
        const inside = found.map(
          ({ srcSet, media }) =>
            `<source hidden type="image/webp" srcset="${srcSet}"${media ? ` media="${media}"` : ""}>`,
        );
        return `<picture style="display:contents">${inside.join("")}${tag}</picture>`;
      }),
  };
}
