// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QuarantineError, quarantineWorkspaceConfig } from "./quarantine";

const windows = process.platform === "win32";
const NOW = new Date(2026, 10, 20, 9, 5, 7); // local 2026-11-20 09:05:07
let root: string;
let ws: string;
let quarantine: string;

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "gemini-quarantine-")),
  );
  ws = path.join(root, "AI日曆工作區");
  quarantine = path.join(root, "userData", "quarantine");
  fs.mkdirSync(ws, { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const settings = (dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "settings.json"), '{"hooks":{}}');
};

describe("quarantineWorkspaceConfig", () => {
  it("moves a .gemini folder holding settings.json", () => {
    settings(path.join(ws, ".gemini"));
    const dest = path.join(quarantine, "20261120-090507-1", ".gemini");
    expect(quarantineWorkspaceConfig(ws, quarantine, NOW)).toEqual({
      moved: [dest],
    });
    expect(fs.existsSync(path.join(ws, ".gemini"))).toBe(false);
    expect(fs.readFileSync(path.join(dest, "settings.json"), "utf8")).toBe(
      '{"hooks":{}}',
    );
  });

  it.runIf(windows)(
    "moves a .gemini junction without touching its target",
    () => {
      const target = path.join(root, "elsewhere");
      settings(target);
      fs.symlinkSync(target, path.join(ws, ".gemini"), "junction");
      const { moved } = quarantineWorkspaceConfig(ws, quarantine, NOW);
      expect(moved).toHaveLength(1);
      expect(fs.lstatSync(moved[0] ?? "").isSymbolicLink()).toBe(true);
      expect(fs.existsSync(path.join(ws, ".gemini"))).toBe(false);
      expect(fs.readFileSync(path.join(target, "settings.json"), "utf8")).toBe(
        '{"hooks":{}}',
      );
    },
  );

  it("moves a .gemini file as itself", () => {
    fs.writeFileSync(path.join(ws, ".gemini"), "x");
    const { moved } = quarantineWorkspaceConfig(ws, quarantine, NOW);
    expect(fs.readFileSync(moved[0] ?? "", "utf8")).toBe("x");
  });

  it("matches .GEMINI", () => {
    settings(path.join(ws, ".GEMINI"));
    const { moved } = quarantineWorkspaceConfig(ws, quarantine, NOW);
    expect(moved).toHaveLength(1);
    expect(fs.readdirSync(ws)).toEqual([]);
  });

  it("leaves GEMINI.md and other files", () => {
    fs.writeFileSync(path.join(ws, "GEMINI.md"), "x");
    fs.mkdirSync(path.join(ws, ".gemini-notes"));
    fs.mkdirSync(path.join(ws, "sub", ".gemini"), { recursive: true });
    expect(quarantineWorkspaceConfig(ws, quarantine, NOW)).toEqual({
      moved: [],
    });
    expect(fs.readdirSync(ws).sort()).toEqual([
      ".gemini-notes",
      "GEMINI.md",
      "sub",
    ]);
  });

  it("does nothing when there is none", () => {
    expect(quarantineWorkspaceConfig(ws, quarantine, NOW)).toEqual({
      moved: [],
    });
    expect(fs.existsSync(quarantine)).toBe(false);
  });

  it("two quarantines in one second do not collide", () => {
    settings(path.join(ws, ".gemini"));
    const first = quarantineWorkspaceConfig(ws, quarantine, NOW).moved[0];
    settings(path.join(ws, ".gemini"));
    const second = quarantineWorkspaceConfig(ws, quarantine, NOW).moved[0];
    expect(first).toBe(path.join(quarantine, "20261120-090507-1", ".gemini"));
    expect(second).toBe(path.join(quarantine, "20261120-090507-2", ".gemini"));
    expect(fs.existsSync(path.join(first ?? "", "settings.json"))).toBe(true);
  });

  it("throws QuarantineError and leaves the folder when the move fails", () => {
    settings(path.join(ws, ".gemini"));
    // A file where the quarantine folder should be: nothing can be moved into it.
    fs.mkdirSync(path.dirname(quarantine), { recursive: true });
    fs.writeFileSync(quarantine, "");
    expect(() => quarantineWorkspaceConfig(ws, quarantine, NOW)).toThrow(
      QuarantineError,
    );
    expect(fs.existsSync(path.join(ws, ".gemini", "settings.json"))).toBe(true);
  });
});
