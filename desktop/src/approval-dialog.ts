import { dialog, type BrowserWindow } from "electron";
import {
  buildDialog,
  outcomeForButton,
  type ApprovalOutcome,
  type ApprovalRequest,
} from "./approval-request";

/**
 * Builds the host's `ask`: a modal dialog on the main window, restored and focused first.
 * With no window the request is rejected, so nothing runs unapproved.
 */
export function createDialogAsk(
  getWindow: () => BrowserWindow | null,
): (req: ApprovalRequest) => Promise<ApprovalOutcome> {
  return async (req) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return "rejected";
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    const spec = buildDialog(req);
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      title: spec.title,
      message: spec.message,
      buttons: spec.buttons,
      defaultId: spec.defaultId,
      cancelId: spec.cancelId,
      noLink: true,
    });
    return outcomeForButton(req, spec, response);
  };
}
