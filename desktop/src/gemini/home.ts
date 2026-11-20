import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentDirs } from "./paths";

/**
 * Gemini CLI's system-scope settings, which outrank user and workspace settings: no usage
 * statistics, telemetry or auto-update; no folder trust prompt or "always allow"; no subagents,
 * skills, plan mode, hooks, IDE link or interactive shell; no `.env` loading from the workspace.
 */
export const GEMINI_SETTINGS = {
  privacy: { usageStatisticsEnabled: false },
  telemetry: { enabled: false, logPrompts: false },
  general: {
    enableAutoUpdate: false,
    enableAutoUpdateNotification: false,
    checkpointing: { enabled: false },
  },
  security: { folderTrust: { enabled: false }, disableAlwaysAllow: true },
  tools: {
    shell: { enableInteractiveShell: false },
    exclude: ["invoke_agent", "activate_skill", "enter_plan_mode"],
  },
  advanced: { ignoreLocalEnv: true, autoConfigureMemory: false },
  ide: { enabled: false },
  experimental: { enableAgents: false },
  skills: { enabled: false },
  hooksConfig: { enabled: false },
} as const;

/**
 * The user-scope file picks the auth type (the key arrives through ACP `authenticate`) and
 * repeats folder trust off: Gemini CLI 0.68 decides whether the workspace is trusted, and so
 * whether the planner MCP server connects, from this scope only (contract check C2).
 */
const USER_SETTINGS = {
  security: {
    auth: { selectedType: "gateway" },
    folderTrust: { enabled: false },
  },
};

/** Anything under `<home>\.gemini` that could load code, prompts or rules into the agent. */
const REMOVED = [
  "extensions",
  "commands",
  "skills",
  "agents",
  "policies",
  "hooks",
  "GEMINI.md",
];

/** Rewrites the agent's home before every launch, so nothing left there carries over. */
export function writeGeminiHome(dirs: AgentDirs): void {
  const dot = path.join(dirs.home, ".gemini");
  for (const dir of [dot, dirs.tmp, dirs.quarantine]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(
    dirs.systemSettings,
    JSON.stringify(GEMINI_SETTINGS, null, 2) + "\n",
  );
  writeFileSync(
    path.join(dot, "settings.json"),
    JSON.stringify(USER_SETTINGS, null, 2) + "\n",
  );
  for (const name of REMOVED) {
    rmSync(path.join(dot, name), { recursive: true, force: true });
  }
}
