import fs from "node:fs";
import path from "node:path";

/** The student's agent workspace, under Documents. */
export const WORKSPACE_NAME = "AI日曆工作區";
/** Creates `<documentsDir>\AI日曆工作區` if missing; returns its native real path. */
export function ensureWorkspace(documentsDir: string): string {
  const dir = path.join(documentsDir, WORKSPACE_NAME);
  if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory())
    throw new Error(`The workspace ${dir} is not a folder.`);
  fs.mkdirSync(dir, { recursive: true });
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

/**
 * Why the workspace cannot be used with these protected folders (userData, and the agent's own
 * code and config from `geminiPaths().codeDirs`), or null. Both directions are refused: a
 * workspace inside one, and one that contains one (e.g. a junction to the user folder),
 * because workspace writes run without asking. Pass
 * native real paths.
 */
export function workspaceLayoutError(
  workspace: string,
  protectedDirs: string[],
): string | null {
  for (const dir of protectedDirs) {
    if (isInside(workspace, dir))
      return `The workspace ${workspace} is inside ${dir}.`;
    if (isInside(dir, workspace))
      return `The workspace ${workspace} contains ${dir}.`;
  }
  return null;
}
