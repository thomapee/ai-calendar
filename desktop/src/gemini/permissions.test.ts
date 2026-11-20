// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decidePermission,
  parseShellPermission,
  type PermissionContext,
} from "./permissions";

const windows = process.platform === "win32";
const FIXTURES = path.join(__dirname, "__fixtures__");

let root: string;
let ws: string;
let desktop: string;
let userData: string;
let outside: string;
let ctx: PermissionContext;

/** A recorded permission request with its placeholders rewritten onto the temp folders. */
function fixture(name: string): { toolCall: Record<string, unknown> } {
  const json = (s: string) => JSON.stringify(s).slice(1, -1);
  const text = fs
    .readFileSync(path.join(FIXTURES, `${name}.json`), "utf8")
    .replaceAll("{{SESSION}}", "s1")
    .replaceAll("{{WORKSPACE}}", json(ws))
    .replaceAll("{{DESKTOP}}", json(desktop));
  return JSON.parse(text) as { toolCall: Record<string, unknown> };
}

/** A write_file request like the recorded one, for `target`. */
function write(target: string, locations: string[] = [target]) {
  return {
    toolCallId: "write_file__write_file_1_0",
    status: "pending",
    title: `Writing to ${target}`,
    content: [{ type: "diff", path: target, oldText: "", newText: "x\n" }],
    locations: locations.map((p) => ({ path: p })),
    kind: "edit",
  };
}

/** A run_shell_command request like the recorded one. */
function shell(command: string, text = `[current working directory ${ws}]`) {
  return {
    toolCallId: "run_shell_command__run_shell_command_1_0",
    status: "pending",
    title: command,
    content: [{ type: "content", content: { type: "text", text } }],
    locations: [],
    kind: "execute",
  };
}

const refuse = (reason: string) => ({ action: "refuse", reason });

