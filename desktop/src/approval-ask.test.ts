// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createAsk } from "./approval-ask";
import { parseApprovalRequest } from "./approval-request";

const request = (over: Record<string, unknown> = {}) =>
  parseApprovalRequest({
    sessionId: "s",
    toolName: "write",
    callId: "c",
    args: { file_path: "C:\\out.txt" },
    truncated: false,
    kind: "ask",
    protected: false,
    ...over,
  })!;

function windowShim(minimized = false) {
  const calls: string[] = [];
  return {
    calls,
    isDestroyed: () => false,
    isMinimized: () => minimized,
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
  };
}

describe("createAsk", () => {
  it("rejects without a window and shows nothing", async () => {
    const showMessageBox = vi.fn();
    const ask = createAsk({ getWindow: () => null, showMessageBox });
    expect(await ask(request())).toBe("rejected");
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it("rejects when the window is destroyed", async () => {
    const win = { ...windowShim(), isDestroyed: () => true };
    const showMessageBox = vi.fn();
    const ask = createAsk({ getWindow: () => win, showMessageBox });
    expect(await ask(request())).toBe("rejected");
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it("restores a minimized window and focuses it before the dialog", async () => {
    const win = windowShim(true);
    const showMessageBox = vi.fn(() => {
      win.calls.push("dialog");
      return Promise.resolve({ response: 0 });
    });
    const ask = createAsk({ getWindow: () => win, showMessageBox });
    expect(await ask(request())).toBe("allowed-once");
    expect(win.calls).toEqual(["restore", "show", "focus", "dialog"]);
  });

  it("does not restore a window that is not minimized", async () => {
    const win = windowShim(false);
    const ask = createAsk({
      getWindow: () => win,
      showMessageBox: () => Promise.resolve({ response: 1 }),
    });
    expect(await ask(request())).toBe("allow-session");
    expect(win.calls).not.toContain("restore");
  });

  it("treats the reject button and a closed dialog as rejected", async () => {
    const ask = createAsk({
      getWindow: () => windowShim(),
      // Electron answers with cancelId (the last button) when the dialog is closed.
      showMessageBox: (_w, spec) =>
        Promise.resolve({ response: spec.cancelId }),
    });
    expect(await ask(request())).toBe("rejected");
  });

  it("rejects without a dialog when nothing can be shown", async () => {
    const showMessageBox = vi.fn();
    const ask = createAsk({ getWindow: () => windowShim(), showMessageBox });
    expect(await ask(request({ toolName: "pwsh", args: {} }))).toBe("rejected");
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it("passes the signal on and drops the answer once aborted", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const ask = createAsk({
      getWindow: () => windowShim(),
      showMessageBox: (_w, _spec, signal) => {
        seen = signal;
        controller.abort();
        return Promise.resolve({ response: 0 });
      },
    });
    expect(await ask(request(), controller.signal)).toBe("rejected");
    expect(seen).toBe(controller.signal);
  });

  it("does not open a dialog for an already aborted request", async () => {
    const controller = new AbortController();
    controller.abort();
    const showMessageBox = vi.fn();
    const ask = createAsk({ getWindow: () => windowShim(), showMessageBox });
    expect(await ask(request(), controller.signal)).toBe("rejected");
    expect(showMessageBox).not.toHaveBeenCalled();
  });
});
