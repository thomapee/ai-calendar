import { existsSync, readdirSync } from "node:fs";
import { mkdir, readdir, rename, rmdir } from "node:fs/promises";
import path from "node:path";

/** What actions need from the disk: the default 工作資料夾 and the folder names in use. */
export type Disk = {
  defaultRoot: string;
  /** Names of the entries in a folder; [] when it does not exist. */
  entries: (dir: string) => string[];
};

/** No disk: for actions run on data alone, such as in tests. */
export const NO_DISK: Disk = {
  defaultRoot: "",
  entries: () => [],
};

/** A folder cannot take the name `folder`: one with files in it has it. */
export class FolderTaken extends Error {
  constructor(readonly folder: string) {
    super(`Folder exists: ${folder}`);
  }
}

/** The folders in `dir`, itself last, when there is no file in any of them; else null. */
async function emptyFolders(dir: string): Promise<string[] | null> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const inside = entry.isDirectory()
      ? await emptyFolders(path.join(dir, entry.name))
      : null;
    if (!inside) return null;
    out.push(...inside);
  }
  return [...out, dir];
}

/**
 * Makes way for `from` to be renamed to `to`: folders without a file that have the name, such as
 * those 復原 leaves of a new 課程, go. Throws `FolderTaken` when there are files in them.
 */
export async function clearWay(from: string, to: string): Promise<void> {
  if (from.toLowerCase() === to.toLowerCase()) return;
  if (!existsSync(from) || !existsSync(to)) return;
  const empty = await emptyFolders(to).catch(() => null);
  if (!empty) throw new FolderTaken(to);
  for (const dir of empty) await rmdir(dir);
}

/**
 * Renames `from` to `to` when `from` exists and `to` does not, or when they differ only in
 * letter case (Windows sees them as one folder). Returns whether it renamed.
 */
export async function moveFolder(from: string, to: string): Promise<boolean> {
  if (from === to || !existsSync(from)) return false;
  const caseOnly = from.toLowerCase() === to.toLowerCase();
  if (!caseOnly && existsSync(to)) return false;
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
  return true;
}

export function realDisk(defaultRoot: string): Disk {
  return {
    defaultRoot,
    entries: (dir) => {
      try {
        return readdirSync(dir);
      } catch {
        return [];
      }
    },
  };
}
