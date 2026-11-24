/** What the AI message box accepts as attachments; shared by the box and the main process. */

/** At most this many attachments go with one message. */
export const MAX_ATTACHMENTS = 10;

/** An image larger than this is sent by path only, never inline. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Pasted data without a path (a screenshot) is saved by main; this is the largest accepted. */
export const MAX_PASTED_BYTES = 50 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** The extension of a file name, lower case and without the dot ("" when it has none). */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** The image type the model can be shown inline (png, jpeg, webp), or null for any other file. */
export function imageMime(name: string): string | null {
  return IMAGE_TYPES[extensionOf(name)] ?? null;
}
