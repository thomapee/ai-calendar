// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildDialog,
  MAX_DISPLAY_CHARS,
  offersSessionAllow,
  outcomeForButton,
  parseApprovalRequest,
  type ApprovalRequest,
} from "./approval-request";

const body = (over: Record<string, unknown> = {}) => ({
  sessionId: "s1",
  toolName: "write",
  callId: "c1",
  args: { file_path: "C:\\Users\\me\\notes.txt" },
  truncated: false,
  kind: "ask",
  protected: false,
  ...over,
});
const dlg = (r: ApprovalRequest) => {
  const spec = buildDialog(r);
  expect(spec).not.toBeNull();
  return spec!;
};
const req = (over: Record<string, unknown> = {}) =>
  parseApprovalRequest(body(over))!;

describe("parseApprovalRequest", () => {
  it("accepts a valid body", () => {
    expect(parseApprovalRequest(body())).toMatchObject({
      toolName: "write",
      kind: "ask",
    });
  });

  it.each([
    ["null", null],
    ["array", []],
    ["null args", body({ args: null })],
    ["array args", body({ args: [] })],
    ["unknown kind", body({ kind: "allow" })],
    ["missing session", body({ sessionId: undefined })],
    ["empty tool", body({ toolName: "" })],
    ["huge tool name", body({ toolName: "x".repeat(500) })],
    ["non-boolean truncated", body({ truncated: "no" })],
    ["non-boolean protected", body({ protected: 1 })],
    ["non-boolean instructions", body({ instructions: "yes" })],
  ])("rejects %s", (_name, value) => {
    expect(parseApprovalRequest(value)).toBeNull();
  });

  it("reads instructions, false when absent", () => {
    expect(req().instructions).toBe(false);
    expect(req({ instructions: true }).instructions).toBe(true);
  });

  it("caps long strings and marks the request truncated", () => {
    const r = req({ args: { command: "a".repeat(MAX_DISPLAY_CHARS + 5) } });
    expect((r.args.command as string).length).toBe(MAX_DISPLAY_CHARS);
    expect(r.truncated).toBe(true);
  });
});

