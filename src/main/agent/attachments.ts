import type { ImageContent } from "@earendil-works/pi-ai";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  extensionOf,
  imageMime,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
} from "../../shared/attachments";
import { ActionError } from "../actions";
import { loadPi } from "./pi";

/** The files of a message, each once, in the order given. */
export function uniqueAttachments(files: readonly string[]): string[] {
  const unique = [...new Set(files)];
  if (unique.length > MAX_ATTACHMENTS)
    throw new ActionError(`一則訊息最多附上 ${MAX_ATTACHMENTS} 個檔案`);
  return unique;
}

/**
 * The images the model sees with a message: every attached png, jpeg or webp up to 20 MB, resized
 * the way Pi's `read` tool resizes. Any other file, a larger image and one that cannot be
 * decoded go by path only. A file that is not there is refused.
 */
export async function attachedImages(
  files: readonly string[],
): Promise<ImageContent[]> {
  const { resizeImage } = await loadPi();
  const images: ImageContent[] = [];
  for (const file of files) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile())
      throw new ActionError(`找不到檔案：${path.basename(file)}`);
    const mimeType = imageMime(file);
    if (!mimeType || info.size > MAX_IMAGE_BYTES) continue;
    const resized = await resizeImage(await readFile(file), mimeType);
    if (resized)
      images.push({
        type: "image",
        data: resized.data,
        mimeType: resized.mimeType,
      });
  }
  return images;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Saves pasted data that has no file (a screenshot) as `<dir>\<yyyyMMdd-HHmmss>-<n>.<ext>`, the
 * extension taken from `name` when it is a plain one, else png. Returns the path.
 */
export async function savePasted(
  dir: string,
  bytes: Uint8Array,
  name: string,
  now: Date,
): Promise<string> {
  const given = extensionOf(name);
  const ext = /^[a-z0-9]{1,8}$/.test(given) ? given : "png";
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  await mkdir(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stamp}-${n}.${ext}`);
    try {
      await writeFile(file, bytes, { flag: "wx" });
      return file;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}
