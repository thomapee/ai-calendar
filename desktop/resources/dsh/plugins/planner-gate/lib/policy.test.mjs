// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decide,
  isEscalation,
  sessionKeys,
  touchesProtected,
} from "./policy.js";

// Created at collection time: it.each tables below interpolate these paths.
const root = realpathSync.native(
  mkdtempSync(path.join(os.tmpdir(), "planner-gate-policy-")),
);
const ws = path.join(root, "ws");
const outside = path.join(root, "elsewhere");
const userData = path.join(root, "Roaming");
const protectedDir = path.join(userData, "學習排程");
const dshHome = path.join(root, "Local", "學習排程", "dsh-home");
const ctx = {
  workspaceDir: ws,
  protectedDirs: [protectedDir, dshHome],
  cwd: ws,
  env: {
    APPDATA: userData,
    LOCALAPPDATA: path.join(root, "Local"),
    DSH_HOME: dshHome,
  },
};

beforeAll(() => {
  for (const d of [ws, outside, protectedDir, dshHome])
    mkdirSync(d, { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const patch = (...lines) => ({
  input: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n"),
});

describe("decide", () => {
  it.each([
    ["pwsh", { command: "Get-ChildItem" }],
    ["bash", { command: "ls" }],
    ["workflow", { script: "x" }],
    ["job_output", { job_id: "1" }],
    ["job_kill", { job_id: "1" }],
    ["job_list", {}],
  ])("asks without a session option for %s", (name, args) => {
    expect(decide(name, args, ctx)).toBe("ask-no-session");
  });

  it("runs writes, edits and patches inside the workspace", () => {
    expect(decide("write", { file_path: "notes\\a.md" }, ctx)).toBe("run");
    expect(
      decide("edit", { file_path: path.join(ws, "notes", "a.md") }, ctx),
    ).toBe("run");
    expect(
      decide(
        "apply_patch",
        patch("*** Add File: notes/b.md", "+hi", "*** Delete File: c.md"),
        ctx,
      ),
    ).toBe("run");
  });

  it("asks for a write inside the workspace whose .. resolves outside", () => {
    expect(
      decide("write", { file_path: "notes\\..\\..\\elsewhere\\a.md" }, ctx),
    ).toBe("ask");
  });

  it("asks for a write outside the workspace", () => {
    expect(
      decide("write", { file_path: path.join(outside, "a.md") }, ctx),
    ).toBe("ask");
    expect(
      decide(
        "apply_patch",
        patch(
          "*** Update File: notes/a.md",
          `*** Move to: ${path.join(outside, "a.md")}`,
        ),
        ctx,
      ),
    ).toBe("ask");
  });

  it("never offers the session option for a protected target", () => {
    for (const file_path of [
      "%APPDATA%\\學習排程\\planner.db",
      "$env:APPDATA\\學習排程\\planner.db",
      path.join(dshHome, "profiles", "web", "cordis.patch.yml"),
      "..\\Roaming\\學習排程\\planner.db",
    ])
      expect(decide("write", { file_path }, ctx)).toBe("ask-no-session");
  });

  it("asks without a session option for sandbox escalation requests", () => {
    const args = {
      file_path: "notes\\a.md",
      sandbox_permissions: "danger-full-access",
      justification: "x",
    };
    expect(isEscalation(args)).toBe(true);
    expect(decide("write", args, ctx)).toBe("ask-no-session");
    expect(
      decide(
        "pwsh",
        { command: "x", sandbox_permissions: "workspace-write" },
        ctx,
      ),
    ).toBe("ask-no-session");
    expect(isEscalation({ file_path: "a" })).toBe(false);
  });

  it("asks without a session option when a write names no target", () => {
    expect(decide("write", {}, ctx)).toBe("ask-no-session");
    expect(decide("apply_patch", { input: "garbage" }, ctx)).toBe(
      "ask-no-session",
    );
    expect(decide("edit", null, ctx)).toBe("ask-no-session");
  });

  it("treats every outside write as protected when the list is unknown", () => {
    expect(
      decide(
        "write",
        { file_path: path.join(outside, "a.md") },
        { ...ctx, protectedDirs: null },
      ),
    ).toBe("ask-no-session");
  });

  it("asks for every write when no workspace is configured", () => {
    expect(
      decide(
        "write",
        { file_path: "notes\\a.md" },
        { ...ctx, workspaceDir: undefined },
      ),
    ).toBe("ask");
  });

  it.each([
    ["read", { file_path: "%APPDATA%\\學習排程\\planner.db" }],
    ["glob", { pattern: "**/*" }],
    ["grep", { pattern: "x" }],
    ["web_fetch", { url: "https://example.com" }],
    ["mcp__planner__get_today", {}],
  ])("runs %s", (name, args) => {
    expect(decide(name, args, ctx)).toBe("run");
  });
});

describe("touchesProtected", () => {
  const dirs = () => ctx.protectedDirs;

  it("checks the resolved write target", () => {
    expect(
      touchesProtected(
        "write",
        { file_path: "%APPDATA%\\學習排程\\x" },
        dirs(),
        ctx,
      ),
    ).toBe(true);
    expect(
      touchesProtected(
        "write",
        { file_path: path.join(outside, "x") },
        dirs(),
        ctx,
      ),
    ).toBe(false);
  });

  it.each([
    "Remove-Item $env:APPDATA\\學習排程\\planner.db",
    "type %LOCALAPPDATA%\\x",
    "Get-Content ${env:DSH_HOME}/profiles",
    `Set-Content '${protectedDir.toUpperCase()}\\a' x`,
    `cat ${protectedDir.replaceAll("\\", "/")}/planner.db`,
    "[Environment]::GetFolderPath('ApplicationData')",
    "Remove-Item ~\\..\\Roaming\\學習排程\\planner.db",
  ])("flags a shell command that names a protected place: %s", (command) => {
    expect(touchesProtected("pwsh", { command }, dirs(), ctx)).toBe(true);
  });

  it("does not flag an ordinary shell command", () => {
    expect(
      touchesProtected("pwsh", { command: "Get-ChildItem notes" }, dirs(), ctx),
    ).toBe(false);
  });
});

describe("sessionKeys", () => {
  it("keys only the outside targets, by session, tool and resolved path", () => {
    const keys = sessionKeys(
      "s1",
      "apply_patch",
      patch(
        "*** Add File: notes/in.md",
        `*** Add File: ${path.join(outside, "OUT.md")}`,
      ),
      ctx,
    );
    expect(keys).toEqual([
      `s1\0apply_patch\0${path.join(outside, "OUT.md").toLowerCase()}`,
    ]);
  });
});
