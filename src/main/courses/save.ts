import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { constants, copyFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { uniqueName } from "./names";
import { setReadOnly } from "./read-only";

function freeFileName(name: string, taken: string[]): string {
  const { name: base, ext } = path.parse(name);
  const stems = taken
    .filter((t) => path.extname(t).toLowerCase() === ext.toLowerCase())
    .map((t) => t.slice(0, t.length - ext.length));
  return uniqueName(base, stems) + ext;
}

const folderTurns = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` after every earlier call for the same folder has finished, so picking a free name
 * and copying into it is never interleaved between two downloads.
 */
function inFolderTurn<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(dir).toLowerCase();
  const next = (folderTurns.get(key) ?? Promise.resolve()).then(fn, fn);
  const settled = next.catch(() => undefined);
  folderTurns.set(key, settled);
  void settled.then(() => {
    if (folderTurns.get(key) === settled) folderTurns.delete(key);
  });
  return next;
}

/**
 * Writes a downloaded file into `dir` as `name`: first to a temporary file, so a download cut
 * short leaves nothing, then copied in under a free name (`name (2)`…), or over a file of that
 * name with `replace` (a newer version; an older read-only 教材 is unlocked first). `readOnly`
 * marks the saved file read-only; `watch` sees the stream just before it flows (to count or
 * stop it). Throws what the stream or the disk threw.
 */
export async function saveStream(
  body: ReadableStream<Uint8Array>,
  dir: string,
  name: string,
  {
    readOnly = false,
    replace = false,
    signal,
    watch,
  }: {
    readOnly?: boolean;
    replace?: boolean;
    signal?: AbortSignal;
    watch?: (stream: Readable) => void;
  },
): Promise<{ path: string; name: string }> {
  await mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.download-${randomUUID()}.tmp`);
  let finalName = name;
  let destPath = path.join(dir, name);
  try {
    const stream = Readable.fromWeb(body);
    watch?.(stream);
    await pipeline(stream, createWriteStream(tempPath), { signal });
    await inFolderTurn(dir, async () => {
      if (replace) {
        await setReadOnly(destPath, false).catch(() => undefined);
        await copyFile(tempPath, destPath);
        return;
      }
      // Copy without overwriting: a free-looking name can still reach an existing file
      // through its Windows 8.3 short name (HOMEWO~1.PDF), which readdir does not list.
      const taken = await readdir(dir);
      for (;;) {
        finalName = freeFileName(name, taken);
        destPath = path.join(dir, finalName);
        try {
          await copyFile(tempPath, destPath, constants.COPYFILE_EXCL);
          break;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
          taken.push(finalName);
        }
      }
    });
    if (readOnly) await setReadOnly(destPath, true);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
  return { path: destPath, name: finalName };
}
