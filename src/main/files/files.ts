import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  FileEntry,
  FileKind,
  FileListing,
  FolderKind,
} from "../../shared/types";
import { ActionError } from "../actions";
import { folderOf, uniqueName } from "../courses";
import type { Store } from "../store";

const READ_ONLY = 0o444;
const WRITABLE = 0o666;

export type FileDeps = {
  store: Store;
  defaultRoot: string;
  trashItem: (fullPath: string) => Promise<void>;
  /** Electron's shell.openPath: resolves to "" on success, else an error message. */
  openPath: (fullPath: string) => Promise<string>;
  pickFolder: () => Promise<string | null>;
};

const isCourseKind = (kind: FolderKind) => kind === "課程" || kind === "教材";

/** Sets or clears the read-only attribute on a file, or on every file inside a folder. */
async function setReadOnly(target: string, readOnly: boolean): Promise<void> {
  const info = await stat(target);
  if (info.isDirectory()) {
    for (const name of await readdir(target))
      await setReadOnly(path.join(target, name), readOnly);
  } else {
    const isReadOnly = (info.mode & 0o200) === 0;
    if (isReadOnly !== readOnly)
      await chmod(target, readOnly ? READ_ONLY : WRITABLE);
  }
}

/** `講義.pdf` → `講義 (2).pdf` when taken; folders are numbered on their whole name. */
function freeName(name: string, taken: string[], isFolder: boolean): string {
  if (isFolder) return uniqueName(name, taken);
  const { name: base, ext } = path.parse(name);
  const stems = taken
    .filter((t) => path.extname(t).toLowerCase() === ext.toLowerCase())
    .map((t) => t.slice(0, t.length - ext.length));
  return uniqueName(base, stems) + ext;
}

/** File operations on the folders of 課程 and 作業. None of them enters the undo history. */
export function createFiles(deps: FileDeps) {
  const folder = (kind: FolderKind, id: string): string => {
    const dir = folderOf(deps.store.data, deps.defaultRoot, kind, id);
    if (dir) return dir;
    throw new ActionError(
      isCourseKind(kind) ? "找不到這個課程" : "找不到這個作業",
    );
  };

  const existingFolder = (kind: FolderKind, id: string): string => {
    const dir = folder(kind, id);
    if (!existsSync(dir)) throw new ActionError("找不到資料夾");
    return dir;
  };

  /** A file directly inside the folder; anything else is refused. */
  const fileIn = (kind: FileKind, id: string, name: string): string => {
    const dir = folder(kind, id);
    const plain =
      name !== "" &&
      name !== "." &&
      name !== ".." &&
      !/[\\/]/.test(name) &&
      path.basename(name) === name;
    const target = path.join(dir, name);
    if (!plain || !existsSync(target)) throw new ActionError("找不到這個檔案");
    return target;
  };

  return {
    async listFiles(kind: FileKind, id: string): Promise<FileListing> {
      const dir = folder(kind, id);
      if (!existsSync(dir)) return { folder: dir, missing: true, files: [] };
      const files: FileEntry[] = [];
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (kind === "教材" && entry.isFile()) await setReadOnly(full, true);
        const info = await stat(full);
        files.push({
          name: entry.name,
          isFolder: entry.isDirectory(),
          size: info.size,
          modified: info.mtime.toISOString(),
        });
      }
      files.sort(
        (a, b) =>
          Number(b.isFolder) - Number(a.isFolder) ||
          a.name.localeCompare(b.name, "zh-Hant-TW"),
      );
      return { folder: dir, missing: false, files };
    },

    /** Copies files or folders in; the originals stay. Returns the names given. */
    async addFiles(
      kind: FileKind,
      id: string,
      sources: string[],
    ): Promise<string[]> {
      const dir = existingFolder(kind, id);
      const added: string[] = [];
      for (const source of sources) {
        const isFolder = (await stat(source)).isDirectory();
        const name = freeName(
          path.basename(source),
          await readdir(dir),
          isFolder,
        );
        const target = path.join(dir, name);
        await cp(source, target, {
          recursive: true,
          force: false,
          errorOnExist: true,
        });
        if (kind === "教材") await setReadOnly(target, true);
        added.push(name);
      }
      return added;
    },

    /** Sends a file to the Recycle Bin, clearing read-only first so Windows does not ask. */
    async trashFile(kind: FileKind, id: string, name: string): Promise<void> {
      const target = fileIn(kind, id, name);
      await setReadOnly(target, false);
      await deps.trashItem(target);
    },

    async openFile(kind: FileKind, id: string, name: string): Promise<void> {
      const error = await deps.openPath(fileIn(kind, id, name));
      if (error) throw new ActionError("無法開啟這個檔案");
    },

    async openFolder(kind: FolderKind, id: string): Promise<void> {
      const error = await deps.openPath(existingFolder(kind, id));
      if (error) throw new ActionError("無法開啟這個資料夾");
    },

    /** Recreates a 課程 or 作業 folder with its subfolders (重新建立). */
    async ensureFolder(kind: "課程" | "作業", id: string): Promise<void> {
      const dir = folder(kind, id);
      const subs = kind === "課程" ? ["教材"] : ["附件", "產出"];
      for (const sub of subs)
        await mkdir(path.join(dir, sub), { recursive: true });
    },

    pickFolder(): Promise<string | null> {
      return deps.pickFolder();
    },
  };
}

export type Files = ReturnType<typeof createFiles>;