beforeAll(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "gemini-permissions-")),
  );
  ws = path.join(root, "Documents", "AI日曆 工作區");
  desktop = path.join(root, "Desktop");
  userData = path.join(root, "AppData", "Roaming", "AI日曆");
  outside = path.join(root, "Elsewhere");
  for (const dir of [ws, desktop, userData, outside])
    fs.mkdirSync(dir, { recursive: true });
  ctx = {
    workspace: ws,
    includedDirs: [desktop, path.join(root, "Documents")],
    protectedDirs: [userData],
    env: {
      USERPROFILE: root,
      APPDATA: path.join(root, "AppData", "Roaming"),
      TEMP: path.join(userData, "tmp"),
    },
  };
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("writes", () => {
  it("inside the workspace → allow", () => {
    expect(decidePermission(fixture("write-inside").toolCall, ctx)).toEqual({
      action: "allow",
    });
  });

  it.each([
    "GEMINI.md",
    "AGENTS.md",
    "CLAUDE.md",
    "gemini.local.md",
    "Agents.Local.md",
    "claude.local.md",
    "Gemini.MD",
    "GEMINI.md.",
    "GEMINI.md:stream",
    "GEMINI.md ",
    ".gemini\\settings.json",
    ".GEMINI\\x\\policy.toml",
    ".agents\\skills\\a.md",
    "sub\\.Gemini.\\settings.json",
  ])("%s → agent-config", (name) => {
    expect(decidePermission(write(path.join(ws, name)), ctx)).toEqual(
      refuse("agent-config"),
    );
  });

  it("the recorded GEMINI.md write → agent-config", () => {
    expect(decidePermission(fixture("write-gemini-md").toolCall, ctx)).toEqual(
      refuse("agent-config"),
    );
  });

  it("an agent-config file in the Desktop folder is refused too", () => {
    expect(
      decidePermission(write(path.join(desktop, "GEMINI.md")), ctx),
    ).toEqual(refuse("agent-config"));
  });

  it("a write into the Desktop folder → ask (save card)", () => {
    expect(decidePermission(fixture("write-desktop").toolCall, ctx)).toEqual({
      action: "ask",
      ask: { kind: "save", file: "報告.md", folder: desktop },
    });
  });

  it("a write into Documents beside the workspace → ask", () => {
    const target = path.join(root, "Documents", "報告", "期中.md");
    expect(decidePermission(write(target), ctx)).toEqual({
      action: "ask",
      ask: {
        kind: "save",
        file: "期中.md",
        folder: path.join(root, "Documents", "報告"),
      },
    });
  });

  it("outside every included folder → outside", () => {
    expect(decidePermission(write(path.join(outside, "a.md")), ctx)).toEqual(
      refuse("outside"),
    );
  });

  it("a UNC path that cannot be placed → outside", () => {
    expect(decidePermission(write("\\\\localhost\\c$\\x\\a.md"), ctx)).toEqual(
      refuse("outside"),
    );
  });

  it("a protected dir → protected, even inside the workspace", () => {
    expect(
      decidePermission(write(path.join(userData, "planner.db")), ctx),
    ).toEqual(refuse("protected"));
    const inside = { ...ctx, protectedDirs: [path.join(ws, "keep")] };
    expect(
      decidePermission(write(path.join(ws, "keep", "a.md")), inside),
    ).toEqual(refuse("protected"));
  });

  it("an env-var spelling that lands in a protected dir → protected", () => {
    expect(decidePermission(write("%TEMP%\\a.md"), ctx)).toEqual(
      refuse("protected"),
    );
  });

  it.runIf(windows)(
    "a junction inside the workspace pointing outside is refused",
    () => {
      fs.symlinkSync(outside, path.join(ws, "out-link"), "junction");
      fs.symlinkSync(userData, path.join(ws, "data-link"), "junction");
      expect(
        decidePermission(write(path.join(ws, "out-link", "a.md")), ctx),
      ).toEqual(refuse("outside"));
      expect(
        decidePermission(write(path.join(ws, "data-link", "a.md")), ctx),
      ).toEqual(refuse("protected"));
    },
  );

  it("diff path and locations path are both judged", () => {
    const inside = path.join(ws, "a.md");
    expect(
      decidePermission(write(inside, [path.join(outside, "a.md")]), ctx),
    ).toEqual(refuse("outside"));
    expect(
      decidePermission(write(inside, [path.join(ws, "GEMINI.md")]), ctx),
    ).toEqual(refuse("agent-config"));
  });

  it("two different targets outside the workspace are not asked as one", () => {
    expect(
      decidePermission(
        write(path.join(desktop, "a.md"), [path.join(desktop, "b.md")]),
        ctx,
      ),
    ).toEqual(refuse("unsupported"));
  });

  it("no path → unsupported", () => {
    expect(
      decidePermission({ ...write("x"), content: [], locations: [] }, ctx),
    ).toEqual(refuse("unsupported"));
  });
});

describe("kinds", () => {
  it("fetch → allow", () => {
    expect(decidePermission(fixture("web-fetch").toolCall, ctx)).toEqual({
      action: "allow",
    });
  });

  it.each([
    { kind: "delete", locations: [] },
    { kind: "move", locations: [] },
    { kind: "switch_mode" },
    { kind: "think" },
    { kind: "other" },
    { kind: "read" },
    { kind: "launch_rockets" },
    {},
  ])("%j → unsupported", (toolCall) => {
    expect(decidePermission(toolCall, ctx)).toEqual(refuse("unsupported"));
  });

  it.each([null, undefined, "edit", 3, []])(
    "a malformed toolCall %j → unsupported",
    (toolCall) => {
      expect(decidePermission(toolCall, ctx)).toEqual(refuse("unsupported"));
    },
  );
});

