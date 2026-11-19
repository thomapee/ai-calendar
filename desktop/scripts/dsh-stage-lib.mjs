// Path-length helpers for stage-dsh.mjs (plain ESM so node runs them directly).
import { readdirSync } from "node:fs";
import path from "node:path";

/** Windows MAX_PATH minus the terminating NUL. */
export const MAX_PATH_LENGTH = 259;

/** Worst-case install root: a 20-character user name and the install folder (docs/architecture.md, Desktop shell). */
export const PATH_BUDGET_INSTALL_ROOT = path.win32.join(
  "C:\\Users",
  "u".repeat(20),
  "AppData",
  "Local",
  "Programs",
  "ai-calendar",
  "resources",
  "dsh",
);

/** Longest path under dir, relative to it; lengths are JS string lengths. */
export function longestRelativePath(dir) {
  let best = { path: "", length: 0 };
  const walk = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const childRel = rel ? path.join(rel, e.name) : e.name;
      if (childRel.length > best.length) {
        best = { path: childRel, length: childRel.length };
      }
      if (e.isDirectory()) walk(path.join(abs, e.name), childRel);
    }
  };
  walk(dir, "");
  return best;
}

/** An error message when installRoot + separator + longest exceeds the limit, else null. */
export function checkPathBudget(installRoot, longest) {
  const total = installRoot.length + 1 + longest.length;
  if (total <= MAX_PATH_LENGTH) return null;
  return `Path budget exceeded: ${total} > ${MAX_PATH_LENGTH} characters for ${path.join(installRoot, longest.path)}`;
}
