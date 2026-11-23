import electron from "electron";
import { writeFile } from "node:fs/promises";
import {
  abortable,
  checkWebUrl,
  isRealLoadFailure,
  serialQueue,
  STOPPED,
  trimText,
  withTimeout,
} from "./pure";

export type PdfOptions = { landscape?: boolean };
export type Page = { title: string; url: string; text: string };

const PDF_TIMEOUT_MS = 60_000;
const PAGE_TIMEOUT_MS = 30_000;
const SETTLE_MS = 1_500;
/** Reading a rendered page can hang on a script that never ends; the read gives up after this. */
const SCRIPT_TIMEOUT_MS = 10_000;
/** Chrome's own user agent, without the "Electron" token some sites turn away. */
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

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

/** One reader session for every page read; it is emptied before each read instead. */
const READER = "page-reader";
const inQueue = serialQueue();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/** Loads an http(s) page in a hidden window with JavaScript on and returns its text. */
export function readPage(rawUrl: string, signal?: AbortSignal): Promise<Page> {
  const url = checkWebUrl(rawUrl);
  // Reads go one at a time through the shared session.
  return inQueue(() => abortable(readOne(url, signal), signal));
}

async function readOne(url: string, signal?: AbortSignal): Promise<Page> {
  if (signal?.aborted) throw new Error(STOPPED);
  const s = isolatedSession(READER);
  await s.clearStorageData();
  await s.clearCache();
  // 停止 may have come while the session was clearing.
  if (signal?.aborted) throw new Error(STOPPED);
  const win = new electron.BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      disableDialogs: true,
      session: s,
    },
  });
  // A stopped read must not leave its window loading in the background.
  const destroy = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal?.addEventListener("abort", destroy, { once: true });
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
      wc.on("did-fail-load", (_e, code, description, _url, isMainFrame) => {
        if (isRealLoadFailure(code, isMainFrame))
          reject(new Error(description));
      });
    });
    void loaded.catch(() => undefined);
    void wc.loadURL(url).catch(() => undefined);

    const read = async (): Promise<Page> => {
      const raw = (await withTimeout(
        wc.executeJavaScript(
          "({title: document.title, url: location.href, text: document.body ? document.body.innerText : ''})",
        ),
        SCRIPT_TIMEOUT_MS,
        "網頁沒有回應",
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
    signal?.removeEventListener("abort", destroy);
    destroy();
  }
}
