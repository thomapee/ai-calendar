import fs from "node:fs";
import path from "node:path";

/** The student's agent workspace, under Documents. */
export const WORKSPACE_NAME = "學習排程工作區";
/** dsh's project-root marker for the workspace (overlay `projectRootMarkers`). */
export const WORKSPACE_MARKER = ".planner-workspace";

/** Creates `<documentsDir>\學習排程工作區` and its marker if missing; returns its native real path. */
export function ensureWorkspace(documentsDir: string): string {
  const dir = path.join(documentsDir, WORKSPACE_NAME);
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(path.join(dir, WORKSPACE_MARKER), "", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return fs.realpathSync.native(dir);
}

/** Whether `child` is `parent` or under it (Windows paths, case-insensitive). */
export function isInside(child: string, parent: string): boolean {
  const rel = path.win32.relative(
    path.win32.resolve(parent),
    path.win32.resolve(child),
  );
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith("..\\") && !path.win32.isAbsolute(rel))
  );
}
