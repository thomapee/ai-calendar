// The approval policy (plan G2): what runs, what asks, and what never gets a session option.
import path from "node:path";
import { isInside, targetCandidates } from "./paths.js";

/** Commands: always asked, never remembered. `bash` is pwsh's POSIX twin. */
const COMMAND_TOOLS = new Set(["pwsh", "bash", "workflow"]);
const COMMAND_PREFIXES = ["job_"];
/**
 * Defense in depth: tools that can write, run code or reach outside the gate's view, whether or
 * not the current preset lists them. Always asked, never remembered.
 */
const OTHER_ASK_TOOLS = new Set([
  "str_replace_editor",
  "plugin_manager",
  "run_code",
  "create_worktree",
  "load_workspace_dependencies",
  "spawn_teammate",
]);
const OTHER_ASK_PREFIXES = ["terminal_", "schedule_", "subagent"];
/** dsh's write and edit read only `file_path` (dsh-tool-fs/lib/index.js:518-521, 1428-1432). */
const WRITE_TOOLS = new Set(["write", "edit", "apply_patch"]);

/**
 * @typedef {object} PolicyContext
 * @property {string | undefined} workspaceDir - the student's workspace, already resolved.
 * @property {string[] | null} protectedDirs - resolved; null when the list is unknown, which makes
 *   every target outside the workspace protected.
 * @property {string | undefined} cwd - the session's working directory; undefined when unknown,
 *   which makes every relative target unplaceable.
 * @property {Record<string, string | undefined>} [env] - for the `%VAR%` / `$env:VAR` candidate.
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

/** Whether a tool runs a command: pwsh, bash, workflow, job_*. */
export function isCommandTool(name) {
  return (
    COMMAND_TOOLS.has(name) || COMMAND_PREFIXES.some((p) => name.startsWith(p))
  );
}

/** Tools that execute their input, so a cut-off input must never be approved. */
const EXECUTOR_TOOLS = new Set(["run_code", "spawn_teammate"]);
const EXECUTOR_PREFIXES = ["terminal_", "schedule_", "subagent"];

/** Whether a tool executes its input: the command tools plus run_code, terminal_*, schedule_*,
 * spawn_teammate and subagent*. */
export function isExecutorTool(name) {
  return (
    isCommandTool(name) ||
    EXECUTOR_TOOLS.has(name) ||
    EXECUTOR_PREFIXES.some((p) => name.startsWith(p))
  );
}

// apply_patch, parsed the way dsh-fs-patch/lib/index.js:7-55 and 126-175 parse it.
const WHITE_SPACE = /\p{White_Space}/u;
const BEGIN = "*** Begin Patch";
const END = "*** End Patch";
const EOF = "*** End of File";
const MOVE = "*** Move to: ";
const HEADERS = ["*** Add File: ", "*** Delete File: ", "*** Update File: "];

function trimEnd(value) {
  let end = value.length;
  while (end > 0 && WHITE_SPACE.test(value.charAt(end - 1))) end--;
  return value.slice(0, end);
}
function trim(value) {
  let start = 0;
  while (start < value.length && WHITE_SPACE.test(value.charAt(start))) start++;
  return trimEnd(value.slice(start));
}

/**
 * The paths an apply_patch input touches, or null when the gate cannot be sure: input dsh would
 * reject, or any `***` line it does not recognise.
 * @param {unknown} patch
 * @returns {string[] | null}
 */
function patchPaths(patch) {
  if (typeof patch !== "string") return null;
  let lines = trim(patch).split(/\r?\n/u);
  if (
    ["<<EOF", "<<'EOF'", '<<"EOF"'].includes(lines[0]) &&
    lines.at(-1).endsWith("EOF") &&
    lines.length >= 4
  )
    lines = lines.slice(1, -1);
  if (trim(lines[0]) !== BEGIN || trim(lines.at(-1)) !== END) return null;
  lines = lines.map((l, i) =>
    i < lines.length - 1 ? l.replace(/\r$/u, "") : l,
  );

  const paths = [];
  let op; // { kind, hunks: boolean, moved: boolean }
  let ended = false;
  for (let i = 1; i < lines.length; i++) {
    const text = lines[i];
    const last = i === lines.length - 1;
    const header = op?.kind === "update" && !last ? trimEnd(text) : trim(text);
    if (ended && !last) {
      if (trim(text) !== "") return null;
      continue;
    }
    if (header === END) {
      ended = true;
      continue;
    }
    const prefix = HEADERS.find((h) => header.startsWith(h));
    if (prefix) {
      paths.push(header.slice(prefix.length));
      op = { kind: prefix === HEADERS[2] ? "update" : "other", hunks: false };
      continue;
    }
    if (op?.kind === "update") {
      const line = trimEnd(text);
      if (!op.hunks && !op.moved && line.startsWith(MOVE)) {
        paths.push(line.slice(MOVE.length));
        op.moved = true;
        continue;
      }
      // Inside an update dsh only trimEnds (dsh-fs-patch/lib/index.js:126), so a line is a
      // header candidate only when the raw line starts with ***; " ***" is Markdown context.
      if (line.startsWith("***") && line !== EOF) return null;
      op.hunks = true;
      continue;
    }
    if (trim(text).startsWith("***")) return null;
    if (op?.kind === "other" && text.startsWith("+")) continue;
    return null; // dsh rejects the patch; the gate does not guess
  }
  return paths;
}

