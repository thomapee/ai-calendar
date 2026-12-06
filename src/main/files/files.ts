import { existsSync } from "node:fs";
import { lstat, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { runsWhenOpened } from "../../shared/attachments";
import { idSchema } from "../../shared/schema";
import type {
  FileEntry,
  FileKind,
  FileListing,
  FolderKind,
} from "../../shared/types";
import { ActionError, parse as check } from "../actions";
import { folderOf } from "../courses";
import type { Store } from "../store";

const fileKind = z.enum(["教材", "附件", "產出"]);
const folderKind = z.enum(["課程", "作業", "教材", "附件", "產出"]);

export type FileDeps = {
  store: Store;
  defaultRoot: string;
  /** Electron's shell.openPath: resolves to "" on success, else an error message. */
  openPath: (fullPath: string) => Promise<string>;
  /** Shows a file in File Explorer (shell.showItemInFolder). */
  reveal: (fullPath: string) => void;
  /** Resolves once folders have caught up with the latest data change. */
  settled: () => Promise<void>;
};

const isCourseKind = (kind: FolderKind) => kind === "課程" || kind === "教材";

/**
 * File operations on the folders of 課程 and 作業. Every argument is checked, since it comes
 * from the renderer. None of them enters the undo
 * history.
 */
export function createFiles(deps: FileDeps) {
  const folder = async (kind: FolderKind, id: string): Promise<string> => {
    check(folderKind, kind);
    check(idSchema, id);
    await deps.settled();
    const dir = folderOf(deps.store.data, deps.defaultRoot, kind, id);
    if (dir) return dir;
    throw new ActionError(
      isCourseKind(kind) ? "找不到這個課程" : "找不到這個作業",
    );
  };

  /** The folder, made again (empty) when it is gone, e.g. moved or deleted in File Explorer. */
  const existingFolder = async (
    kind: FolderKind,
    id: string,
  ): Promise<string> => {
    const dir = await folder(kind, id);
    await mkdir(dir, { recursive: true });
    return dir;
  };

  return {
    async listFiles(kind: FileKind, id: string): Promise<FileListing> {
      check(fileKind, kind);
      const dir = await existingFolder(kind, id);
      const files: FileEntry[] = [];
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        try {
          const info = await lstat(full);
          files.push({
            name: entry.name,
            isFolder: entry.isDirectory(),
            size: info.size,
            modified: info.mtime.toISOString(),
          });
        } catch (err) {
          // A file Windows will not describe is left out instead of failing the list.
          console.error("Could not read:", full, err);
        }
      }
      files.sort(
        (a, b) =>
          Number(b.isFolder) - Number(a.isFolder) ||
          a.name.localeCompare(b.name, "zh-Hant-TW"),
      );
      return { folder: dir, files };
    },

    /** Opens one file directly inside a course's 教材 folder; any other name is refused. */
    async openMaterial(courseId: string, name: string): Promise<void> {
      check(z.string(), name);
      const dir = await folder("教材", courseId);
      const file = path.join(dir, name);
      const plain =
        name !== "" &&
        name !== "." &&
        name !== ".." &&
        !/[\\/]/.test(name) &&
        path.dirname(file) === dir;
      if (!plain || !existsSync(file)) throw new ActionError("找不到這個檔案");
      // A program is shown in File Explorer, never run from here.
      if (runsWhenOpened(file)) return deps.reveal(file);
      const error = await deps.openPath(file);
      if (error) throw new ActionError("無法開啟這個檔案");
    },

    async openFolder(kind: FolderKind, id: string): Promise<void> {
      const error = await deps.openPath(await existingFolder(kind, id));
      if (error) throw new ActionError("無法開啟這個資料夾");
    },
  };
}

export type Files = ReturnType<typeof createFiles>;
