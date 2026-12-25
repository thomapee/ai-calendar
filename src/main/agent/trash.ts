import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { TRASH } from "./powershell";

/** How long what the AI deleted stays in 垃圾桶, and what 還原檔案 needs is kept. */
const KEEP_DAYS = 30;

/** The time a batch folder's name (`yyyy-MM-dd HHmmss`, local time) stands for, or null. */
function batchTime(name: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2})(\d{2})$/.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return new Date(y, mo - 1, d, h, mi, s);
}

/**
 * Removes the batches in the 工作資料夾's 垃圾桶 older than 30 days: each AI command that
 * deletes files moves them into a folder named for its time. Other folders are the student's.
 */
export async function cleanTrash(root: string, now: Date): Promise<void> {
  const trash = path.join(root, TRASH);
  const entries = await readdir(trash, { withFileTypes: true }).catch(() => []);
  const cutoff = now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const entry of entries) {
    const time = entry.isDirectory() ? batchTime(entry.name) : null;
    if (time && time.getTime() < cutoff)
      await remove(path.join(trash, entry.name));
  }
}

/** One that cannot be removed (a file in it is open) stays for the next time, and holds up no other. */
async function remove(folder: string): Promise<void> {
  try {
    await rm(folder, { recursive: true, force: true });
  } catch (err) {
    console.error("Could not remove:", folder, err);
  }
}

/** Removes the file copies of conversations whose files the AI last changed over 30 days ago. */
export async function cleanCheckpoints(dir: string, now: Date): Promise<void> {
  const cutoff = now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const name of await readdir(dir).catch(() => [])) {
    const folder = path.join(dir, name);
    // Written at every change of the conversation's files.
    const info = await stat(path.join(folder, "manifest.json")).catch(
      () => null,
    );
    if (info && info.mtimeMs < cutoff) await remove(folder);
  }
}
