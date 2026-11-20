import fs from "node:fs";
import path from "node:path";
import type { AgentDirs, GeminiPaths } from "./paths";

/** The pinned Gemini CLI; ready requires ACP `agentInfo.version` to match. */
export const GEMINI_VERSION = "0.68.0";
/** The only model the agent may use; the `/llm` proxy refuses every other. */
export const AGENT_MODEL = "gemini-4-hydrogen";

/** The only names Gemini CLI inherits from the app's environment (matched case-insensitively). */
export const PASS_THROUGH_ENV = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "PATH",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  "USERNAME",
  "COMPUTERNAME",
  "PSModulePath",
] as const;

export type GeminiLaunchOptions = {
  paths: GeminiPaths;
  dirs: AgentDirs;
  /** The 工作區: the process cwd and every session's cwd. */
  workspace: string;
  /**
   * 桌面, 文件 and 下載 (Electron's `app.getPath`): Gemini CLI treats them as workspace folders,
   * so a write there reaches our client as a permission request instead of being refused.
   */
  includeDirs: string[];
  baseEnv: NodeJS.ProcessEnv;
  /** Defaults to `fs.realpathSync.native`; every path it gets must exist. */
  realpath?: (p: string) => string;
  /** Defaults to `fs.existsSync`; finds PowerShell 7 folders on PATH. */
  fileExists?: (p: string) => boolean;
  log?: (line: string) => void;
};

export type GeminiLaunch = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
};

/**
 * The complete spawn of `gemini --acp`: native real paths and an env built from an allow-list.
 * No key or token is in it; the proxy token arrives later through ACP `authenticate`.
 */
export function buildGeminiLaunch(o: GeminiLaunchOptions): GeminiLaunch {
  const real = o.realpath ?? fs.realpathSync.native;
  const env: Record<string, string> = {};
  const baseNames = Object.keys(o.baseEnv);
  for (const name of PASS_THROUGH_ENV) {
    // Windows env names are case-insensitive: Electron may hold "Path".
    const key = baseNames.find((k) => k.toUpperCase() === name.toUpperCase());
    const value = key === undefined ? undefined : o.baseEnv[key];
    if (value !== undefined) env[name] = value;
  }
  if (env.PATH !== undefined) {
    // Gemini CLI prefers pwsh.exe when PATH has it; students have Windows PowerShell 5.1, so
    // everyone gets that one (the contract tests it).
    const exists = o.fileExists ?? fs.existsSync;
    env.PATH = env.PATH.split(";")
      .filter((dir) => dir !== "" && !exists(path.join(dir, "pwsh.exe")))
      .join(";");
  }
  const home = real(o.dirs.home);
  const tmp = real(o.dirs.tmp);
  Object.assign(env, {
    GEMINI_CLI_HOME: home,
    // Gemini CLI otherwise re-spawns itself with a bigger heap, outside our kill tree's view.
    GEMINI_CLI_NO_RELAUNCH: "1",
    GEMINI_SYSTEM_MD: real(o.paths.personaFile),
    GEMINI_CLI_SYSTEM_SETTINGS_PATH: path.join(
      real(path.dirname(o.dirs.systemSettings)),
      path.basename(o.dirs.systemSettings),
    ),
    // Never created: no machine-wide defaults file can reach the agent.
    GEMINI_CLI_SYSTEM_DEFAULTS_PATH: path.join(
      home,
      "none",
      "system-defaults.json",
    ),
    TEMP: tmp,
    TMP: tmp,
  });
  const included: string[] = [];
  for (const dir of o.includeDirs) {
    let resolved: string;
    try {
      resolved = real(dir);
    } catch {
      // A missing 下載 folder only means writes there are refused as outside.
      continue;
    }
    // 0.68.0 splits every --include-directories value at commas, repeated flags too, so such a
    // folder cannot be passed; writes there are refused as outside. The path stays out of the log.
    if (resolved.includes(",")) {
      o.log?.("agent: an included folder has a comma in its path; skipped");
      continue;
    }
    included.push(resolved);
  }
  return {
    command: real(o.paths.nodeExe),
    args: [
      real(o.paths.geminiJs),
      "--acp",
      "--model",
      AGENT_MODEL,
      "--allowed-mcp-server-names",
      "planner",
      "--admin-policy",
      real(o.paths.policyDir),
      ...(included.length > 0
        ? ["--include-directories", included.join(",")]
        : []),
    ],
    cwd: real(o.workspace),
    env,
  };
}
