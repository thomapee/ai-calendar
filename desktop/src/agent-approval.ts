import type { BrowserWindow } from "electron";
import { createDialogAsk } from "./approval-dialog";
import { startApprovalHost, type ApprovalHost } from "./approval-host";
import type { Log } from "./log";

/**
 * Starts the approval host for the agent: dialogs on the main window, its token on the log
 * redaction list. Not started at launch; the agent supervisor calls this (Task 7).
 */
export async function startAgentApprovalHost(opts: {
  log: Log;
  getWindow: () => BrowserWindow | null;
  onHello: (hello: { instance: string | undefined }) => void;
}): Promise<ApprovalHost> {
  const host = await startApprovalHost({
    onHello: opts.onHello,
    ask: createDialogAsk(opts.getWindow),
  });
  opts.log.addSecret(host.token);
  return host;
}
