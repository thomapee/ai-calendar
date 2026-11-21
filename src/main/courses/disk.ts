import { existsSync, readdirSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";

/** What actions need from the disk: the default 工作資料夾, folder names in use, and renames. */
export type Disk = {
  defaultRoot: string;
  /** Names of the entries in a folder; [] when it does not exist. */
  entries: (dir: string) => string[];
  /** Renames a folder; throws when Windows refuses (a file inside is open). */
  move: (from: string, to: string) => Promise<void>;
};

/** No disk: for actions run on data alone, such as in tests. */
export const NO_DISK: Disk = {
  defaultRoot: "",
  entries: () => [],
  move: () => Promise.resolve(),
};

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
    move: async (from, to) => {
      await moveFolder(from, to);
    },
  };
}
