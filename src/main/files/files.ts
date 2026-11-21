import { existsSync } from "node:fs";
import { chmod, cp, lstat, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { idSchema } from "../../shared/schema";
import type {
  FileEntry,
  FileKind,
  FileListing,
  FolderKind,
} from "../../shared/types";
import { ActionError, BAD_INPUT } from "../actions";
import { folderOf, uniqueName } from "../courses";
import type { Store } from "../store";

const READ_ONLY = 0o444;
const WRITABLE = 0o666;

const fileKind = z.enum(["教材", "附件", "產出"]);
const folderKind = z.enum(["課程", "作業", "教材", "附件", "產出"]);
const ownerKind = z.enum(["課程", "作業"]);
const sources = z.array(z.string().min(1));

/** Parses a renderer argument; anything unexpected is 輸入有誤. */
function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new ActionError(BAD_INPUT);
  return r.data;
}

export type FileDeps = {
  store: Store;
  defaultRoot: string;
  trashItem: (fullPath: string) => Promise<void>;
  /** Electron's shell.openPath: resolves to "" on success, else an error message. */
  openPath: (fullPath: string) => Promise<string>;
  /** Resolves once folders have caught up with the latest data change. */
  settled: () => Promise<void>;
};

const isCourseKind = (kind: FolderKind) => kind === "課程" || kind === "教材";

/** Whether `target` is `dir` itself or inside it. */
function inside(dir: string, target: string): boolean {
  const rel = path.relative(dir, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Sets or clears the read-only attribute on a file, or on every file inside a folder. Links are
 * not followed, and an entry Windows refuses is skipped rather than failing the rest.
 */
async function setReadOnly(target: string, readOnly: boolean): Promise<void> {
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
    console.error("Could not change read-only:", target, err);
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

/**
 * File operations on the folders of 課程 and 作業. Every argument is checked, since it comes
 * from the renderer, and no path may leave the folder it names. None of them enters the undo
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

  const existingFolder = async (
    kind: FolderKind,
    id: string,
  ): Promise<string> => {
    const dir = await folder(kind, id);
    if (!existsSync(dir)) throw new ActionError("找不到資料夾");
    return dir;
  };

  /** A file directly inside the folder; anything else is refused. */
  const fileIn = async (
    kind: FileKind,
    id: string,
    name: string,
  ): Promise<string> => {
    check(fileKind, kind);
    check(z.string(), name);
    const dir = await folder(kind, id);
    const target = path.join(dir, name);
    const plain =
      name !== "" &&
      name !== "." &&
      name !== ".." &&
      !/[\\/]/.test(name) &&
      path.dirname(target) === dir;
    if (!plain || !existsSync(target)) throw new ActionError("找不到這個檔案");
    return target;
  };

  return {
    async listFiles(kind: FileKind, id: string): Promise<FileListing> {
      check(fileKind, kind);
      const dir = await folder(kind, id);
      if (!existsSync(dir)) return { folder: dir, missing: true, files: [] };
      const files: FileEntry[] = [];
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        try {
          if (kind === "教材" && entry.isFile()) await setReadOnly(full, true);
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
      return { folder: dir, missing: false, files };
    },

    /** Copies files or folders in; the originals stay. Returns the names given. */
    async addFiles(
      kind: FileKind,
      id: string,
      paths: string[],
    ): Promise<string[]> {
      check(fileKind, kind);
      const list = check(sources, paths);
      const dir = await existingFolder(kind, id);
      const added: string[] = [];
      for (const source of list) {
        const isFolder = (await lstat(source)).isDirectory();
        if (isFolder && inside(path.resolve(source), dir))
          throw new ActionError("不能把資料夾複製到它自己裡面");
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
      const target = await fileIn(kind, id, name);
      await setReadOnly(target, false);
      await deps.trashItem(target);
    },

    async openFile(kind: FileKind, id: string, name: string): Promise<void> {
      const error = await deps.openPath(await fileIn(kind, id, name));
      if (error) throw new ActionError("無法開啟這個檔案");
    },

    async openFolder(kind: FolderKind, id: string): Promise<void> {
      const error = await deps.openPath(await existingFolder(kind, id));
      if (error) throw new ActionError("無法開啟這個資料夾");
    },

    /** Recreates a 課程 or 作業 folder with its subfolders (重新建立). */
    async ensureFolder(kind: "課程" | "作業", id: string): Promise<void> {
      check(ownerKind, kind);
      const dir = await folder(kind, id);
      const subs = kind === "課程" ? ["教材"] : ["附件", "產出"];
      for (const sub of subs)
        await mkdir(path.join(dir, sub), { recursive: true });
    },
  };
}

export type Files = ReturnType<typeof createFiles>;