/**
 * The places a write tool may land, as candidates; a null entry cannot be placed. A write that
 * names no target yields `[null]`.
 * @param {PolicyContext} ctx
 * @returns {(string | null)[]}
 */
function writeTargets(name, args, ctx) {
  if (typeof args !== "object" || args === null) return [null];
  let raw;
  if (name === "apply_patch") raw = patchPaths(args.input);
  else
    raw =
      typeof args.file_path === "string" && args.file_path.trim() !== ""
        ? [args.file_path]
        : null;
  if (!raw || raw.length === 0) return [null];
  return raw.flatMap((p) => targetCandidates(p, ctx.cwd, ctx.env ?? {}));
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
 * - Writes: whether any candidate target is inside a protected dir, or cannot be placed.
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
    return writeTargets(name, args, ctx).some(
      (t) => t === null || dirs.some((d) => isInside(t, d)),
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
 * Names dsh loads as instructions or skills (README "Files dsh loads"):
 * - agent-instructions: these four in every folder from the workspace root down to the cwd, and
 *   in the folders crossed to a touched file (dsh-agent-instructions/lib/index.js:17-18, 684-689,
 *   749, 1127).
 * - skill-filesystem: everything under `<project root>\.dsh\skills` and `.agents\skills`, the
 *   project root being the nearest `.git` ancestor of the cwd, else the cwd
 *   (dsh-skill-filesystem/lib/index.js:162-171, 821-828). Any `.dsh` or `.agents` folder counts,
 *   because that root moves with the cwd.
 */
const INSTRUCTION_FILES = new Set([
  "agents.md",
  "claude.md",
  "agents.local.md",
  "claude.local.md",
]);
const LOADED_FOLDERS = new Set([".dsh", ".agents"]);

/** A path segment as Windows opens it: no `:stream` suffix, no trailing dots or spaces. */
function openedName(segment) {
  return segment
    .replace(/:.*$/su, "")
    .replace(/[. ]+$/u, "")
    .toLowerCase();
}

function isDshLoaded(target) {
  const names = target.split(/[\\/]+/u).map(openedName);
  return (
    INSTRUCTION_FILES.has(names.at(-1)) ||
    names.some((n) => LOADED_FOLDERS.has(n))
  );
}

/**
 * Whether a write lands on a file dsh loads as instructions or skills, in or out of the
 * workspace. Such a write steers every later session, so it always asks, never remembered.
 * @param {string} name
 * @param {unknown} args
 * @param {PolicyContext} ctx
 * @returns {boolean}
 */
export function loadsAsInstructions(name, args, ctx) {
  if (!WRITE_TOOLS.has(name)) return false;
  return writeTargets(name, args, ctx).some(
    (t) => t !== null && isDshLoaded(t),
  );
}

/**
 * The approval decision for one tool call. Writes are judged on every candidate target: outside
 * if any candidate is outside, protected if any is protected or cannot be placed.
 * @param {string} name
 * @param {unknown} args
 * @param {PolicyContext} ctx
 * @returns {"run" | "ask" | "ask-no-session"}
 */
export function decide(name, args, ctx) {
  if (isEscalation(args) || isCommandTool(name)) return "ask-no-session";
  if (
    OTHER_ASK_TOOLS.has(name) ||
    OTHER_ASK_PREFIXES.some((p) => name.startsWith(p))
  )
    return "ask-no-session";
  if (!WRITE_TOOLS.has(name)) return "run";
  const targets = writeTargets(name, args, ctx);
  if (targets.includes(null)) return "ask-no-session";
  if (targets.some(isDshLoaded)) return "ask-no-session";
  if (targets.every((t) => isInside(t, ctx.workspaceDir))) return "run";
  return touchesProtected(name, args, ctx.protectedDirs, ctx)
    ? "ask-no-session"
    : "ask";
}

/**
 * Session allow-list keys for a write's candidate targets outside the workspace: session, tool
 * and resolved path. Only `ask` decisions may be remembered for the session.
 * @param {string} sessionId
 * @param {string} name
 * @param {unknown} args
 * @param {PolicyContext} ctx
 * @returns {string[]}
 */
export function sessionKeys(sessionId, name, args, ctx) {
  const keys = writeTargets(name, args, ctx)
    .filter((t) => t !== null && !isInside(t, ctx.workspaceDir))
    .map((t) => `${sessionId}\0${name}\0${t.toLowerCase()}`);
  return [...new Set(keys)];
}
