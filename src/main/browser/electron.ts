import electron from "electron";
import { writeFile } from "node:fs/promises";
import { abortable, withTimeout } from "./pure";

export type PdfOptions = { landscape?: boolean };

const PDF_TIMEOUT_MS = 60_000;

const sessions = new Map<string, Electron.Session>();

/**
 * A session of its own, kept in memory: no cookies or storage shared with the app or each other.
 * Made and configured once per name (one permission setup, one will-download listener).
 */
function isolatedSession(name: string): Electron.Session {
  let s = sessions.get(name);
  if (!s) {
    s = electron.session.fromPartition(name);
    s.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
    s.setPermissionCheckHandler(() => false);
    s.on("will-download", (_e, item) => item.cancel());
    sessions.set(name, s);
  }
  return s;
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
      session: isolatedSession("pdf-export"),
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
