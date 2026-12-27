import { UPLOADS_URL } from "./media.ts";

/**
 * The smaller copies of a site's photos. A published page names them in `srcset`, and the
 * browser loads the one that fits the screen. They are made from the file in
 * `public/uploads` when they are asked for (or by a build), and are never part of the repo.
 */

export const IMAGE_PATH = "/_img/";
/** About how wide a copy is. The full width, or the last of these, is always one of them. */
export const IMAGE_WIDTHS = [480, 960, 1440, 1920, 2560] as const;

/** An uploaded photo as the page has to lay it out, whichever copy is loaded. */
export interface SiteImage {
  width: number;
  height: number;
}

/** How much wider than planned a copy may be, to keep the shape of the image. */
const SLACK = 40;

/**
 * The width near `target` at which the height is closest to a whole number of pixels. A copy
 * that is half a pixel too tall would move what comes after it.
 */
function trueWidth({ width, height }: SiteImage, target: number): number {
  const off = (each: number) => {
    const exact = (each * height) / width;
    return Math.abs(Math.round(exact) - exact) / exact;
  };
  let best = target;
  for (let each = target; each <= target + SLACK && each < width; each++)
    if (off(each) < off(best) - 1e-9) best = each;
  return best;
}

/** The copies there are of an image. None when it is small enough as it is. */
export function imageWidths(image: SiteImage): number[] {
  const { width } = image;
  if (width <= IMAGE_WIDTHS[0]) return [];
  const largest = IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1]!;
  const smaller = IMAGE_WIDTHS.filter((each) => each + SLACK < width);
  const out = smaller.map((each) => trueWidth(image, each));
  return width <= largest + SLACK ? [...out, width] : out;
}

/** Where a copy of `/uploads/dog.jpg` is: `/_img/960/dog.jpg.webp`. */
export const imageCopy = (url: string, width: number): string =>
  `${IMAGE_PATH}${width}/${url.slice(UPLOADS_URL.length)}.webp`;

/** The file name and width an address stands for, whether or not there is such an image. */
export function readImageCopy(path: string): { name: string; width: number } | undefined {
  const match = /^\/_img\/([1-9][0-9]{0,4})\/([a-z0-9][a-z0-9._-]*)\.webp$/.exec(path);
  return match ? { width: Number(match[1]), name: match[2]! } : undefined;
}
