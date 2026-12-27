import { MAX_DROPPED_FILE_BYTES, MAX_DROPPED_FILES } from "@pagestead/canvas-protocol";

/**
 * Files dragged in from the desktop. The frame only chooses which of them to hand to the
 * Studio; what a file really is gets decided by the Engine, from its bytes.
 */

/** Whether a drag carries files at all (their names and types are hidden until the drop). */
export function carriesFiles(types: readonly string[] | undefined): boolean {
  return types?.includes("Files") ?? false;
}

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

/** What the browser says of a file: enough to leave out what is plainly not an image. */
export interface FileFacts {
  name: string;
  type: string;
  size: number;
}

/** A browser that does not know the type says "": the name is then the only hint. */
function mayBeImage(file: FileFacts): boolean {
  return file.type === "" ? IMAGE_NAME.test(file.name) : file.type.startsWith("image/");
}

/**
 * The dropped files worth sending, in order, and how many were left out: not images,
 * empty, larger than the bridge carries, or beyond the number one drop may hold.
 */
export function pickImageFiles<F extends FileFacts>(
  files: readonly F[],
): { taken: F[]; skipped: number } {
  const taken = files
    .filter((file) => mayBeImage(file) && file.size > 0 && file.size <= MAX_DROPPED_FILE_BYTES)
    .slice(0, MAX_DROPPED_FILES);
  return { taken, skipped: files.length - taken.length };
}
