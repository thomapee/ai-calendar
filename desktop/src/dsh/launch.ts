import fs from "node:fs";

/** The only names dsh inherits from the app's environment. */
export const PASS_THROUGH_ENV = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "windir",
  "ComSpec",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
] as const;

export type DshLaunchOptions = {
  nodeExe: string;
  binJs: string;
  overlay: string;
  home: string;
  /** An empty folder, so no ~/.agents or $DSH_HOME AGENTS.md reaches the agent. */
  agentsHome: string;
  /** dsh's own working folder: an empty dir, never the workspace (dsh loads `<cwd>\.env`). */
  cwd: string;
  port: number;
  /** `http://127.0.0.1:<server>/llm` */
  llmBase: string;
  proxyToken: string;
  mcpUrl: string;
  mcpToken: string;
  hostUrl: string;
  hostToken: string;
  workspace: string;
  protectedDirs: string[];
  baseEnv: NodeJS.ProcessEnv;
  /** Per-attempt nonce the gate echoes in its hello (not a secret). */
  gateInstance: string;
  /** Defaults to `fs.realpathSync.native`; every path it gets must exist. */
  realpath?: (p: string) => string;
};

export type DshLaunch = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
};

/**
 * The complete spawn of `dsh --profile web` (launch rules in docs/architecture.md, Agent runtime): native real paths, so
 * dsh-app-boot loads once, and an explicit env built from an allow-list.
 */
export function buildDshLaunch(o: DshLaunchOptions): DshLaunch {
  const real = o.realpath ?? fs.realpathSync.native;
  const env: Record<string, string> = {};
  const baseNames = Object.keys(o.baseEnv);
  for (const name of PASS_THROUGH_ENV) {
    // Windows env names are case-insensitive: Electron may hold "Path".
    const key = baseNames.find((k) => k.toUpperCase() === name.toUpperCase());
    const value = key === undefined ? undefined : o.baseEnv[key];
    if (value !== undefined) env[name] = value;
  }
  Object.assign(env, {
    DSH_HOME: real(o.home),
    DSH_AGENTS_HOME: real(o.agentsHome),
    DSH_TELEMETRY_DISABLED: "1",
    DEEPSEEK_BASE_URL: `${o.llmBase}/anthropic`,
    DEEPSEEK_API_KEY: o.proxyToken,
    PLANNER_LLM_BASE: o.llmBase,
    PLANNER_MCP_URL: o.mcpUrl,
    PLANNER_MCP_TOKEN: o.mcpToken,
    PLANNER_HOST_URL: o.hostUrl,
    PLANNER_HOST_TOKEN: o.hostToken,
    PLANNER_WORKSPACE: o.workspace,
    PLANNER_PROTECTED_DIRS: JSON.stringify(o.protectedDirs),
    PLANNER_GATE_INSTANCE: o.gateInstance,
  });
  return {
    command: real(o.nodeExe),
    // Launcher flags first: dsh hands everything from its first unknown flag on to the app.
    args: [
      real(o.binJs),
      "--profile",
      "web",
      "--patch",
      real(o.overlay),
      "--no-open",
      "--port",
      String(o.port),
    ],
    cwd: real(o.cwd),
    env,
  };
}

const URL_LINE = /^dsh web: (http:\/\/127\.0\.0\.1:(\d{1,5})\/\S*)$/;

/** The web URL from dsh's `dsh web: http://127.0.0.1:<port>/…` line; null for any other line. */
export function parseDshUrl(line: string): string | null {
  const match = URL_LINE.exec(line.trim());
  if (!match) return null;
  const port = Number(match[2]);
  return port >= 1 && port <= 65535 ? match[1]! : null;
}
