// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decide,
  isEscalation,
  loadsAsInstructions,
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
    ["str_replace_editor", { command: "create", path: "notes\\a.md" }],
    ["terminal_write", { input: "x" }],
    ["plugin_manager", { action: "install" }],
    ["schedule_create", {}],
    ["run_code", { code: "1" }],
    ["create_worktree", {}],
    ["load_workspace_dependencies", {}],
    ["spawn_teammate", {}],
    ["subagent", { prompt: "x" }],
    ["subagent_fork", { prompt: "x" }],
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

// The reviewer's probe layout: workspace under Documents, userData under AppData\Roaming.
describe("writes resolved the way dsh writes them", () => {
  const BS = "\\";
  const home = path.join(root, "home");
  const pws = path.join(home, "Documents", "ws");
  const appdata = path.join(home, "AppData", "Roaming");
  const prot = path.join(appdata, "學習排程");
  const pctx = {
    workspaceDir: pws,
    protectedDirs: [prot],
    cwd: pws,
    env: { APPDATA: appdata },
  };
  beforeAll(() => {
    mkdirSync(pws, { recursive: true });
    mkdirSync(prot, { recursive: true });
  });
  const write = (file_path, c = pctx) => decide("write", { file_path }, c);

  it("decides on dsh's literal path when a variable sits mid-path", () => {
    const mid = [
      "x",
      "%APPDATA%",
      "..",
      "..",
      "..",
      "..",
      "AppData",
      "Roaming",
      "學習排程",
      "planner.db",
    ].join(BS);
    expect(path.win32.resolve(pws, mid)).toBe(path.join(prot, "planner.db"));
    expect(write(mid)).toBe("ask-no-session");
    expect(touchesProtected("write", { file_path: mid }, [prot], pctx)).toBe(
      true,
    );
  });

  it("decides on dsh's literal path for a leading variable followed by ..", () => {
    const p = [
      "%APPDATA%",
      "..",
      "..",
      "..",
      "AppData",
      "Roaming",
      "學習排程",
      "planner.db",
    ].join(BS);
    expect(path.win32.resolve(pws, p)).toBe(path.join(prot, "planner.db"));
    expect(write(p)).toBe("ask-no-session");
  });

  it("still asks when only the env-expanded spelling leaves the workspace", () => {
    expect(write("%APPDATA%\\學習排程\\planner.db")).toBe("ask-no-session");
    const temp = { ...pctx, env: { TEMP: outside } };
    expect(write("%TEMP%\\x.txt", temp)).toBe("ask");
  });

  it("marks an escalation protected from the same candidates", () => {
    const args = {
      file_path: "%APPDATA%\\學習排程\\planner.db",
      sandbox_permissions: "danger-full-access",
      justification: "j",
    };
    expect(touchesProtected("write", args, [prot], pctx)).toBe(true);
  });

  it.runIf(process.platform === "win32")(
    "asks without a session option for GLOBALROOT and Volume{guid} spellings",
    (t) => {
      const rest = prot.slice(3); // drop "C:\"
      const globalRoot = Array.from({ length: 16 }, (_, n) =>
        [
          BS + BS + "?",
          "GLOBALROOT",
          "Device",
          `HarddiskVolume${n + 1}`,
          rest,
        ].join(BS),
      ).find((p) => existsSync(p));
      const volume = execFileSync("mountvol", [prot.slice(0, 3), "/L"], {
        encoding: "utf8",
      })
        .trim()
        .replace(/\\$/, "");
      if (!globalRoot || !volume.startsWith(BS + BS + "?" + BS + "Volume{"))
        return t.skip();
      expect(write(globalRoot + BS + "planner.db")).toBe("ask-no-session");
      expect(write([volume, rest, "victim.txt"].join(BS))).toBe(
        "ask-no-session",
      );
    },
  );

  it("asks without a session option for a path realpath cannot place", () => {
    const dev = [
      BS + BS + "?",
      "GLOBALROOT",
      "Device",
      "NoSuchDevice",
      "x",
    ].join(BS);
    expect(write(dev)).toBe("ask-no-session");
    expect(touchesProtected("write", { file_path: dev }, [prot], pctx)).toBe(
      true,
    );
    expect(write([BS + "", "localhost", "c$", "x"].join(BS))).toBe(
      "ask-no-session",
    );
  });

  it("asks without a session option for a relative path when the working directory is unknown", () => {
    const noCwd = { ...pctx, cwd: undefined };
    expect(write("notes\\a.md", noCwd)).toBe("ask-no-session");
    expect(write(path.join(pws, "a.md"), noCwd)).toBe("run");
  });

  it("reads only file_path, the one path argument dsh's write and edit accept", () => {
    const args = { file_path: "in.txt", path: path.join(prot, "z") };
    expect(decide("write", args, pctx)).toBe("run");
  });
});

