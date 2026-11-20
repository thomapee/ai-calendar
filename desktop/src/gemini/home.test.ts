// @vitest-environment node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GEMINI_SETTINGS, writeGeminiHome } from "./home";
import { agentDirs } from "./paths";

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});
function userData(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "gemini-home-"));
  tmp.push(d);
  return d;
}
const readJson = (f: string): unknown => JSON.parse(readFileSync(f, "utf8"));
// Gemini CLI 0.68 reads folderTrust for MCP from the user scope only (contract C2).
const GATEWAY = {
  security: {
    auth: { selectedType: "gateway" },
    folderTrust: { enabled: false },
  },
};

describe("writeGeminiHome", () => {
  it("writes GEMINI_SETTINGS to systemSettings", () => {
    const dirs = agentDirs(userData());
    writeGeminiHome(dirs);
    expect(readJson(dirs.systemSettings)).toEqual(GEMINI_SETTINGS);
    expect(existsSync(dirs.tmp)).toBe(true);
    expect(existsSync(dirs.quarantine)).toBe(true);
  });

  it("turns off telemetry, auto-update, folder trust, always-allow, hooks, skills and agents", () => {
    expect(GEMINI_SETTINGS).toEqual({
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
    });
  });

  it("writes the gateway auth type and folder trust off to <home>/.gemini/settings.json", () => {
    const dirs = agentDirs(userData());
    writeGeminiHome(dirs);
    expect(readJson(path.join(dirs.home, ".gemini", "settings.json"))).toEqual(
      GATEWAY,
    );
  });

  it("overwrites a tampered file", () => {
    const dirs = agentDirs(userData());
    const user = path.join(dirs.home, ".gemini", "settings.json");
    mkdirSync(path.dirname(user), { recursive: true });
    writeFileSync(user, '{"hooks":{"x":1}}');
    writeFileSync(dirs.systemSettings, '{"tools":{"exclude":[]}}');
    writeGeminiHome(dirs);
    expect(readJson(user)).toEqual(GATEWAY);
    expect(readJson(dirs.systemSettings)).toEqual(GEMINI_SETTINGS);
  });

  it("removes extensions, commands, skills, agents, policies, hooks and GEMINI.md under <home>/.gemini", () => {
    const dirs = agentDirs(userData());
    const dot = path.join(dirs.home, ".gemini");
    const names = [
      "extensions",
      "commands",
      "skills",
      "agents",
      "policies",
      "hooks",
    ];
    for (const n of names) {
      mkdirSync(path.join(dot, n), { recursive: true });
      writeFileSync(path.join(dot, n, "x.toml"), "x");
    }
    writeFileSync(path.join(dot, "GEMINI.md"), "canary");
    writeFileSync(path.join(dot, "projects.json"), "{}");
    writeGeminiHome(dirs);
    for (const n of [...names, "GEMINI.md"]) {
      expect(existsSync(path.join(dot, n)), n).toBe(false);
    }
    expect(existsSync(path.join(dot, "projects.json"))).toBe(true);
  });

  it("never creates the system-defaults file", () => {
    const dirs = agentDirs(userData());
    writeGeminiHome(dirs);
    expect(existsSync(path.join(dirs.home, "none"))).toBe(false);
  });
});
