// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandVars, isInside, resolveTarget } from "./paths.js";

const windows = process.platform === "win32";
let root, ws, userData, protectedDir, env;

beforeAll(() => {
  root = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), "planner-gate-paths-")),
  );
  ws = path.join(root, "ws");
  userData = path.join(root, "Roaming");
  protectedDir = path.join(userData, "學習排程");
  mkdirSync(path.join(ws, "notes"), { recursive: true });
  mkdirSync(protectedDir, { recursive: true });
  env = { APPDATA: userData, Path: "x" };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("expandVars", () => {
  it("expands %VAR%, $env:VAR and ${env:VAR} case-insensitively", () => {
    const e = { APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
    expect(expandVars("%APPDATA%\\學習排程\\planner.db", e)).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\學習排程\\planner.db",
    );
    expect(expandVars("$env:appdata\\x", e)).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\x",
    );
    expect(expandVars("${env:AppData}\\x", e)).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\x",
    );
    expect(expandVars("%appData%/x", e)).toBe(
      "C:\\Users\\a\\AppData\\Roaming/x",
    );
  });

  it("leaves unknown variables and lone percent signs as written", () => {
    expect(expandVars("%NOPE%\\100%.txt $env:NOPE", {})).toBe(
      "%NOPE%\\100%.txt $env:NOPE",
    );
  });

  it("expands a leading ~ to the home directory", () => {
    expect(expandVars("~\\a.txt", {})).toBe(path.join(os.homedir(), "a.txt"));
    expect(expandVars("a~\\b", {})).toBe("a~\\b");
  });
});

describe("resolveTarget", () => {
  it("resolves a relative path against the working directory", () => {
    const t = resolveTarget("notes\\a.md", ws, env);
    expect(t).toBe(path.join(ws, "notes", "a.md"));
    expect(isInside(t, ws)).toBe(true);
  });

  it("follows ..\\..\\ out of the workspace", () => {
    const t = resolveTarget(
      "notes\\..\\..\\Roaming\\學習排程\\planner.db",
      ws,
      env,
    );
    expect(isInside(t, ws)).toBe(false);
    expect(isInside(t, protectedDir)).toBe(true);
  });

  it("expands %APPDATA% and $env:APPDATA into the protected folder", () => {
    for (const p of [
      "%APPDATA%\\學習排程\\planner.db",
      "$env:APPDATA\\學習排程\\planner.db",
    ]) {
      const t = resolveTarget(p, ws, env);
      expect(isInside(t, protectedDir)).toBe(true);
    }
  });

  it("compares case-insensitively and accepts forward slashes", () => {
    const t = resolveTarget(ws.toUpperCase() + "/NOTES/b.md", root, env);
    expect(isInside(t, ws)).toBe(true);
    expect(isInside(t, ws.toLowerCase() + "\\")).toBe(true);
    expect(isInside(path.join(root, "ws-other", "a"), ws)).toBe(false);
  });

  it("realpaths the nearest existing ancestor of a missing target", () => {
    const t = resolveTarget("new\\deep\\file.md", ws, env);
    expect(t).toBe(path.join(ws, "new", "deep", "file.md"));
  });

  it("drops a \\\\?\\ device prefix before comparing", () => {
    const t = resolveTarget("\\\\?\\" + path.join(ws, "a.md"), root, env);
    expect(isInside(t, ws)).toBe(true);
  });

  it.runIf(windows)(
    "resolves a junction in the workspace that points at a protected folder",
    () => {
      symlinkSync(protectedDir, path.join(ws, "link"), "junction");
      const t = resolveTarget("link\\planner.db", ws, env);
      expect(isInside(t, ws)).toBe(false);
      expect(isInside(t, protectedDir)).toBe(true);
    },
  );

  it.runIf(windows)("resolves an 8.3 short name", (ctx) => {
    const long = path.join(root, "Protected Folder Long Name");
    mkdirSync(long);
    const short = execFileSync(
      "cmd.exe",
      ["/d", "/s", "/c", `"for %I in ("${long}") do @echo %~sI"`],
      { encoding: "utf8", windowsVerbatimArguments: true },
    ).trim();
    if (short.toLowerCase() === long.toLowerCase()) {
      ctx.skip(); // 8.3 names are disabled on this volume
      return;
    }
    const t = resolveTarget(short + "\\planner.db", ws, env);
    expect(t).toBe(path.join(long, "planner.db"));
    expect(isInside(t, long)).toBe(true);
  });
});
