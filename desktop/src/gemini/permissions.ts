// The decision for every `session/request_permission` Gemini CLI sends (ADR 0001 §4, the plan's
// Decisions): writes by where they land, fetches allowed, shell commands by `classifyCommand`,
// anything else refused. Pure apart from realpath; Electron-free.
import path from "node:path";
import { isInside } from "../workspace";
import type { Decision } from "./conversation";
import { classifyCommand } from "./shell-rules";
import { BLOCK_CAP, showText } from "./show-text";
import type { RefuseReason } from "./snapshot";
import { resolveTarget, targetCandidates } from "./targets";

export type PermissionContext = {
  /** The 工作區's native real path: writes inside run unasked. */
  workspace: string;
  /** 桌面, 文件 and 下載 (native real paths): writes there ask with the save card. */
  includedDirs: string[];
  /** userData (Gemini home, tmp, quarantine) and `geminiPaths().codeDirs`, native real paths. */
  protectedDirs: string[];
  /** The agent's environment, for `%X%` / `$env:X` spellings. */
  env: Record<string, string | undefined>;
};

/** Longest folder or file name a card shows. */
const NAME_CAP = 300;

/** Files Gemini CLI (and other agents) load as instructions, matched as Windows opens them. */
const INSTRUCTION_FILES = new Set([
  "gemini.md",
  "agents.md",
  "claude.md",
  "gemini.local.md",
  "agents.local.md",
  "claude.local.md",
]);
/** Folders whose contents configure an agent: settings, policies, commands, skills. */
const CONFIG_FOLDERS = new Set([".gemini", ".agents"]);

/** A path segment as Windows opens it: no `:stream` suffix, no trailing dots or spaces. */
function openedName(segment: string): string {
  return segment
    .replace(/:.*$/su, "")
    .replace(/[. ]+$/u, "")
    .toLowerCase();
}

function isAgentConfig(target: string): boolean {
  // A drive's colon is not a stream suffix.
  const names = target
    .replace(/^[a-z]:/i, "")
    .split(/[\\/]+/u)
    .map(openedName);
  return (
    INSTRUCTION_FILES.has(names.at(-1) ?? "") ||
    names.some((n) => CONFIG_FOLDERS.has(n))
  );
}

const refuse = (reason: RefuseReason): Decision => ({
  action: "refuse",
  reason,
});

type ToolCall = {
  kind?: unknown;
  title?: unknown;
  content?: unknown;
  locations?: unknown;
};

function asToolCall(value: unknown): ToolCall | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : null;
}

/** Every path a write names: each diff's `path` and each location's `path`. */
function writePaths(call: ToolCall): string[] {
  const out: string[] = [];
  const add = (p: unknown) => {
    if (typeof p === "string" && p.trim() !== "") out.push(p);
  };
  if (Array.isArray(call.content))
    for (const c of call.content as Array<{ type?: unknown; path?: unknown }>)
      if (c?.type === "diff") add(c.path);
  if (Array.isArray(call.locations))
    for (const l of call.locations as Array<{ path?: unknown }>) add(l?.path);
  return out;
}

function decideWrite(call: ToolCall, ctx: PermissionContext): Decision {
  const raw = writePaths(call);
  if (raw.length === 0) return refuse("unsupported");
  const candidates = raw.flatMap((p) =>
    targetCandidates(p, ctx.workspace, ctx.env),
  );
  // A target that cannot be placed (UNC, device) is somewhere we do not write.
  if (candidates.some((t) => t === null)) return refuse("outside");
  const targets = candidates as string[];
  if (targets.some((t) => ctx.protectedDirs.some((d) => isInside(t, d))))
    return refuse("protected");
  if ([...raw, ...targets].some(isAgentConfig)) return refuse("agent-config");
  if (targets.every((t) => isInside(t, ctx.workspace)))
    return { action: "allow" };
  if (
    !targets.every(
      (t) =>
        isInside(t, ctx.workspace) ||
        ctx.includedDirs.some((d) => isInside(t, d)),
    )
  )
    return refuse("outside");
  // The save card names one file; a write that lands in two places is not asked as one.
  const distinct = new Set(targets.map((t) => t.toLowerCase()));
  if (distinct.size !== 1) return refuse("unsupported");
  const file = showText(path.win32.basename(targets[0]!), NAME_CAP, false);
  const folder = showText(path.win32.dirname(targets[0]!), NAME_CAP, false);
  if (file.cut || folder.cut) return refuse("too-long");
  return {
    action: "ask",
    ask: { kind: "save", file: file.text, folder: folder.text },
  };
}

const FOLDER_LINE =
  /^\[(?:current working directory|in) ([^\]\r\n]+)\](?:\s*\(([\s\S]*)\))?\s*$/u;

/**
 * The command, folder and description of a run_shell_command request: the command is the
 * `title`; the folder and description come from the content text `[current working directory
 * <dir>] (<description>)` or `[in <dir>] (<description>)` (the folder as Gemini CLI wrote it).
 */
export function parseShellPermission(
  toolCall: unknown,
): { command: string; folder: string; description: string | null } | null {
  const call = asToolCall(toolCall);
  if (!call || typeof call.title !== "string" || call.title.trim() === "")
    return null;
  if (!Array.isArray(call.content)) return null;
  for (const c of call.content as Array<{
    type?: unknown;
    content?: { type?: unknown; text?: unknown };
  }>) {
    if (c?.type !== "content" || c.content?.type !== "text") continue;
    const text = c.content.text;
    if (typeof text !== "string") continue;
    const match = FOLDER_LINE.exec(text.trim());
    if (!match) continue;
    const description = match[2]?.trim() ?? "";
    return {
      command: call.title,
      folder: match[1]!.trim(),
      description: description === "" ? null : description,
    };
  }
  return null;
}

function decideShell(call: ToolCall, ctx: PermissionContext): Decision {
  const parsed = parseShellPermission(call);
  if (!parsed) return refuse("unsupported");
  // Junctions and 8.3 names resolve here, so a protected folder cannot hide behind them.
  const folder = resolveTarget(parsed.folder, ctx.workspace);
  if (folder === null) return refuse("unsupported");
  if (ctx.protectedDirs.some((d) => isInside(folder, d)))
    return refuse("protected");
  const verdict = classifyCommand(parsed.command, ctx);
  if (verdict.verdict === "refuse") return refuse(verdict.reason);
  if (verdict.verdict === "run") return { action: "allow" };
  const command = showText(parsed.command, BLOCK_CAP, true);
  const shownFolder = showText(folder, NAME_CAP, false);
  // Refused rather than asked when it cannot be shown whole.
  if (command.cut || shownFolder.cut) return refuse("too-long");
  return {
    action: "ask",
    ask: {
      kind: "command",
      command: command.text,
      folder: shownFolder.text,
      description:
        parsed.description === null
          ? null
          : showText(parsed.description, NAME_CAP, false).text,
    },
  };
}

/** The decision for one permission request's `toolCall`. */
export function decidePermission(
  toolCall: unknown,
  ctx: PermissionContext,
): Decision {
  const call = asToolCall(toolCall);
  if (!call) return refuse("unsupported");
  switch (call.kind) {
    case "edit":
      return decideWrite(call, ctx);
    case "fetch":
      return { action: "allow" };
    case "execute":
      return decideShell(call, ctx);
    default:
      return refuse("unsupported");
  }
}
