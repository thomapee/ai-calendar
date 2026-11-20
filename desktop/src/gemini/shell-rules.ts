// What a shell command the agent wants to run gets: refused, run unasked (read-only, Q1) or
// asked. Commands Gemini CLI itself judges read-only (its applyShellHeuristics list) never reach
// these rules; see the contract's C12.
import path from "node:path";
import { isInside } from "../workspace";
import type { RefuseReason } from "./snapshot";

export type ShellVerdict =
  | { verdict: "refuse"; reason: RefuseReason }
  | { verdict: "run" }
  | { verdict: "ask" };

export type ShellContext = {
  /** Native real paths: userData (Gemini home, tmp, quarantine) and the agent's code dirs. */
  protectedDirs: string[];
  /** The agent's environment (`buildGeminiLaunch`'s env), for `$env:X` / `%X%` spellings. */
  env: Record<string, string | undefined>;
};

/** Longest command a student is asked about; C3 showed Gemini CLI sends 3,000 whole. */
export const MAX_COMMAND_CHARS = 2000;

const INSTALL: RegExp[] = [
  /\bwinget(\.exe)?\s+(install|upgrade)\b/i,
  /\b(choco|scoop)(\.exe)?\s+install\b/i,
  /\bpip[0-9.]*(\.exe)?\s+install\b/i,
  /\b(npm|pnpm|yarn)(\.cmd)?\s(?=[^|;\n]*\b(i|install|add)\b)(?=[^|;\n]*\s(-g|--global)\b)/i,
  /\binstall-(module|package|script)\b/i,
];

