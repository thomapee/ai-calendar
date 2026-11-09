import {
  buildDialog,
  outcomeForButton,
  type ApprovalOutcome,
  type ApprovalRequest,
  type DialogSpec,
} from "./approval-request";

/** The few window methods the ask needs; Electron's BrowserWindow satisfies it. */
export type WindowLike = {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
};

/**
 * The host's `ask`, with the window and dialog injected so it runs without Electron: reject
 * with no window, show nothing when nothing meaningful can be shown, bring the window forward
 * first, and drop the answer when the caller already hung up.
 */
export function createAsk<W extends WindowLike>(deps: {
  getWindow(): W | null;
  showMessageBox(
    win: W,
    spec: DialogSpec,
    signal?: AbortSignal,
  ): Promise<{ response: number }>;
}): (req: ApprovalRequest, signal?: AbortSignal) => Promise<ApprovalOutcome> {
  return async (req, signal) => {
    if (signal?.aborted) return "rejected";
    const spec = buildDialog(req);
    if (!spec) return "rejected";
    const win = deps.getWindow();
    if (!win || win.isDestroyed()) return "rejected";
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    const { response } = await deps.showMessageBox(win, spec, signal);
    if (signal?.aborted) return "rejected";
    return outcomeForButton(req, spec, response);
  };
}
