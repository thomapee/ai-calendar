// The approval policy (plan G2): what runs, what asks, and what never gets a session option.
import path from "node:path";
import { isInside, resolveTarget } from "./paths.js";

/** Tools that always ask and never get the session option. `bash` is pwsh's POSIX twin. */
const COMMAND_TOOLS = new Set(["pwsh", "bash", "workflow"]);
const WRITE_TOOLS = new Set(["write", "edit", "apply_patch"]);
const PATCH_TARGET =
  /^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm;

/**
 * @typedef {object} PolicyContext
 * @property {string | undefined} workspaceDir - the student's workspace, already resolved.
 * @property {string[] | null} protectedDirs - resolved; null when the list is unknown, which makes
 *   every target outside the workspace protected.
 * @property {string} cwd - the session's working directory, for relative paths.
 * @property {Record<string, string | undefined>} [env] - for `%VAR%` and `$env:VAR`.
 */

/**
 * Whether a call asks dsh to run outside its sandbox (`sandbox_permissions`, research §1).
 * @param {unknown} args
 */
export function isEscalation(args) {
  return (
    typeof args === "object" &&
    args !== null &&
    args.sandbox_permissions !== undefined
  );
}

/** The raw paths a write tool would touch; empty when it names none. */
function writePaths(name, args) {
  if (typeof args !== "object" || args === null) return [];
  if (name === "apply_patch") {
    if (typeof args.input !== "string") return [];
    return [...args.input.matchAll(PATCH_TARGET)].map((m) => m[1]);
  }
  return typeof args.file_path === "string" && args.file_path.trim() !== ""
    ? [args.file_path]
    : [];
}

/** @param {PolicyContext} ctx */
function resolvedTargets(name, args, ctx) {
  return writePaths(name, args).map((p) => resolveTarget(p, ctx.cwd, ctx.env));
}

/** The ways a shell command can name `dir`: its spellings and the variables that lead to it. */
function spellings(dir, env) {
  const out = [dir, dir.replaceAll("\\", "/"), path.basename(dir)];
  for (const name of ["APPDATA", "LOCALAPPDATA", "DSH_HOME", "USERPROFILE"]) {
    const value = Object.entries(env).find(
      ([k]) => k.toUpperCase() === name,
    )?.[1];
    if (value && isInside(dir, value)) out.push(name);
  }
  if (out.includes("APPDATA")) out.push("ApplicationData"); // [Environment]::GetFolderPath
  return out.map((s) => s.toLowerCase());
}

/**
 * Whether a call touches a protected folder (the app's userData, the dsh home).
 * - Writes: whether any resolved target is inside a protected dir.
 * - Shell commands: a conservative text check against each dir and its env-var spellings.
 *   Commands ask anyway, so this only adds the warning.
 * @param {string} name
 * @param {unknown} args
 * @param {string[] | null} dirs
 * @param {PolicyContext} ctx
 * @returns {boolean}
 */
export function touchesProtected(name, args, dirs, ctx) {
  if (WRITE_TOOLS.has(name)) {
    if (dirs === null) return true;
    return resolvedTargets(name, args, ctx).some((t) =>
      dirs.some((d) => isInside(t, d)),
    );
  }
  if (COMMAND_TOOLS.has(name)) {
    if (dirs === null) return true;
    const command = String(args?.command ?? args?.script ?? "").toLowerCase();
    return dirs.some((d) =>
      spellings(d, ctx.env ?? {}).some((s) => command.includes(s)),
    );
  }
  return false;
}

/**
 * The approval decision for one tool call.
 * @param {string} name
 * @param {unknown} args
 * @param {PolicyContext} ctx
 * @returns {"run" | "ask" | "ask-no-session"}
 */
export function decide(name, args, ctx) {
  if (isEscalation(args)) return "ask-no-session";
  if (COMMAND_TOOLS.has(name) || name.startsWith("job_"))
    return "ask-no-session";
  if (!WRITE_TOOLS.has(name)) return "run";
  const targets = resolvedTargets(name, args, ctx);
  if (targets.length === 0) return "ask-no-session";
  if (targets.every((t) => isInside(t, ctx.workspaceDir))) return "run";
  return touchesProtected(name, args, ctx.protectedDirs, ctx)
    ? "ask-no-session"
    : "ask";
}

/**
 * Session allow-list keys for a write's targets outside the workspace: session, tool and
 * resolved path. Only `ask` decisions may be remembered for the session.
 * @param {string} sessionId
 * @param {string} name
 * @param {unknown} args
 * @param {PolicyContext} ctx
 * @returns {string[]}
 */
export function sessionKeys(sessionId, name, args, ctx) {
  return resolvedTargets(name, args, ctx)
    .filter((t) => !isInside(t, ctx.workspaceDir))
    .map((t) => `${sessionId}\0${name}\0${t.toLowerCase()}`);
}
