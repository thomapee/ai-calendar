// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PATH_BUDGET_INSTALL_ROOT,
  checkPathBudget,
  longestRelativePath,
} from "./dsh-stage-lib.mjs";

const tmp = [];
function dir() {
  const d = mkdtempSync(path.join(os.tmpdir(), "dsh-stage-lib-"));
  tmp.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

function touch(root, rel) {
  const file = path.join(root, ...rel.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "x");
}

describe("longestRelativePath", () => {
  it("finds the longest file path relative to the directory", () => {
    const root = dir();
    touch(root, "a.js");
    touch(root, "pkg/index.js");
    touch(root, "pkg/node_modules/deep/lib/file.js");
    touch(root, "other/x.js");
    const { path: p, length } = longestRelativePath(root);
    expect(p).toBe(path.join("pkg", "node_modules", "deep", "lib", "file.js"));
    expect(length).toBe(p.length);
  });

  it("counts an empty directory as a path too", () => {
    const root = dir();
    mkdirSync(path.join(root, "empty", "nested"), { recursive: true });
    touch(root, "a.js");
    expect(longestRelativePath(root).path).toBe(path.join("empty", "nested"));
  });

  it("returns an empty result for an empty directory", () => {
    expect(longestRelativePath(dir())).toEqual({ path: "", length: 0 });
  });
});

describe("checkPathBudget", () => {
  const root = String.raw`C:\install\dsh`;
  const sep = 1;
  // installRoot + separator + relative path must be at most 259 characters.
  it("accepts a path exactly at the limit", () => {
    const length = 259 - root.length - sep;
    expect(checkPathBudget(root, { path: "p", length })).toBeNull();
  });

  it("rejects a path one character over the limit", () => {
    const length = 259 - root.length - sep + 1;
    expect(checkPathBudget(root, { path: "p", length })).toMatch(/259/);
  });

  it("names the offending path in the error", () => {
    const message = checkPathBudget(root, {
      path: String.raw`very\long`,
      length: 400,
    });
    expect(message).toContain(String.raw`very\long`);
  });

  it("passes the real install root with the spike's 175-character path", () => {
    expect(
      checkPathBudget(PATH_BUDGET_INSTALL_ROOT, { path: "p", length: 175 }),
    ).toBeNull();
  });

  it("uses a worst-case install root with a 20-character user name", () => {
    expect(PATH_BUDGET_INSTALL_ROOT).toBe(
      String.raw`C:\Users\uuuuuuuuuuuuuuuuuuuu\AppData\Local\Programs\student-planner\resources\dsh`,
    );
    expect(PATH_BUDGET_INSTALL_ROOT).toHaveLength(82);
  });
});
