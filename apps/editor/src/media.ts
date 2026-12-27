import type { DropTarget } from "@pagestead/canvas-protocol";
import type { BatchStep } from "@pagestead/commands";
import { children } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { ApiError, engineSite } from "./engine.ts";
import { t } from "./i18n.ts";

/** An image the Engine stored in the site's `public/uploads`. */
export interface UploadedImage {
  name: string;
  /** Site-relative, ready for `src`. */
  url: string;
  type: string;
  bytes: number;
}

/** What the file picker offers. The Engine decides by the bytes, whatever was picked. */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml";

/**
 * Send an image to the Engine, which checks it by its bytes, sanitizes an SVG and stores
 * it under a name of its own making. Throws an `ApiError` with a message fit to show.
 */
export async function uploadImage(name: string, body: Blob | ArrayBuffer): Promise<UploadedImage> {
  const site = engineSite();
  if (site === null) throw new ApiError("no_engine", t("canvas.upload.noEngine"));
  let response: Response;
  try {
    response = await fetch(
      `/_api/media/upload?name=${encodeURIComponent(name)}&site=${encodeURIComponent(site)}`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/octet-stream" },
        body,
      },
    );
  } catch {
    throw new ApiError("offline", t("error.offline"));
  }
  const data = (await response.json().catch(() => undefined)) as
    | { file?: UploadedImage; error?: { code?: string; message?: string } }
    | undefined;
  if (!response.ok || !data?.file)
    throw new ApiError(
      data?.error?.code ?? `http_${response.status}`,
      data?.error?.message ?? t("error.http", { status: response.status }),
      response.status,
    );
  return data.file;
}

/** Never wider than what holds it, and in proportion: a photo is larger than a page. */
const DROPPED_IMAGE_STYLES = { "max-width": "100%", height: "auto" };

/**
 * The steps that put uploaded images on the page at `target`, one after the other. The
 * upload took a moment, so the place is checked against the document as it is now.
 */
export function imageSteps(
  doc: Document,
  images: readonly Pick<UploadedImage, "url">[],
  target: DropTarget | undefined,
  placement?: Readonly<Record<string, string>>,
): BatchStep[] {
  if (!target || !doc.nodes[target.parentId]) return [];
  const index = Math.min(target.index, children(doc, target.parentId).length);
  return images.map((image, i) => ({
    name: "node.insert",
    input: {
      parentId: target.parentId,
      index: index + i,
      node: {
        tag: "img",
        // Empty, not missing: decorative until the person says what the picture shows.
        props: { src: image.url, alt: "" },
        styles: { ...DROPPED_IMAGE_STYLES, ...placement },
      },
    },
  }));
}
