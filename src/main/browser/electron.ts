import electron from "electron";
import { writeFile } from "node:fs/promises";
import { abortable, withTimeout } from "./pure";

export type PdfOptions = { landscape?: boolean };

const PDF_TIMEOUT_MS = 60_000;

let pdfSession: Electron.Session | undefined;

/**
 * The session of the PDF window: in memory, no cookies or storage shared with the app, every
 * permission and download refused. Made once, so there is one permission setup and one
 * will-download listener.
 */
function exportSession(): Electron.Session {
  if (!pdfSession) {
    pdfSession = electron.session.fromPartition("pdf-export");
    pdfSession.setPermissionRequestHandler((_wc, _perm, callback) =>
      callback(false),
    );
    pdfSession.setPermissionCheckHandler(() => false);
    pdfSession.on("will-download", (_e, item) => item.cancel());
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
    await abortable(withTimeout(work, PDF_TIMEOUT_MS, "匯出 PDF 逾時"), signal);
  } finally {
    win.destroy();
  }
}
