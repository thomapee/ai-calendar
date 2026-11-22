import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const UNICODE_SPACES = /[  -​  　]/g;

/** What Pi's file tools do to a path argument before resolving it against the cwd. */
function resolveLikePi(target: string, cwd: string): string {
  let p = target.replace(UNICODE_SPACES, " ");
  if (p.startsWith("@")) p = p.slice(1);
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\"))
    p = path.join(os.homedir(), p.slice(1));
  return path.resolve(cwd, p);
}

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

/** Whether `target`, as a file tool would resolve it from `cwd`, is in or is a 教材 folder. */
export function insideMaterials(
  target: string,
  cwd: string,
  materialDirs: readonly string[],
): boolean {
  const file = canonical(resolveLikePi(target, cwd));
  return materialDirs.some((dir) => {
    const d = canonical(dir);
    return (
      file === d || file.startsWith(d.endsWith(path.sep) ? d : d + path.sep)
    );
  });
}

export const MATERIALS_REFUSAL = "教材不能修改";

/** A Pi extension that blocks `write` and `edit` inside any course's 教材 folder. */
export function materialsGuard(
  cwd: () => string,
  materialDirs: () => readonly string[],
): InlineExtension {
  return {
    name: "教材保護",
    factory: (pi) => {
      pi.on("tool_call", (event) => {
        if (event.toolName !== "write" && event.toolName !== "edit") return;
        const target = (event.input as { path?: unknown }).path;
        if (typeof target !== "string") return;
        if (insideMaterials(target, cwd(), materialDirs()))
          return { block: true, reason: MATERIALS_REFUSAL };
      });
    },
  };
}
