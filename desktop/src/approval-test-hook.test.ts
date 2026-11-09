// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "./approval-request";
import { createApprovalTestHook, withTestAnswers } from "./approval-test-hook";

const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  sessionId: "s",
  toolName: "pwsh",
  callId: "c",
  args: { command: "Get-Date" },
  truncated: false,
  kind: "ask-no-session",
  protected: false,
  instructions: false,
  ...over,
});

describe("withTestAnswers", () => {
  it("answers from the queue in order and never shows the dialog", async () => {
    const dialog = vi.fn(() => Promise.resolve("allowed-once" as const));
    const hook = createApprovalTestHook();
    hook.answers.push("rejected", "allowed-once");
    const ask = withTestAnswers(dialog, hook);

    expect(await ask(request())).toBe("rejected");
    expect(await ask(request())).toBe("allowed-once");
    expect(dialog).not.toHaveBeenCalled();
    expect(hook.answers).toEqual([]);
  });

  it("falls back to the real dialog when nothing is queued", async () => {
    const dialog = vi.fn(() => Promise.resolve("rejected" as const));
    const hook = createApprovalTestHook();
    const ask = withTestAnswers(dialog, hook);
    const signal = new AbortController().signal;
    const req = request();

    expect(await ask(req, signal)).toBe("rejected");
    expect(dialog).toHaveBeenCalledWith(req, signal);
  });

  it("records each request's kind, tool and protected flag", async () => {
    const hook = createApprovalTestHook();
    hook.answers.push("rejected", "rejected");
    const ask = withTestAnswers(() => Promise.resolve("rejected"), hook);

    await ask(request());
    await ask(request({ toolName: "write", kind: "ask", protected: true }));
    expect(hook.seen).toEqual([
      { kind: "ask-no-session", toolName: "pwsh", protected: false },
      { kind: "ask", toolName: "write", protected: true },
    ]);
  });
});