describe("apply_patch headers parsed the way dsh parses them", () => {
  const p = (...lines) =>
    decide("apply_patch", { input: lines.join("\n") }, ctx);
  const prot = path.join(protectedDir, "x");

  it("finds an indented header", () => {
    expect(
      p(
        "*** Begin Patch",
        "*** Add File: notes/in.txt",
        "+x",
        "  *** Add File: " + prot,
        "+y",
        "*** End Patch",
      ),
    ).toBe("ask-no-session");
    expect(
      p(
        "*** Begin Patch",
        "\u3000*** Delete File: " + path.join(outside, "a"),
        "*** End Patch",
      ),
    ).toBe("ask");
  });

  it("finds a Move to target in a CRLF patch", () => {
    const input = [
      "*** Begin Patch",
      "*** Update File: notes/a.md",
      "*** Move to: " + prot,
      "@@",
      "-a",
      "+b",
      "*** End Patch",
    ].join("\r\n");
    expect(decide("apply_patch", { input }, ctx)).toBe("ask-no-session");
  });

  it("accepts dsh's heredoc wrapper", () => {
    expect(
      p(
        "<<'EOF'",
        "*** Begin Patch",
        "*** Add File: notes/x.md",
        "+a",
        "*** End Patch",
        "EOF",
      ),
    ).toBe("run");
  });

  it("runs a Markdown edit whose context lines start with *** after a space", () => {
    // dsh only trimEnds lines inside an update, so these are context lines, not headers.
    const update = ["*** Begin Patch", "*** Update File: notes/a.md", "@@"];
    expect(
      p(
        ...update,
        " ***重點***",
        " ***",
        " *** Add File: " + prot,
        "-old",
        "+new",
        "*** End Patch",
      ),
    ).toBe("run");
  });

  it("asks without a session option for any *** line it does not recognise", () => {
    const update = ["*** Begin Patch", "*** Update File: notes/a.md", "@@"];
    expect(p(...update, "***Copy: " + prot, "+b", "*** End Patch")).toBe(
      "ask-no-session",
    );
    expect(
      p(...update, "-a", "+b", "*** Move to: " + prot, "*** End Patch"),
    ).toBe("ask-no-session");
    expect(
      p("*** Begin Patch", "*** Copy File: notes/a.md", "*** End Patch"),
    ).toBe("ask-no-session");
    expect(p(...update, "-a", "+b", "*** End of File", "*** End Patch")).toBe(
      "run",
    );
  });
});

// The gate's own code and config (desktop/src/dsh/paths.ts `codeDirs`) are on the
// protected list, so a write there carries the warning and is never remembered.
describe("the gate's own code", () => {
  const resources = path.join(root, "Programs", "student-planner", "resources");
  const configDir = path.join(resources, "dsh-config");
  const codeCtx = {
    ...ctx,
    protectedDirs: [
      ...ctx.protectedDirs,
      configDir,
      path.join(resources, "dsh"),
      path.join(resources, "node"),
      resources,
    ],
  };

  it.each([
    path.join(configDir, "plugins", "planner-gate", "lib", "policy.js"),
    path.join(configDir, "plugins", "planner-ui", "client.js"),
    path.join(configDir, "planner.patch.yml"),
    path.join(resources, "dsh", "node_modules", "@deepseek-ai", "x.js"),
    path.join(resources, "node", "node.exe"),
    path.join(resources, "app.asar"),
  ])("asks without a session option and marks %s protected", (file_path) => {
    expect(decide("write", { file_path }, codeCtx)).toBe("ask-no-session");
    expect(
      touchesProtected("write", { file_path }, codeCtx.protectedDirs, codeCtx),
    ).toBe(true);
    expect(sessionKeys("s1", "write", { file_path }, codeCtx)).toHaveLength(1);
  });
});

