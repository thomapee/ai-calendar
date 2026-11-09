import { dialog, type BrowserWindow } from "electron";
import { createAsk } from "./approval-ask";

/** The host's `ask` on the real main window; the logic lives in `approval-ask.ts`. */
export function createDialogAsk(getWindow: () => BrowserWindow | null) {
  return createAsk({
    getWindow,
    showMessageBox: (win, spec, signal) =>
      dialog.showMessageBox(win, {
        type: "warning",
        title: spec.title,
        message: spec.message,
        buttons: spec.buttons,
        defaultId: spec.defaultId,
        cancelId: spec.cancelId,
        noLink: true,
        signal,
      }),
  });
}
