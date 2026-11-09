import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WORKSPACE_MARKER,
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

  it("creates 學習排程工作區 with its marker and returns the native real path", () => {
    const ws = ensureWorkspace(docs);
    expect(WORKSPACE_NAME).toBe("學習排程工作區");
    expect(ws).toBe(fs.realpathSync.native(path.join(docs, "學習排程工作區")));
    expect(fs.existsSync(path.join(ws, ".planner-workspace"))).toBe(true);
    expect(WORKSPACE_MARKER).toBe(".planner-workspace");
  });

  it("keeps the student's files and an existing marker", () => {
    const ws = ensureWorkspace(docs);
    fs.writeFileSync(path.join(ws, "notes.md"), "mine");
    fs.writeFileSync(path.join(ws, ".planner-workspace"), "kept");
    expect(ensureWorkspace(docs)).toBe(ws);
    expect(fs.readFileSync(path.join(ws, "notes.md"), "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(ws, ".planner-workspace"), "utf8")).toBe(
      "kept",
    );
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
    const userData = path.join(docs, "AppData", "學習排程");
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
  const userData = "C:\\Users\\X\\AppData\\Roaming\\學習排程";
  const dshHome = `${userData}\\dsh-home`;

  it("accepts a workspace apart from userData and the dsh home", () => {
    expect(
      workspaceLayoutError("C:\\Users\\X\\Documents\\學習排程工作區", [
        userData,
        dshHome,
      ]),
    ).toBeNull();
  });

  it("refuses a workspace inside userData or the dsh home", () => {
    expect(
      workspaceLayoutError(`${userData}\\ws`, [userData, dshHome]),
    ).toMatch(/inside/);
    expect(workspaceLayoutError(`${dshHome}\\ws`, [dshHome])).toMatch(/inside/);
  });

  it("refuses a workspace that contains userData or the dsh home (a junction to the user folder)", () => {
    expect(workspaceLayoutError("C:\\Users\\X", [userData, dshHome])).toMatch(
      /contains/,
    );
    expect(workspaceLayoutError("c:\\users\\x\\appdata", [dshHome])).toMatch(
      /contains/,
    );
    expect(workspaceLayoutError(userData, [userData])).not.toBeNull();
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