// Files dsh loads from the workspace as instructions or skills. See README
// "Files dsh loads" for the loaders' file:line.
describe("writes dsh loads as instructions or skills", () => {
  const wctx = { ...ctx, env: { ...ctx.env, NAME: "AGENTS.md" } };

  it.each([
    "AGENTS.md",
    "CLAUDE.md",
    "AGENTS.local.md",
    "CLAUDE.local.md",
    "agents.md",
    "Claude.Local.MD",
    "英國文學\\AGENTS.md",
    "英國文學/第一週/claude.md",
    path.join(ws, "AGENTS.md"),
    "AGENTS.md.",
    "AGENTS.md ",
    "AGENTS.md::$DATA",
    ".dsh\\skills\\x\\SKILL.md",
    ".agents/skills/x/SKILL.md",
    ".DSH\\skills\\x\\SKILL.md",
    ".Agents\\skills\\x\\notes.md",
    ".dsh.\\skills\\x\\SKILL.md",
    ".dsh::$INDEX_ALLOCATION\\skills\\x\\SKILL.md",
    "英國文學\\.dsh\\skills\\x\\SKILL.md",
    ".dsh\\settings.json",
    "notes\\%NAME%",
  ])("asks without a session option for %s", (file_path) => {
    for (const tool of ["write", "edit"])
      expect(decide(tool, { file_path }, wctx)).toBe("ask-no-session");
    expect(loadsAsInstructions("write", { file_path }, wctx)).toBe(true);
  });

  it("asks for apply_patch adds, updates, deletes and moves onto those files", () => {
    for (const lines of [
      ["*** Add File: AGENTS.md", "+x"],
      ["*** Update File: claude.local.md", "@@", "-a", "+b"],
      ["*** Delete File: .agents/skills/x/SKILL.md"],
      [
        "*** Update File: notes/a.md",
        "*** Move to: AGENTS.md",
        "@@",
        "-a",
        "+b",
      ],
      [
        "*** Update File: AGENTS.md",
        "*** Move to: notes/a.md",
        "@@",
        "-a",
        "+b",
      ],
    ]) {
      expect(decide("apply_patch", patch(...lines), wctx)).toBe(
        "ask-no-session",
      );
      expect(loadsAsInstructions("apply_patch", patch(...lines), wctx)).toBe(
        true,
      );
    }
  });

  it("asks without a session option outside the workspace too", () => {
    const file_path = path.join(outside, "AGENTS.md");
    expect(decide("write", { file_path }, wctx)).toBe("ask-no-session");
    expect(
      touchesProtected("write", { file_path }, ctx.protectedDirs, wctx),
    ).toBe(false);
  });

  it.runIf(process.platform === "win32")(
    "resolves an existing file's 8.3 short name to the name dsh loads",
    (t) => {
      mkdirSync(path.join(ws, "long folder name"), { recursive: true });
      const real = path.join(ws, "long folder name", "AGENTS.local.md");
      writeFileSync(real, "x");
      const short = execFileSync(
        "cmd",
        ["/d", "/s", "/c", `"for %I in ("${real}") do @echo %~sI"`],
        { encoding: "utf8", windowsVerbatimArguments: true },
      ).trim();
      if (path.basename(short).toLowerCase() === "agents.local.md")
        return t.skip(); // 8.3 names are off on this volume
      expect(decide("write", { file_path: short }, wctx)).toBe(
        "ask-no-session",
      );
    },
  );

  it.each([
    "英國文學/大綱.md",
    "英國文學\\AGENTS.md.bak",
    "agents-notes.md",
    "MY-AGENTS.md",
    "dsh\\skills\\a.md",
    "agents\\skills\\a.md",
    ".dshrc\\a.md",
  ])("still runs %s without asking", (file_path) => {
    expect(decide("write", { file_path }, wctx)).toBe("run");
    expect(loadsAsInstructions("write", { file_path }, wctx)).toBe(false);
  });

  it("does not apply to tools that do not write", () => {
    expect(decide("read", { file_path: "AGENTS.md" }, wctx)).toBe("run");
    expect(loadsAsInstructions("read", { file_path: "AGENTS.md" }, wctx)).toBe(
      false,
    );
  });
});
