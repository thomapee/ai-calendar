// @vitest-environment node
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isInside } from "../workspace";
import { expandVars, resolveTarget, targetCandidates } from "./targets";

const windows = process.platform === "win32";
const BS = "\\";
let root: string;
let ws: string;
let userData: string;
let protectedDir: string;
let env: Record<string, string>;

beforeAll(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "gemini-targets-")),
  );
  ws = path.join(root, "ws");
  userData = path.join(root, "Roaming");
  protectedDir = path.join(userData, "AI日曆");
  fs.mkdirSync(path.join(ws, "notes"), { recursive: true });
  fs.mkdirSync(protectedDir, { recursive: true });
  env = { APPDATA: userData, Path: "x" };
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("expandVars", () => {
  it("expands %VAR%, $env:VAR and ${env:VAR} case-insensitively", () => {
    const e = { APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
    expect(expandVars("%APPDATA%\\AI日曆\\planner.db", e)).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\AI日曆\\planner.db",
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
});

describe("resolveTarget", () => {
  it("resolves a relative path against the working directory", () => {
    const t = resolveTarget("notes\\a.md", ws);
    expect(t).toBe(path.join(ws, "notes", "a.md"));
    expect(isInside(t ?? "", ws)).toBe(true);
  });

  it("follows ..\\..\\ out of the workspace", () => {
    const t = resolveTarget("notes\\..\\..\\Roaming\\AI日曆\\planner.db", ws)!;
    expect(isInside(t, ws)).toBe(false);
    expect(isInside(t, protectedDir)).toBe(true);
  });

  it("expands only a leading ~", () => {
    expect(resolveTarget("~\\a.txt", ws)).toBe(
      path.join(fs.realpathSync.native(os.homedir()), "a.txt"),
    );
    expect(resolveTarget("~x\\a.txt", ws)).toBe(path.join(ws, "~x", "a.txt"));
    expect(resolveTarget("%APPDATA%\\x", ws)).toBe(
      path.join(ws, "%APPDATA%", "x"),
    );
  });

  it("realpaths the nearest existing ancestor of a missing target", () => {
    expect(resolveTarget("new\\deep\\file.md", ws)).toBe(
      path.join(ws, "new", "deep", "file.md"),
    );
  });

  it("returns null for a relative path when the working directory is unknown", () => {
    expect(resolveTarget("notes\\a.md", undefined)).toBeNull();
    expect(resolveTarget("\\x\\a.md", undefined)).toBeNull();
    expect(resolveTarget("C:a.md", undefined)).toBeNull();
    expect(resolveTarget(path.join(ws, "a.md"), undefined)).toBe(
      path.join(ws, "a.md"),
    );
  });

  it.runIf(windows)("canonicalizes a \\\\?\\ prefix through realpath", () => {
    const t = resolveTarget(
      "\\\\?\\" + path.join(ws, "notes", "..", "..", "x.txt"),
      root,
    )!;
    expect(t).toBe(path.join(root, "x.txt"));
    expect(isInside(t, ws)).toBe(false);
  });

  it.runIf(windows)(
    "returns null for device and UNC paths realpath cannot place",
    () => {
      expect(
        resolveTarget(
          [BS + BS + "?", "GLOBALROOT", "Device", "NoSuchDevice", "x"].join(BS),
          ws,
        ),
      ).toBeNull();
      expect(
        resolveTarget(BS + BS + "localhost" + BS + "c$" + BS + "x.txt", ws),
      ).toBeNull();
    },
  );

  it.runIf(windows)(
    "resolves a junction in the workspace that points at a protected folder",
    () => {
      fs.symlinkSync(protectedDir, path.join(ws, "link"), "junction");
      const t = resolveTarget("link\\planner.db", ws)!;
      expect(isInside(t, ws)).toBe(false);
      expect(isInside(t, protectedDir)).toBe(true);
    },
  );

  it.runIf(windows)("resolves an 8.3 short name", (ctx) => {
    const long = path.join(root, "Protected Folder Long Name");
    fs.mkdirSync(long);
    const short = execSync(`for %I in ("${long}") do @echo %~sI`, {
      encoding: "utf8",
      shell: "cmd.exe",
    }).trim();
    if (short.toLowerCase() === long.toLowerCase()) {
      ctx.skip(); // 8.3 names are disabled on this volume
      return;
    }
    const t = resolveTarget(short + "\\planner.db", ws)!;
    expect(t).toBe(path.join(long, "planner.db"));
  });
});

describe("targetCandidates", () => {
  it("adds the env-expanded spelling as a second candidate", () => {
    expect(targetCandidates("%APPDATA%\\AI日曆\\planner.db", ws, env)).toEqual([
      path.join(ws, "%APPDATA%", "AI日曆", "planner.db"),
      path.join(protectedDir, "planner.db"),
    ]);
    expect(targetCandidates("notes\\a.md", ws, env)).toEqual([
      path.join(ws, "notes", "a.md"),
    ]);
  });
});
