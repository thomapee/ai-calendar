import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import {
  access,
  mkdir,
  open,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import type { Pi } from "./pi";

/**
 * The real path of the deepest part that exists, plus the rest, in lower case: two spellings of
 * one place (case, 8.3 short names, junctions) compare equal.
 */
function canonical(p: string): string {
  // Never touched: resolving a network path would connect to that host as the student.
  if (isNetworkPath(p)) return p.toLowerCase();
  let head = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      head = realpathSync.native(head);
      break;
    } catch {
      const parent = path.dirname(head);
      if (parent === head) break;
      rest.unshift(path.basename(head));
      head = parent;
    }
  }
  return path.join(head, ...rest).toLowerCase();
}

/**
 * A path that would reach another computer or a device (`\\host\share`, `//host`,
 * `\\?\UNC\…`, `\\.\…`, `file://host/…`): refused before any file system call, which would
 * otherwise send the student's Windows credentials to that host.
 */
export function isNetworkPath(p: string): boolean {
  return /^\s*([\\/]{2}|file:\/\/(?!\/))/i.test(p);
}

/** Whether the absolute path `target` is one of `dirs` or inside one (by real path, any case). */
export function insideAny(target: string, dirs: readonly string[]): boolean {
  const file = canonical(target);
  return dirs.some((dir) => {
    const d = canonical(dir);
    return (
      file === d || file.startsWith(d.endsWith(path.sep) ? d : d + path.sep)
    );
  });
}

export const MATERIALS_REFUSAL = "教材不能修改";

/**
 * The app's own folder (userData: keys, the TronClass account, cookies, data, conversations),
 * which the AI's tools never read or write, but for `except` inside it (pasted attachments).
 */
export type PrivateArea = { dir: string; except: readonly string[] };

export const PRIVATE_REFUSAL = "這是 AI日曆 自己的資料，不能讀寫";

/** Whether the absolute path `target` is in the app's own folder and not in an exception. */
export function isPrivate(target: string, area: PrivateArea): boolean {
  return insideAny(target, [area.dir]) && !insideAny(target, area.except);
}

export const OUTSIDE_REFUSAL = "只能讀寫工作資料夾裡的檔案";

/**
 * Where the AI's file tools reach: they read in `read` (the 工作資料夾, pasted attachments, the
 * bundled skills) and write in `write` (the 工作資料夾), and never touch the app's own folder,
 * should the 工作資料夾 hold it.
 */
export type Reach = {
  read: readonly string[];
  write: readonly string[];
  privateArea: PrivateArea;
};

/** Why a tool may not read the absolute path `target`, or null when it may. */
export function readRefusal(target: string, reach: Reach): string | null {
  if (isNetworkPath(target)) return OUTSIDE_REFUSAL;
  if (isPrivate(target, reach.privateArea)) return PRIVATE_REFUSAL;
  return insideAny(target, reach.read) ? null : OUTSIDE_REFUSAL;
}

/** Why a tool may not write the absolute path `target`, or null when it may. */
export function writeRefusal(target: string, reach: Reach): string | null {
  if (isNetworkPath(target)) return OUTSIDE_REFUSAL;
  if (isPrivate(target, reach.privateArea)) return PRIVATE_REFUSAL;
  return insideAny(target, reach.write) ? null : OUTSIDE_REFUSAL;
}

/**
 * A local file's bytes in chunks, as Pi's own read tool streams them: a regular file up to its
 * size when opened, so a growing file still ends.
 */
async function* fileChunks(file: string): AsyncIterable<Uint8Array> {
  const handle = await open(file, "r");
  try {
    const info = await handle.stat();
    const end = info.isFile() && info.size > 0 ? info.size - 1 : undefined;
    yield* handle.createReadStream({ end, autoClose: false });
  } finally {
    await handle.close();
  }
}

export type FileGuard = {
  /** Where the tools may read and write. */
  reach: Reach;
  /** Every course's 教材 folder, absolute: write and edit refuse them. */
  materialDirs: () => readonly string[];
  /** Runs each write of a file (the file checkpoints). */
  track?: (file: string, write: () => Promise<void>) => Promise<void>;
};

/**
 * Pi's `read`, `ls`, `write` and `edit` tools with file operations that stay within `reach`, and
 * for writes out of any 教材 folder. The check runs on the absolute path Pi has already resolved
 * (`/c/…`, `file:///…`, `~`, relative), so no path spelling gets around it. They replace the
 * built-in tools of the same names; write and edit run one at a time, like the app's tools.
 */
export function guardedFileTools(
  pi: Pi,
  cwd: string,
  guard: FileGuard,
): ToolDefinition[] {
  const track = guard.track ?? ((_file, write) => write());
  const readable = (p: string) => {
    const why = readRefusal(p, guard.reach);
    if (why) throw new Error(why);
  };
  const writable = (p: string) => {
    const why = writeRefusal(p, guard.reach);
    if (why) throw new Error(why);
    if (insideAny(p, guard.materialDirs())) throw new Error(MATERIALS_REFUSAL);
  };
  const read = pi.createReadToolDefinition(cwd, {
    operations: {
      access: async (p) => {
        readable(p);
        await access(p, constants.R_OK);
      },
      readFile: async (p) => {
        readable(p);
        return readFile(p);
      },
      createReadStream: (p) => {
        readable(p);
        return fileChunks(p);
      },
      detectImageMimeType: (p) => pi.detectSupportedImageMimeTypeFromFile(p),
    },
  });
  const ls = pi.createLsToolDefinition(cwd, {
    operations: {
      exists: async (p) => {
        readable(p);
        return access(p).then(
          () => true,
          () => false,
        );
      },
      stat: (p) => stat(p),
      readdir: async (p) => {
        readable(p);
        return readdir(p);
      },
    },
  });
  const write = pi.createWriteToolDefinition(cwd, {
    operations: {
      writeFile: async (p, content) => {
        writable(p);
        await track(p, () => writeFile(p, content, "utf-8"));
      },
      mkdir: async (dir) => {
        writable(dir);
        await mkdir(dir, { recursive: true });
      },
    },
  });
  const edit = pi.createEditToolDefinition(cwd, {
    operations: {
      readFile: async (p) => {
        readable(p);
        return readFile(p);
      },
      writeFile: async (p, content) => {
        writable(p);
        await track(p, () => writeFile(p, content, "utf-8"));
      },
      access: async (p) => {
        writable(p);
        await access(p, constants.R_OK | constants.W_OK);
      },
    },
  });
  // Pi looks at the path before our operations run, so a network path is refused first.
  const local = <T extends { execute: (...a: never[]) => unknown }>(
    tool: T,
  ): T => ({
    ...tool,
    execute: (id: string, params: { path?: unknown }, ...rest: never[]) => {
      if (typeof params?.path === "string" && isNetworkPath(params.path))
        throw new Error(OUTSIDE_REFUSAL);
      return (tool.execute as (...a: unknown[]) => unknown)(
        id,
        params,
        ...rest,
      );
    },
  });
  return [
    local(read),
    local(ls),
    { ...local(write), executionMode: "sequential" },
    { ...local(edit), executionMode: "sequential" },
  ] as ToolDefinition[];
}
