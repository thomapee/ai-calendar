import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import { externalLinkTarget, isAllowedNavigation } from "./navigation";

let mainWindow: BrowserWindow | null = null;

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

  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url, appOrigin)) event.preventDefault();
  });

  void win.loadURL(appUrl);
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    const devUrl = process.env.PLANNER_DEV_URL;
    if (!devUrl) {
      console.error("PLANNER_DEV_URL is not set.");
      app.quit();
      return;
    }
    mainWindow = createWindow(devUrl);
  });

  app.on("window-all-closed", () => app.quit());
}
