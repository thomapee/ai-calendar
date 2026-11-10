// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  expandVars,
  isInside,
  resolveTarget,
  targetCandidates,
} from "./paths.js";

const windows = process.platform === "win32";
const BS = "\\";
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
});

describe("resolveTarget (the way dsh's write resolves)", () => {
  it("resolves a relative path against the working directory", () => {
    const t = resolveTarget("notes\\a.md", ws);
    expect(t).toBe(path.join(ws, "notes", "a.md"));
    expect(isInside(t, ws)).toBe(true);
  });

  it("follows ..\\..\\ out of the workspace", () => {
    const t = resolveTarget("notes\\..\\..\\Roaming\\學習排程\\planner.db", ws);
    expect(isInside(t, ws)).toBe(false);
    expect(isInside(t, protectedDir)).toBe(true);
  });

  it("expands only a leading ~, like dsh", () => {
    expect(resolveTarget("~\\a.txt", ws)).toBe(
      path.join(realpathSync.native(os.homedir()), "a.txt"),
    );
    expect(resolveTarget("~x\\a.txt", ws)).toBe(path.join(ws, "~x", "a.txt"));
    expect(resolveTarget("%APPDATA%\\x", ws)).toBe(
      path.join(ws, "%APPDATA%", "x"),
    );
  });

  it("compares case-insensitively and accepts forward slashes", () => {
    const t = resolveTarget(ws.toUpperCase() + "/NOTES/b.md", root);
    expect(isInside(t, ws)).toBe(true);
    expect(isInside(t, ws.toLowerCase() + "\\")).toBe(true);
    expect(isInside(path.join(root, "ws-other", "a"), ws)).toBe(false);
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
    );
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
      symlinkSync(protectedDir, path.join(ws, "link"), "junction");
      const t = resolveTarget("link\\planner.db", ws);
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
    const t = resolveTarget(short + "\\planner.db", ws);
    expect(t).toBe(path.join(long, "planner.db"));
    expect(isInside(t, long)).toBe(true);
  });

  it.runIf(windows)(
    "canonicalizes GLOBALROOT and Volume{guid} spellings of a protected file",
    (ctx) => {
      const rest = protectedDir.slice(3); // drop "C:\"
      const globalRoot = Array.from(
        { length: 16 },
        (_, n) =>
          [
            BS + BS + "?",
            "GLOBALROOT",
            "Device",
            `HarddiskVolume${n + 1}`,
          ].join(BS) +
          BS +
          rest,
      ).find((p) => existsSync(p));
      const volume = execFileSync(
        "mountvol",
        [protectedDir.slice(0, 3), "/L"],
        {
          encoding: "utf8",
        },
      )
        .trim()
        .replace(/\\$/, "");
      if (!globalRoot || !volume.startsWith("\\\\?\\Volume{")) {
        ctx.skip();
        return;
      }
      for (const dir of [globalRoot, volume + BS + rest]) {
        const t = resolveTarget(dir + BS + "planner.db", ws);
        expect(t).toBe(path.join(protectedDir, "planner.db"));
      }
    },
  );
});

describe("targetCandidates", () => {
  it("adds the env-expanded spelling as a second candidate", () => {
    const c = targetCandidates("%APPDATA%\\學習排程\\planner.db", ws, env);
    expect(c).toEqual([
      path.join(ws, "%APPDATA%", "學習排程", "planner.db"),
      path.join(protectedDir, "planner.db"),
    ]);
    expect(targetCandidates("notes\\a.md", ws, env)).toEqual([
      path.join(ws, "notes", "a.md"),
    ]);
  });
});
