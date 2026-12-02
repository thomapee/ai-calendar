import type { ImageContent } from "@earendil-works/pi-ai";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  extensionOf,
  imageMime,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
} from "../../shared/attachments";
import { fileStamp } from "../../shared/calendar";
import { ActionError } from "../actions";
import { insideAny } from "./guard";
import { loadPi } from "./pi";

/** The files of a message, each once, in the order given. */
export function uniqueAttachments(files: readonly string[]): string[] {
  const unique = [...new Set(files)];
  if (unique.length > MAX_ATTACHMENTS)
    throw new ActionError(`一則訊息最多附上 ${MAX_ATTACHMENTS} 個檔案`);
  return unique;
}

/** Each inline image is at most this long and wide, in pixels. */
const MAX_SIDE = 2048;
/** Each inline image is at most this much base64. */
const MAX_IMAGE_BASE64 = 1024 * 1024;
/** All the inline images of one message together are at most this much base64. */
const MAX_TOTAL_BASE64 = 8 * 1024 * 1024;

/** One image for the model: resized to at most 2048 px and 1 MB of base64, or null if it cannot be decoded. */
export async function resizedImage(
  bytes: Buffer,
  mimeType: string,
): Promise<ImageContent | null> {
  const { resizeImage } = await loadPi();
  const resized = await resizeImage(bytes, mimeType, {
    maxWidth: MAX_SIDE,
    maxHeight: MAX_SIDE,
    maxBytes: MAX_IMAGE_BASE64,
  });
  return resized
    ? { type: "image", data: resized.data, mimeType: resized.mimeType }
    : null;
}

/**
 * The images the model sees with a message: every attached png, jpeg or webp up to 20 MB, resized
 * with Pi's `resizeImage` to at most 2048 px and 1 MB each. When the images of a message would
 * pass `totalBytes` (8 MB), those that no longer fit go by path only, as do any other file, a
 * larger image and one that cannot be decoded. A file that is not there is refused.
 */
export async function attachedImages(
  files: readonly string[],
  { totalBytes = MAX_TOTAL_BASE64 }: { totalBytes?: number } = {},
): Promise<ImageContent[]> {
  const images: ImageContent[] = [];
  let total = 0;
  let full = false;
  for (const file of files) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile())
      throw new ActionError(`找不到檔案：${path.basename(file)}`);
    const mimeType = imageMime(file);
    if (!mimeType || info.size > MAX_IMAGE_BYTES || full) continue;
    const resized = await resizedImage(await readFile(file), mimeType);
    if (!resized) continue;
    if (total + resized.data.length > totalBytes) full = true;
    else {
      total += resized.data.length;
      images.push(resized);
    }
  }
  return images;
}

/** Files that would run, not open, when double-clicked; they are shown in Explorer instead. */
const RUNS_WHEN_OPENED = new Set(
  "exe bat cmd com msi ps1 vbs vbe js jse wsf wsh hta lnk py pyw scr reg jar".split(
    " ",
  ),
);

export const runsWhenOpened = (file: string): boolean =>
  RUNS_WHEN_OPENED.has(extensionOf(file));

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
  const stamp = fileStamp(now);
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

/** A file from outside the AI's reach is copied for a message only up to this size. */
export const MAX_COPIED_BYTES = 100 * 1024 * 1024;

/**
 * The path the AI reads an attached file at: the file itself when it is in one of `readable`,
 * else a copy at `<dir>\<uuid>\<its name>`, so the name the student sees stays the same.
 */
export async function readableAttachment(
  file: string,
  readable: readonly string[],
  dir: string,
): Promise<string> {
  if (insideAny(file, readable)) return file;
  const name = path.basename(file);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new ActionError(`找不到檔案：${name}`);
  if (info.size > MAX_COPIED_BYTES)
    throw new ActionError(`${name} 太大，請先放進工作資料夾再附上`);
  const copy = path.join(dir, randomUUID(), name);
  await mkdir(path.dirname(copy), { recursive: true });
  await copyFile(file, copy);
  return copy;
}
