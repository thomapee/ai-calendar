import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import type { Pi } from "./pi";

/**
 * The real path of the deepest part that exists, plus the rest, in lower case: two spellings of
 * one place (case, 8.3 short names, junctions) compare equal.
 */
function canonical(p: string): string {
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
 * Pi's `write` and `edit` tools with file operations that refuse any 教材 folder. The check
 * runs on the absolute path Pi has already resolved (`/c/…`, `file:///…`, `~`, relative), so
 * no path spelling gets around it. They replace the built-in tools of the same names. Each write
 * of a file goes through `track` (the file checkpoints).
 */
export function guardedFileTools(
  pi: Pi,
  cwd: string,
  materialDirs: () => readonly string[],
  track: (file: string, write: () => Promise<void>) => Promise<void> = (
    _file,
    write,
  ) => write(),
): ToolDefinition[] {
  const allowed = (p: string) => {
    if (insideAny(p, materialDirs())) throw new Error(MATERIALS_REFUSAL);
  };
  const write = pi.createWriteToolDefinition(cwd, {
    operations: {
      writeFile: async (p, content) => {
        allowed(p);
        await track(p, () => writeFile(p, content, "utf-8"));
      },
      mkdir: async (dir) => {
        allowed(dir);
        await mkdir(dir, { recursive: true });
      },
    },
  });
  const edit = pi.createEditToolDefinition(cwd, {
    operations: {
      readFile: (p) => readFile(p),
      writeFile: async (p, content) => {
        allowed(p);
        await track(p, () => writeFile(p, content, "utf-8"));
      },
      access: async (p) => {
        allowed(p);
        await access(p, constants.R_OK | constants.W_OK);
      },
    },
  });
  return [write, edit] as ToolDefinition[];
}