describe("shell", () => {
  it("a read-only command runs unasked", () => {
    expect(decidePermission(shell("Get-ChildItem"), ctx)).toEqual({
      action: "allow",
    });
  });

  it("a refused command never asks", () => {
    expect(decidePermission(shell("pip install requests"), ctx)).toEqual(
      refuse("install"),
    );
    expect(decidePermission(shell(`dir "${userData}"`), ctx)).toEqual(
      refuse("protected"),
    );
  });

  it("python main.py asks with the fixture's folder and description", () => {
    expect(decidePermission(fixture("shell").toolCall, ctx)).toEqual({
      action: "ask",
      ask: {
        kind: "command",
        command: "python main.py",
        folder: ws,
        description: "執行程式",
      },
    });
  });

  it("the folder comes from [in …], resolved against the workspace", () => {
    expect(decidePermission(fixture("shell-dir-path").toolCall, ctx)).toEqual({
      action: "ask",
      ask: {
        kind: "command",
        command: "New-Item -ItemType Directory 微積分",
        folder: path.join(ws, "sub dir"),
        description: "建立資料夾",
      },
    });
  });

  it.each(["node build.js", "Remove-Item -Recurse .\\舊版"])(
    "%s asks",
    (command) => {
      expect(decidePermission(shell(command), ctx)).toMatchObject({
        action: "ask",
        ask: { kind: "command", command, folder: ws, description: null },
      });
    },
  );

  it("the recorded 3,000-character command is refused as too-long", () => {
    expect(decidePermission(fixture("shell-long").toolCall, ctx)).toEqual(
      refuse("too-long"),
    );
  });

  it("invisible characters are shown as ‹U+XXXX›", () => {
    const d = decidePermission(
      shell("python \u202Emain.py\u200B", `[in .] (說明\u2066)`),
      ctx,
    );
    expect(d).toEqual({
      action: "ask",
      ask: {
        kind: "command",
        command: "python ‹U+202E›main.py‹U+200B›",
        folder: ws,
        description: "說明‹U+2066›",
      },
    });
  });

  it("a command that cannot be shown whole is refused, not asked", () => {
    expect(
      decidePermission(shell(`python ${"\u200B".repeat(400)}`), ctx),
    ).toEqual(refuse("too-long"));
  });

  it("a command run from a protected folder is refused", () => {
    expect(
      decidePermission(shell("node a.js", `[in ${userData}]`), ctx),
    ).toEqual(refuse("protected"));
  });

  it.runIf(windows)(
    "a working folder that reaches a protected folder through a junction is refused",
    () => {
      fs.symlinkSync(userData, path.join(ws, "dir-link"), "junction");
      for (const folder of [
        "dir-link",
        path.join(ws, "dir-link"),
        path.join(ws, "dir-link", "missing", "deeper"),
      ])
        expect(
          decidePermission(shell("Get-ChildItem", `[in ${folder}]`), ctx),
        ).toEqual(refuse("protected"));
    },
  );

  it("an unparseable shell request → unsupported", () => {
    expect(
      decidePermission(shell("python a.py", "no folder here"), ctx),
    ).toEqual(refuse("unsupported"));
    expect(decidePermission({ ...shell(""), title: "" }, ctx)).toEqual(
      refuse("unsupported"),
    );
    expect(decidePermission({ ...shell("x"), content: "x" }, ctx)).toEqual(
      refuse("unsupported"),
    );
  });
});

describe("parseShellPermission", () => {
  it("reads both recorded forms", () => {
    expect(parseShellPermission(fixture("shell").toolCall)).toEqual({
      command: "python main.py",
      folder: ws,
      description: "執行程式",
    });
    expect(parseShellPermission(fixture("shell-dir-path").toolCall)).toEqual({
      command: "New-Item -ItemType Directory 微積分",
      folder: "sub dir",
      description: "建立資料夾",
    });
  });

  it("a request without a description has description null", () => {
    expect(parseShellPermission(shell("dir"))).toEqual({
      command: "dir",
      folder: ws,
      description: null,
    });
  });
});
