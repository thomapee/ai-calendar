import path from "node:path";

/** Where the staged Gemini CLI, its Node and the agent config live (electron-builder.yml). */
export type GeminiPaths = {
  nodeExe: string;
  geminiJs: string;
  /** Passed as `--admin-policy`. */
  policyDir: string;
  /** Passed as `GEMINI_SYSTEM_MD`. */
  personaFile: string;
  /**
   * The agent's own code and config, protected like userData: one approved write here would
   * change how every later launch behaves. Packaged, all of `resources` (app.asar included).
   */
  codeDirs: string[];
};

/** The agent's state under userData; all of it is protected from agent writes. */
export type AgentDirs = {
  /** `GEMINI_CLI_HOME`: Gemini CLI reads `<home>\.gemini` instead of the user's own. */
  home: string;
  /** `TEMP` and `TMP` of the agent. */
  tmp: string;
  /** Where a workspace `.gemini` folder is moved before a session. */
  quarantine: string;
  /** `GEMINI_CLI_SYSTEM_SETTINGS_PATH`: system scope outranks workspace settings. */
  systemSettings: string;
  /** The running agent's PID, so the next launch can kill a stale tree. */
  pidFile: string;
};

export function geminiPaths(opts: {
  packaged: boolean;
  resourcesPath: string;
  /** The `desktop` folder of the repo (dev only). */
  desktopDir: string;
}): GeminiPaths {
  const res = opts.resourcesPath;
  const build = path.join(opts.desktopDir, "build");
  const nodeDir = opts.packaged
    ? path.join(res, "node")
    : path.join(build, "node");
  const geminiDir = opts.packaged
    ? path.join(res, "gemini")
    : path.join(build, "gemini");
  const agentDir = opts.packaged
    ? path.join(res, "agent")
    : path.join(opts.desktopDir, "resources", "agent");
  return {
    nodeExe: path.join(nodeDir, "node.exe"),
    geminiJs: path.join(geminiDir, "bundle", "gemini.js"),
    policyDir: path.join(agentDir, "policy"),
    personaFile: path.join(agentDir, "persona.md"),
    codeDirs: [nodeDir, geminiDir, agentDir, ...(opts.packaged ? [res] : [])],
  };
}

export function agentDirs(userData: string): AgentDirs {
  const home = path.join(userData, "gemini");
  return {
    home,
    tmp: path.join(userData, "tmp"),
    quarantine: path.join(userData, "quarantine"),
    systemSettings: path.join(home, "system-settings.json"),
    pidFile: path.join(home, "agent.pid"),
  };
}
