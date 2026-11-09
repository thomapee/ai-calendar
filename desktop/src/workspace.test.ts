import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WORKSPACE_MARKER,
  WORKSPACE_NAME,
  ensureWorkspace,
  isInside,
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
