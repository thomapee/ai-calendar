// @vitest-environment node
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentDirs, geminiPaths } from "./paths";

describe("geminiPaths", () => {
  it("finds Node, Gemini CLI, the policy and the persona under resources when packaged", () => {
    const res =
      "C:\\Users\\X\\AppData\\Local\\Programs\\ai-calendar\\resources";
    const p = geminiPaths({
      packaged: true,
      resourcesPath: res,
      desktopDir: "unused",
    });
    expect(p).toEqual({
      nodeExe: path.join(res, "node", "node.exe"),
      geminiJs: path.join(res, "gemini", "bundle", "gemini.js"),
      policyDir: path.join(res, "agent", "policy"),
      personaFile: path.join(res, "agent", "persona.md"),
      codeDirs: [
        path.join(res, "node"),
        path.join(res, "gemini"),
        path.join(res, "agent"),
        res,
      ],
    });
  });

  it("uses desktop/build and desktop/resources/agent in dev, without resources in codeDirs", () => {
    const desktop = "C:\\repo\\desktop";
    const p = geminiPaths({
      packaged: false,
      resourcesPath: "C:\\electron\\resources",
      desktopDir: desktop,
    });
    expect(p).toEqual({
      nodeExe: path.join(desktop, "build", "node", "node.exe"),
      geminiJs: path.join(desktop, "build", "gemini", "bundle", "gemini.js"),
      policyDir: path.join(desktop, "resources", "agent", "policy"),
      personaFile: path.join(desktop, "resources", "agent", "persona.md"),
      codeDirs: [
        path.join(desktop, "build", "node"),
        path.join(desktop, "build", "gemini"),
        path.join(desktop, "resources", "agent"),
      ],
    });
  });
});

describe("agentDirs", () => {
  it("puts the Gemini home, tmp, quarantine, system settings and pid file under userData", () => {
    const data = "C:\\Users\\X\\AppData\\Roaming\\AI日曆";
    expect(agentDirs(data)).toEqual({
      home: path.join(data, "gemini"),
      tmp: path.join(data, "tmp"),
      quarantine: path.join(data, "quarantine"),
      systemSettings: path.join(data, "gemini", "system-settings.json"),
      pidFile: path.join(data, "gemini", "agent.pid"),
    });
  });
});