describe("buildDialog", () => {
  it("shows a pwsh command and folder, without a session option", () => {
    const spec = dlg(
      req({
        toolName: "pwsh",
        kind: "ask-no-session",
        args: { command: "Get-Date", workdir: "C:\\work" },
      }),
    );
    expect(spec.title).toBe("AI 代理想要執行動作");
    expect(spec.message).toContain("執行指令");
    expect(spec.message).toContain("Get-Date");
    expect(spec.message).toContain("C:\\work");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("never offers a session allow for pwsh even if the kind says ask", () => {
    const spec = dlg(req({ toolName: "pwsh", args: { command: "dir" } }));
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("offers the session allow for an out-of-workspace write", () => {
    const spec = dlg(req());
    expect(spec.message).toContain("寫入工作區以外的檔案");
    expect(spec.message).toContain("notes.txt");
    expect(spec.buttons).toEqual(["允許一次", "這次對話都允許", "拒絕"]);
    expect(spec.defaultId).toBe(2);
    expect(spec.cancelId).toBe(2);
  });

  it("words an escalation and offers no session allow", () => {
    const spec = dlg(
      req({
        toolName: "pwsh",
        kind: "escalation",
        args: { command: "dir", sandbox_permissions: "require_escalated" },
      }),
    );
    expect(spec.message).toContain("在沙箱外執行（可以動到工作區以外的地方）");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("flags protected requests and drops the session option", () => {
    const spec = dlg(req({ protected: true }));
    expect(spec.message).toContain("⚠ 這會動到 AI日曆自己的資料");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("words a write dsh loads as instructions, with a warning and no session option", () => {
    const spec = dlg(
      req({
        kind: "ask-no-session",
        instructions: true,
        args: { file_path: "AGENTS.md" },
      }),
    );
    expect(spec.message).toContain(
      "⚠ AI 代理之後的每次對話都會讀取這個檔案，當成指示或技能",
    );
    expect(spec.message).toContain("寫入 AI 代理會自動讀取的檔案");
    expect(spec.message).not.toContain("寫入工作區以外的檔案");
    expect(spec.message).toContain("AGENTS.md");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
    const patch = dlg(
      req({
        toolName: "apply_patch",
        kind: "ask-no-session",
        instructions: true,
        args: {
          input: ["*** Begin Patch", "*** Add File: AGENTS.md", "+x"].join(
            "\n",
          ),
        },
      }),
    );
    expect(patch.message).toContain("寫入 AI 代理會自動讀取的檔案");
  });

  it("says when the content was cut and drops the session option", () => {
    const spec = dlg(req({ truncated: true }));
    expect(spec.message).toContain("（內容過長，已截斷顯示）");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("names any other tool and shows its arguments, without a session option", () => {
    const spec = dlg(
      req({ toolName: "plugin_manager", args: { action: "install" } }),
    );
    expect(spec.message).toContain("執行工具：plugin_manager");
    expect(spec.message).toContain("install");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("shows a job tool's arguments as they are, not as an unreadable command", () => {
    const spec = dlg(
      req({
        toolName: "job_kill",
        kind: "ask-no-session",
        args: { job_id: "j1", reason: "stuck" },
      }),
    );
    expect(spec.message).toContain("執行工具：job_kill");
    expect(spec.message).toContain("j1");
    expect(spec.message).not.toContain("無法解析內容");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("heads str_replace_editor as a tool, not as a write outside the workspace", () => {
    const spec = dlg(
      req({
        toolName: "str_replace_editor",
        kind: "ask-no-session",
        args: { command: "create", path: "notes.txt" },
      }),
    );
    expect(spec.message).toContain("執行工具：str_replace_editor");
    expect(spec.message).not.toContain("寫入工作區以外的檔案");
    expect(spec.message).toContain("notes.txt");
  });
});

describe("outcomeForButton", () => {
  const ask: ApprovalRequest = req();
  const spec = dlg(ask);
  it("maps buttons to outcomes", () => {
    expect(outcomeForButton(ask, spec, 0)).toBe("allowed-once");
    expect(outcomeForButton(ask, spec, 1)).toBe("allow-session");
    expect(outcomeForButton(ask, spec, 2)).toBe("rejected");
  });
  it("treats an unknown index as a rejection", () => {
    expect(outcomeForButton(ask, spec, 9)).toBe("rejected");
    expect(outcomeForButton(ask, spec, -1)).toBe("rejected");
  });
});

describe("display safety", () => {
  const REAL = "工作資料夾：C:\\real";
  const FAKE = "工作資料夾：C:\\safe";
  const WARN = "⚠ 這會動到 AI日曆自己的資料";
  const CUT = "（內容過長，已截斷顯示）";
  const pwsh = (command: string, over: Record<string, unknown> = {}) =>
    dlg(
      req({
        toolName: "pwsh",
        kind: "ask-no-session",
        args: { command, workdir: "C:\\real" },
        ...over,
      }),
    ).message;

  it("shows bidi, zero-width and control characters visibly", () => {
    const m = pwsh("echo \u202Eevil\u200B\u0007\u2066x\uFEFF\u061C");
    for (const code of ["202E", "200B", "0007", "2066", "FEFF", "061C"])
      expect(m).toContain(`‹U+${code}›`);
    expect(m).not.toMatch(/[\u202E\u200B\u0007\u2066\uFEFF\u061C]/);
  });

  it("keeps newline and tab in a command but escapes them in a path", () => {
    expect(pwsh("a\n\tb")).toContain("│ a\n│ \tb");
    const m = dlg(req({ args: { file_path: "C:\\a\nb\tc" } })).message;
    expect(m).toContain("‹U+000A›");
    expect(m).toContain("‹U+0009›");
  });

  it("shows leading and trailing whitespace", () => {
    expect(pwsh("  rm x \n")).toContain("‹U+0020›‹U+0020›rm x‹U+0020›‹U+000A›");
  });

  it("puts warnings and the real folder before the command block", () => {
    const m = pwsh("ls\n\n" + FAKE, { protected: true, truncated: true });
    const warn = m.indexOf(WARN);
    const cut = m.indexOf(CUT);
    const real = m.indexOf(REAL);
    expect(warn).toBeGreaterThanOrEqual(0);
    expect(cut).toBeGreaterThanOrEqual(0);
    expect(real).toBeGreaterThan(warn);
    expect(real).toBeGreaterThan(cut);
    expect(m.indexOf("│ " + FAKE)).toBeGreaterThan(real);
    expect(m.indexOf(FAKE)).toBe(m.indexOf("│ " + FAKE) + 2);
  });

  it("puts the escalation line first, before the folder and command", () => {
    const m = dlg(
      req({
        toolName: "pwsh",
        kind: "escalation",
        args: { command: "dir", workdir: "C:\\real" },
      }),
    ).message;
    expect(m.indexOf("在沙箱外執行")).toBeLessThan(m.indexOf(REAL));
    expect(m.indexOf(REAL)).toBeLessThan(m.indexOf("│ dir"));
  });

  it("cannot push the folder and warnings away with many newlines", () => {
    const m = pwsh("\n".repeat(5000) + "x\n".repeat(5000), { protected: true });
    expect(m.indexOf(WARN)).toBeLessThan(m.indexOf(REAL));
    expect(m.indexOf(REAL)).toBeLessThan(m.indexOf("│ "));
    expect(m.length).toBeLessThan(2000 * 8 + 500);
  });

  it("escapes newlines in the working folder so it cannot fake a line", () => {
    const m = pwsh("ls", {
      args: { command: "ls", workdir: "C:\\w\n" + WARN },
    });
    expect(m.split("\n").filter((l) => l.startsWith(WARN))).toEqual([]);
  });

  it("caps the block at 2000 characters, marks it cut, drops the session", () => {
    const spec = dlg(req({ args: { file_path: "a".repeat(2500) } }));
    expect(spec.message).toContain(CUT);
    expect(spec.message).not.toContain("a".repeat(2001));
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("does not mark a block that fits", () => {
    const spec = dlg(req({ args: { file_path: "a".repeat(2000) } }));
    expect(spec.message).not.toContain(CUT);
    expect(spec.buttons).toContain("這次對話都允許");
  });

  it("shows apply_patch header lines only, sanitised", () => {
    const input = [
      "*** Begin Patch",
      "*** Add File: C:\\out\\a.txt",
      "+secret body",
      "*** Update File: C:\\out\\\u202Eb.txt",
      "*** Move to: C:\\out\\c.txt",
      "*** Delete File: C:\\out\\d.txt",
      "*** End Patch",
    ].join("\n");
    const spec = dlg(req({ toolName: "apply_patch", args: { input } }));
    expect(spec.message).toContain("寫入工作區以外的檔案");
    expect(spec.message).toContain("*** Add File: C:\\out\\a.txt");
    expect(spec.message).toContain("*** Move to: C:\\out\\c.txt");
    expect(spec.message).toContain("*** Delete File: C:\\out\\d.txt");
    expect(spec.message).toContain("‹U+202E›b.txt");
    expect(spec.message).not.toContain("secret body");
  });

  it.each([
    ["pwsh without a command", "pwsh", { workdir: "C:\\w" }],
    ["pwsh with an empty command", "pwsh", { command: "" }],
    ["pwsh with a non-string command", "pwsh", { command: 7 }],
    ["write without a path", "write", { input: "x" }],
    ["edit with a blank path", "edit", { file_path: "  " }],
    ["apply_patch without headers", "apply_patch", { input: "+x" }],
  ])(
    "falls back to sanitised JSON and no session for %s",
    (_name, toolName, args) => {
      const spec = dlg(req({ toolName, args: { ...args, note: "n\u202E" } }));
      expect(spec.message).toContain('"note"');
      expect(spec.message).toContain("‹U+202E›");
      expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
    },
  );

  it("returns null when nothing at all can be shown", () => {
    for (const toolName of ["pwsh", "write", "edit", "apply_patch"])
      expect(buildDialog(req({ toolName, args: {} }))).toBeNull();
  });

  it("keeps a __proto__ key as data instead of setting the prototype", () => {
    const r = parseApprovalRequest(
      JSON.parse(
        '{"sessionId":"s","toolName":"write","callId":"c","truncated":false,"kind":"ask","protected":false,"args":{"__proto__":{"polluted":true},"file_path":"x"}}',
      ),
    )!;
    expect(Object.getPrototypeOf(r.args)).toBe(Object.prototype);
    expect((r.args as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.keys(r.args)).toContain("__proto__");
  });

  it("offers a session allow for a plain write only", () => {
    expect(offersSessionAllow(req())).toBe(true);
    expect(offersSessionAllow(req({ toolName: "plugin_manager" }))).toBe(false);
    expect(offersSessionAllow(req({ instructions: true }))).toBe(false);
  });
});
