// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildDialog,
  MAX_DISPLAY_CHARS,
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
  ])("rejects %s", (_name, value) => {
    expect(parseApprovalRequest(value)).toBeNull();
  });

  it("caps long strings and marks the request truncated", () => {
    const r = req({ args: { command: "a".repeat(MAX_DISPLAY_CHARS + 5) } });
    expect((r.args.command as string).length).toBe(MAX_DISPLAY_CHARS);
    expect(r.truncated).toBe(true);
  });
});

describe("buildDialog", () => {
  it("shows a pwsh command and folder, without a session option", () => {
    const spec = buildDialog(
      req({
        toolName: "pwsh",
        kind: "ask-no-session",
        args: { command: "Get-Date", workdir: "C:\\work" },
      }),
    );
    expect(spec.title).toBe("隨時問想要執行動作");
    expect(spec.message).toContain("執行指令");
    expect(spec.message).toContain("Get-Date");
    expect(spec.message).toContain("C:\\work");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("never offers a session allow for pwsh even if the kind says ask", () => {
    const spec = buildDialog(
      req({ toolName: "pwsh", args: { command: "dir" } }),
    );
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("offers the session allow for an out-of-workspace write", () => {
    const spec = buildDialog(req());
    expect(spec.message).toContain("寫入工作區以外的檔案");
    expect(spec.message).toContain("notes.txt");
    expect(spec.buttons).toEqual(["允許一次", "這次對話都允許", "拒絕"]);
    expect(spec.defaultId).toBe(2);
    expect(spec.cancelId).toBe(2);
  });

  it("words an escalation and offers no session allow", () => {
    const spec = buildDialog(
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
    const spec = buildDialog(req({ protected: true }));
    expect(spec.message).toContain("⚠ 這會動到學習排程自己的資料");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("says when the content was cut and drops the session option", () => {
    const spec = buildDialog(req({ truncated: true }));
    expect(spec.message).toContain("（內容過長，已截斷顯示）");
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });

  it("names any other tool", () => {
    const spec = buildDialog(
      req({ toolName: "workflow", kind: "ask-no-session", args: {} }),
    );
    expect(buildDialog(req({ toolName: "plugin_manager" })).message).toContain(
      "執行工具：plugin_manager",
    );
    expect(spec.buttons).toEqual(["允許一次", "拒絕"]);
  });
});

describe("outcomeForButton", () => {
  const ask: ApprovalRequest = req();
  const spec = buildDialog(ask);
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
