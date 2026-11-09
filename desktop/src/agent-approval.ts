import type { BrowserWindow } from "electron";
import { createDialogAsk } from "./approval-dialog";
import { startApprovalHost, type ApprovalHost } from "./approval-host";
import { withTestAnswers, type ApprovalTestHook } from "./approval-test-hook";
import type { Log } from "./log";

/**
 * Starts the approval host for the agent: dialogs on the main window, its token on the log
 * redaction list. Not started at launch; the agent supervisor calls this (Task 7).
 */
export async function startAgentApprovalHost(opts: {
  log: Log;
  getWindow: () => BrowserWindow | null;
  onHello: (hello: { instance: string | undefined }) => void;
  /** Desktop test hooks only: queued answers stand in for the dialog. */
  testHook?: ApprovalTestHook;
}): Promise<ApprovalHost> {
  const dialogAsk = createDialogAsk(opts.getWindow);
  const host = await startApprovalHost({
    onHello: opts.onHello,
    ask: opts.testHook ? withTestAnswers(dialogAsk, opts.testHook) : dialogAsk,
  });
  opts.log.addSecret(host.token);
  if (opts.testHook) opts.testHook.hostToken = host.token;
  return host;
}
