import electron from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pdfRequestAllowed, settleWithin } from "./pure";

export type PdfOptions = {
  landscape?: boolean;
  /** The local files the page may load (pictures, styles); without it, only the HTML file. */
  allowFile?: (file: string) => boolean;
};

const PDF_TIMEOUT_MS = 60_000;

let pdfSession: Electron.Session | undefined;
/** Per PDF window (by its webContents id): the local files its page may load. */
const allowedFiles = new Map<number, (file: string) => boolean>();

/**
 * The session of the PDF window: in memory, no cookies or storage shared with the app, every
 * permission and download refused. Made once, so there is one permission setup and one
 * will-download listener. Its requests are held to inline data and the files each window allows.
 */
function exportSession(): Electron.Session {
  if (!pdfSession) {
    pdfSession = electron.session.fromPartition("pdf-export");
    pdfSession.setPermissionRequestHandler((_wc, _perm, callback) =>
      callback(false),
    );
    pdfSession.setPermissionCheckHandler(() => false);
    pdfSession.on("will-download", (_e, item) => item.cancel());
    pdfSession.webRequest.onBeforeRequest((details, callback) => {
      const allowFile = allowedFiles.get(details.webContentsId ?? -1);
      callback({
        cancel: !allowFile || !pdfRequestAllowed(details.url, allowFile),
      });
    });
  }
  return pdfSession;
}

/** Prints a local HTML file to an A4 PDF in a hidden window with JavaScript off. */
export async function printToPdf(
  htmlPath: string,
  pdfPath: string,
  opts: PdfOptions = {},
  signal?: AbortSignal,
): Promise<void> {
  const win = new electron.BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
      disableDialogs: true,
      session: exportSession(),
    },
  });
  try {
    const wc = win.webContents;
    const html = path.resolve(htmlPath).toLowerCase();
    allowedFiles.set(
      wc.id,
      opts.allowFile ?? ((file) => path.resolve(file).toLowerCase() === html),
    );
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    const work = (async () => {
      await wc.loadFile(htmlPath);
      const data = await wc.printToPDF({
        pageSize: "A4",
        printBackground: true,
        landscape: opts.landscape ?? false,
      });
      await writeFile(pdfPath, data);
    })();
    await settleWithin(work, PDF_TIMEOUT_MS, "匯出 PDF 逾時", signal);
  } finally {
    allowedFiles.delete(win.webContents.id);
    win.destroy();
  }
}
