import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import path from "node:path";
import { CHANNELS } from "../shared/api";
import { followStore, realDisk } from "./courses";
import { createFiles } from "./files";
import { createHandlers, registerHandlers } from "./ipc/handlers";
import { lockNavigation } from "./navigation";
import { Store } from "./store";

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    title: "AI日曆",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  lockNavigation(win.webContents);
  win.once("ready-to-show", () => win.show());
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  return win;
}

async function start(): Promise<void> {
  const file = path.join(app.getPath("userData"), "data.json");
  const { store, recovered } = await Store.open(file);
  const notice = recovered
    ? `資料檔損毀，已另存為 ${path.basename(recovered)} 並重新開始`
    : null;
  const defaultRoot = path.join(app.getPath("documents"), "AI日曆");
  const { idle } = followStore(store, defaultRoot);
  const files = createFiles({
    store,
    defaultRoot,
    trashItem: (p) => shell.trashItem(p),
    openPath: (p) => shell.openPath(p),
    settled: idle,
  });
  const pickFolder = async () => {
    const options = { properties: ["openDirectory" as const] };
    const focused = BrowserWindow.getFocusedWindow();
    const r = focused
      ? await dialog.showOpenDialog(focused, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  };
  const handlers = createHandlers(store, notice, files, {
    disk: realDisk(defaultRoot),
    pickFolder,
  });
  registerHandlers(ipcMain, handlers);

  let win = createWindow();
  store.onChange(() => {
    if (!win.isDestroyed())
      win.webContents.send(CHANNELS.state, handlers.state());
  });
  app.on("second-instance", () => {
    if (win.isDestroyed()) win = createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(start);
  app.on("window-all-closed", () => app.quit());
}