const SYSTEM: RegExp[] = [
  /\bset-executionpolicy\b/i,
  /-executionpolicy\s+['"]?(bypass|unrestricted)\b/i,
  /\breg(\.exe)?\s+(add|delete|import|load|unload|restore|copy)\b/i,
  /-verb\s+['"]?runas\b/i,
  /\bschtasks(\.exe)?\s+\/(create|change|delete)\b/i,
];

const DOWNLOAD_RUN: RegExp[] = [
  /\b(iex|invoke-expression)\b/i,
  // -e, -ec, -en, -enc … -EncodedCommand: PowerShell accepts every prefix.
  /\b(powershell|pwsh)(\.exe)?\b[^|;\n]*\s-e(c|n[a-z]*)?(\s|$)/i,
  /\|\s*&?\s*(powershell|pwsh|cmd)(\.exe)?\b/i,
];

const DELETE_VERB =
  /(^|[\s;|&(])(remove-item|rm|ri|del|erase|rd|rmdir)(\.exe)?(?=\s|$)/i;
const RECURSE = /(^|\s)(-r(e(c(u(r(se?)?)?)?)?)?|\/s)(?=\s|$|:)/i;

/** Read-only cmdlets and aliases: a command made only of these runs unasked (Q1). */
const READ_ONLY = new Set([
  "get-childitem",
  "gci",
  "ls",
  "dir",
  "get-content",
  "gc",
  "cat",
  "type",
  "select-string",
  "sls",
  "measure-object",
  "select-object",
  "sort-object",
  "format-table",
  "format-list",
  "out-string",
  "get-location",
  "pwd",
  "test-path",
  "get-item",
  "get-date",
  "write-output",
  "echo",
  "resolve-path",
  "split-path",
  "join-path",
  "get-filehash",
]);
/**
 * Characters that redirect, call, group, splat, expand or escape; any of them makes a command
 * ask. `(` and `[` start a nested pipeline or a .NET call even in argument mode.
 */
const NOT_PLAIN = /[><&{}@$`()[\]]/;

const absolute = (p: string) => /^[a-z]:[\\/]/i.test(p);

/** The ways a command can name a protected folder, lower case. */
function protectedSpellings(
  dirs: string[],
  env: Record<string, string | undefined>,
): string[] {
  const profileKey = Object.keys(env).find(
    (k) => k.toUpperCase() === "USERPROFILE",
  );
  const profile = profileKey ? env[profileKey] : undefined;
  const out: string[] = [];
  for (const dir of dirs) {
    out.push(dir, dir.replaceAll("\\", "/"));
    if (profile && absolute(profile) && isInside(dir, profile)) {
      const rel = path.win32.relative(profile, dir);
      if (rel) out.push(rel, rel.replaceAll("\\", "/"));
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (!value || !absolute(value)) continue;
    // The user folder and its parents hold everything; naming them is not naming us.
    if (profile && isInside(profile, value)) continue;
    if (!dirs.some((d) => isInside(d, value) || isInside(value, d))) continue;
    out.push(`$env:${name}`, `%${name}%`, `\${env:${name}}`);
    // [Environment]::GetFolderPath('ApplicationData' | 'LocalApplicationData').
    if (/^(local)?appdata$/i.test(name)) out.push("applicationdata");
  }
  return out.map((s) => s.toLowerCase());
}

/** A delete argument that reaches beyond the folder the command runs in. */
function reachesOut(token: string): boolean {
  const t = token.replace(/^['"]|['"]$/g, "").replace(/^-[a-z]+:/i, "");
  if (/^[a-z]:/i.test(t) || t.startsWith("\\") || t.startsWith("~"))
    return true;
  // `/s`, `/q`: cmd switches, not paths.
  if (t.startsWith("/") && !/^\/[a-z]$/i.test(t)) return true;
  return (
    /\$env:/i.test(t) || /%[^%\s]+%/.test(t) || /(^|[\\/])\.\.([\\/]|$)/.test(t)
  );
}

function isRecursiveDelete(command: string): boolean {
  return (
    DELETE_VERB.test(command) &&
    RECURSE.test(command) &&
    command.split(/\s+/).some(reachesOut)
  );
}

function isReadOnly(command: string): boolean {
  if (NOT_PLAIN.test(command) || /\\\\|\/\//.test(command)) return false;
  return command.split(/[|;\r\n]/).every((segment) => {
    const first = segment.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    return READ_ONLY.has(first);
  });
}

/**
 * AppData in any spelling a read-only command can use: the folder itself (also inside
 * `%APPDATA%`, `$env:LOCALAPPDATA`, …), `[Environment]`'s ApplicationData and the profile's
 * legacy `Application Data` / `Local Settings` junctions.
 */
const APPDATA = /appdata|application\s*data|local\s+settings/i;

/** Read-only cmdlets that take paths from the pipe and list or read what they name. */
const PIPE_READERS = new Set([
  "get-childitem",
  "gci",
  "ls",
  "dir",
  "get-content",
  "gc",
  "cat",
  "type",
  "get-item",
  "get-filehash",
  "resolve-path",
]);
/** Cmdlets whose output is files: Select-String after them reads those files. */
const ITEM_SOURCES = new Set([
  "get-childitem",
  "gci",
  "ls",
  "dir",
  "get-item",
  "resolve-path",
]);

/**
 * A read-only command that might still reach a protected folder: a path with a wildcard, an
 * 8.3 short name (`AI~1`), or a later segment that lists or reads the paths an earlier one
 * produced. The protected spellings cannot catch those, so it asks.
 */
function mayReachUnseen(command: string): boolean {
  const tokens = command
    .split(/\s+/)
    .map((t) => t.replace(/^['"]+|['"]+$/g, "").replace(/^-[a-z]+:/i, ""));
  if (tokens.some((t) => /~\d/.test(t))) return true;
  if (tokens.some((t) => /[*?]/.test(t) && /[\\/]|^[a-z]:/i.test(t)))
    return true;
  return command.split(/[;\r\n]/).some((statement) => {
    const verbs = statement
      .split("|")
      .map((s) => s.trim().split(/\s+/)[0]?.toLowerCase() ?? "");
    return verbs.some(
      (verb, i) =>
        i > 0 &&
        (PIPE_READERS.has(verb) ||
          ((verb === "select-string" || verb === "sls") &&
            verbs.slice(0, i).some((v) => ITEM_SOURCES.has(v)))),
    );
  });
}

/** The verdict for one command, checked in the plan's order. */
export function classifyCommand(
  command: string,
  ctx: ShellContext,
): ShellVerdict {
  const refuse = (reason: RefuseReason): ShellVerdict => ({
    verdict: "refuse",
    reason,
  });
  if (command.length > MAX_COMMAND_CHARS) return refuse("too-long");
  if (command.includes("$(")) return refuse("subexpression");
  const lower = command.toLowerCase();
  if (
    protectedSpellings(ctx.protectedDirs, ctx.env).some((s) =>
      lower.includes(s),
    )
  )
    return refuse("protected");
  if (INSTALL.some((r) => r.test(command))) return refuse("install");
  if (SYSTEM.some((r) => r.test(command))) return refuse("system");
  if (DOWNLOAD_RUN.some((r) => r.test(command))) return refuse("download-run");
  if (isRecursiveDelete(command)) return refuse("recursive-delete");
  if (!isReadOnly(command)) return { verdict: "ask" };
  if (APPDATA.test(command)) return refuse("protected");
  return mayReachUnseen(command) ? { verdict: "ask" } : { verdict: "run" };
}
