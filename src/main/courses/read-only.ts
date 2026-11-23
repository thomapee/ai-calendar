import { chmod, lstat, readdir } from "node:fs/promises";
import path from "node:path";

const READ_ONLY = 0o444;
const WRITABLE = 0o666;

/**
 * Sets or clears the read-only attribute on a file, or on every file inside a folder. Links are
 * not followed, a missing target is ignored, and an entry Windows refuses is logged and skipped
 * rather than failing the rest.
 */
export async function setReadOnly(
  target: string,
  readOnly: boolean,
): Promise<void> {
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) return;
    if (info.isDirectory()) {
      for (const name of await readdir(target))
        await setReadOnly(path.join(target, name), readOnly);
      return;
    }
    const isReadOnly = (info.mode & 0o200) === 0;
    if (isReadOnly !== readOnly)
      await chmod(target, readOnly ? READ_ONLY : WRITABLE);
  } catch (err) {
    // A folder that is not there yet has nothing to lock.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    console.error("Could not change read-only:", target, err);
  }
}
