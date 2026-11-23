import electron from "electron";
import { writeFile } from "node:fs/promises";
import { checkWebUrl, trimText, withTimeout } from "./pure";

export type PdfOptions = { landscape?: boolean };
export type Page = { title: string; url: string; text: string };

const PDF_TIMEOUT_MS = 60_000;
const PAGE_TIMEOUT_MS = 30_000;
const SETTLE_MS = 1_500;
/** Chrome's own user agent, without the "Electron" token some sites turn away. */
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/** A session of its own, kept in memory: no cookies or storage shared with the app or each other. */
function isolatedSession(name: string) {
  const s = electron.session.fromPartition(name);
  s.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  s.setPermissionCheckHandler(() => false);
  s.on("will-download", (_e, item) => item.cancel());
  return s;
}

/** Each page read gets a partition of its own, so cookies never carry from one page to the next. */
let reads = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Prints a local HTML file to an A4 PDF in a hidden window with JavaScript off. */
export async function printToPdf(
  htmlPath: string,
  pdfPath: string,
  opts: PdfOptions = {},
): Promise<void> {
  const win = new electron.BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webSecurity: true,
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
    await withTimeout(work, PDF_TIMEOUT_MS, "匯出 PDF 逾時");
  } finally {
    win.destroy();
  }
}

/** Loads an http(s) page in a hidden window with JavaScript on and returns its text. */
export async function readPage(rawUrl: string): Promise<Page> {
  const url = checkWebUrl(rawUrl);
  const win = new electron.BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      session: isolatedSession(`page-reader-${++reads}`),
    },
  });
  try {
    const wc = win.webContents;
    wc.setAudioMuted(true);
    wc.setUserAgent(USER_AGENT);
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    // Redirects and in-page navigation are fine, but only to http(s).
    const onlyWeb = (e: { preventDefault: () => void }, target: string) => {
      try {
        checkWebUrl(target);
      } catch {
        e.preventDefault();
      }
    };
    wc.on("will-navigate", onlyWeb);
    wc.on("will-redirect", onlyWeb);

    const loaded = new Promise<void>((resolve, reject) => {
      wc.once("did-finish-load", () => resolve());
      wc.on("did-fail-load", (_e, _code, description, _url, isMainFrame) => {
        if (isMainFrame) reject(new Error(description));
      });
    });
    void loaded.catch(() => undefined);
    void wc.loadURL(url).catch(() => undefined);

    const read = async (): Promise<Page> => {
      const raw = (await wc.executeJavaScript(
        "({title: document.title, url: location.href, text: document.body ? document.body.innerText : ''})",
      )) as Page;
      return { ...raw, text: trimText(raw.text).text };
    };

    try {
      await withTimeout(loaded, PAGE_TIMEOUT_MS, "網頁載入逾時");
    } catch (err) {
      // Slow but there: return what has rendered. Nothing there: the error.
      const slow = err instanceof Error && err.message === "網頁載入逾時";
      if (!slow) throw err;
      const partial = await read().catch(() => null);
      if (!partial || !partial.text.trim()) throw err;
      return partial;
    }
    await sleep(SETTLE_MS);
    return await read();
  } finally {
    win.destroy();
  }
}
