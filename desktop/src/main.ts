import { app, BrowserWindow, dialog, session, shell } from "electron";
import path from "node:path";
import { externalLinkTarget, isAllowedNavigation } from "./navigation";
import {
  MigrationFailedError,
  startServer,
  type ServerHandle,
} from "./server-host";
import { startupErrorUrl } from "./startup-error";

let mainWindow: BrowserWindow | null = null;
let server: ServerHandle | null = null;

function createWindow(appUrl: string): BrowserWindow {
  const appOrigin = new URL(appUrl).origin;
  const win = new BrowserWindow({
    title: "學習排程",
    width: 1280,
    height: 800,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const target = externalLinkTarget(url);
    if (target) void shell.openExternal(target);
    return { action: "deny" };
  });

  const guard = (event: { url: string; preventDefault(): void }) => {
    if (!isAllowedNavigation(event.url, appOrigin)) event.preventDefault();
  };
  win.webContents.on("will-navigate", guard);
  win.webContents.on("will-redirect", guard);
  win.webContents.on("will-frame-navigate", guard);

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.loadURL(appUrl).catch((err: unknown) => {
    console.error("Failed to load the planner window:", err);
  });
  return win;
}

async function resolveAppUrl(): Promise<string | null> {
  if (app.isPackaged || process.env.PLANNER_DESKTOP_PROD === "1") {
    let handle: ServerHandle;
    try {
      handle = await startServer({
        onGaveUp: () => {
          dialog.showErrorBox(
            "學習排程無法啟動",
            "背景服務一再停止，請關閉後重新開啟學習排程。",
          );
          app.quit();
        },
      });
    } catch (err) {
      if (err instanceof MigrationFailedError) {
        return startupErrorUrl(
          path.join(__dirname, "..", "static", "startup-error.html"),
          err.info,
        );
      }
      throw err;
    }
    server = handle;
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: [`${handle.origin}/*`] },
      (details, callback) => {
        callback({
          requestHeaders: {
            ...details.requestHeaders,
            "x-planner-token": handle.token,
          },
        });
      },
    );
    return handle.origin;
  }
  const devUrl = process.env.PLANNER_DEV_URL;
  if (!devUrl) {
    console.error("PLANNER_DEV_URL is not set.");
    return null;
  }
  return devUrl;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(async () => {
    try {
      const url = await resolveAppUrl();
      if (!url) {
        app.quit();
        return;
      }
      mainWindow = createWindow(url);
    } catch (err) {
      console.error("Failed to start the planner:", err);
      dialog.showErrorBox("學習排程", "無法啟動應用程式，請重新開啟。");
      app.quit();
    }
  });

  app.on("before-quit", () => {
    const handle = server;
    server = null;
    void handle?.stop();
  });

  app.on("window-all-closed", () => app.quit());
}
