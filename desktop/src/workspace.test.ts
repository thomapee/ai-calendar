import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WORKSPACE_NAME,
  ensureWorkspace,
  isInside,
  workspaceLayoutError,
} from "./workspace";

describe("ensureWorkspace", () => {
  let docs: string;
  beforeEach(() => {
    docs = fs.mkdtempSync(path.join(os.tmpdir(), "文件-"));
  });
  afterEach(() => {
    fs.rmSync(docs, { recursive: true, force: true });
  });

  it("creates AI日曆工作區, empty, and returns the native real path", () => {
    const ws = ensureWorkspace(docs);
    expect(WORKSPACE_NAME).toBe("AI日曆工作區");
    expect(ws).toBe(fs.realpathSync.native(path.join(docs, "AI日曆工作區")));
    expect(fs.readdirSync(ws)).toEqual([]);
  });

  it("keeps the student's files", () => {
    const ws = ensureWorkspace(docs);
    fs.writeFileSync(path.join(ws, "notes.md"), "mine");
    expect(ensureWorkspace(docs)).toBe(ws);
    expect(fs.readFileSync(path.join(ws, "notes.md"), "utf8")).toBe("mine");
  });
});

describe("ensureWorkspace on odd paths", () => {
  let docs: string;
  beforeEach(() => {
    docs = fs.mkdtempSync(path.join(os.tmpdir(), "文件-"));
  });
  afterEach(() => {
    fs.rmSync(docs, { recursive: true, force: true });
  });

  it("fails clearly when the workspace path is a file", () => {
    fs.writeFileSync(path.join(docs, WORKSPACE_NAME), "not a folder");
    expect(() => ensureWorkspace(docs)).toThrow(/is not a folder/);
  });

  it("returns the junction's target, so the layout check sees where it really is", () => {
    const userData = path.join(docs, "AppData", "AI日曆");
    fs.mkdirSync(userData, { recursive: true });
    fs.symlinkSync(userData, path.join(docs, WORKSPACE_NAME), "junction");
    const ws = ensureWorkspace(docs);
    expect(ws).toBe(fs.realpathSync.native(userData));
    expect(
      workspaceLayoutError(ws, [fs.realpathSync.native(userData)]),
    ).not.toBeNull();
  });
});

describe("workspaceLayoutError", () => {
  const userData = "C:\\Users\\X\\AppData\\Roaming\\AI日曆";
  const geminiHome = `${userData}\\gemini`;

  it("accepts a workspace apart from userData and the Gemini home", () => {
    expect(
      workspaceLayoutError("C:\\Users\\X\\Documents\\AI日曆工作區", [
        userData,
        geminiHome,
      ]),
    ).toBeNull();
  });

  it("refuses a workspace inside userData or the Gemini home", () => {
    expect(
      workspaceLayoutError(`${userData}\\ws`, [userData, geminiHome]),
    ).toMatch(/inside/);
    expect(workspaceLayoutError(`${geminiHome}\\ws`, [geminiHome])).toMatch(
      /inside/,
    );
  });

  it("refuses a workspace that contains userData or the Gemini home (a junction to the user folder)", () => {
    expect(
      workspaceLayoutError("C:\\Users\\X", [userData, geminiHome]),
    ).toMatch(/contains/);
    expect(workspaceLayoutError("c:\\users\\x\\appdata", [geminiHome])).toMatch(
      /contains/,
    );
    expect(workspaceLayoutError(userData, [userData])).not.toBeNull();
  });

  // The agent's own code (desktop/src/gemini/paths.ts `codeDirs`), packaged layout.
  const resources =
    "C:\\Users\\X\\AppData\\Local\\Programs\\ai-calendar\\resources";
  const codeDirs = [
    `${resources}\\gemini`,
    `${resources}\\agent`,
    `${resources}\\node`,
    resources,
  ];
  const all = [userData, geminiHome, ...codeDirs];

  it("accepts the Documents workspace next to the app's code folders", () => {
    expect(
      workspaceLayoutError("C:\\Users\\X\\Documents\\AI日曆工作區", all),
    ).toBeNull();
  });

  it("refuses a workspace inside the agent's code or config", () => {
    for (const dir of codeDirs)
      expect(workspaceLayoutError(`${dir}\\ws`, all)).toMatch(/inside/);
    expect(workspaceLayoutError(`${resources}\\agent\\policy`, all)).toMatch(
      /inside/,
    );
  });

  it("refuses a workspace that contains the agent's code or config", () => {
    expect(
      workspaceLayoutError("c:\\users\\x\\appdata\\local\\programs", codeDirs),
    ).toMatch(/contains/);
    expect(
      workspaceLayoutError("C:\\repo\\desktop", [
        "C:\\repo\\desktop\\resources\\agent",
        "C:\\repo\\desktop\\build\\gemini",
        "C:\\repo\\desktop\\build\\node",
      ]),
    ).toMatch(/contains/);
  });
});

describe("isInside", () => {
  it("is true for the folder itself and anything under it, ignoring case", () => {
    expect(isInside("C:\\A\\b", "C:\\a")).toBe(true);
    expect(isInside("C:\\a", "C:\\a\\")).toBe(true);
    expect(isInside("C:\\a\\b\\c", "C:\\A\\B")).toBe(true);
  });

  it("is false for siblings that share a prefix and for other folders", () => {
    expect(isInside("C:\\ab", "C:\\a")).toBe(false);
    expect(isInside("C:\\a", "C:\\a\\b")).toBe(false);
    expect(isInside("D:\\a", "C:\\a")).toBe(false);
  });
});
