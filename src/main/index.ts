import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
} from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { EVENT_CHANNELS } from "../shared/api";
import {
  createAgent,
  createKeys,
  hasBundledPython,
  piEnvironment,
  piRuntime,
  pythonEnv,
  type ModelRuntime,
} from "./agent";
import { defaultRootName, followStore, realDisk } from "./courses";
import { printToPdf, readPage } from "./browser";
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
  lockNavigation(win.webContents, (url) => void shell.openExternal(url));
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
  const defaultRoot = path.join(
    app.getPath("documents"),
    defaultRootName(app.isPackaged),
  );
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
  const userData = app.getPath("userData");
  const agentDir = path.join(userData, "pi");
  piEnvironment(agentDir);
  // The bundled Python (see scripts/fetch-python.mjs) goes first on PATH for the AI's
  // PowerShell. Pi's shell inherits process.env, so this is set before the agent is created.
  const pythonDir = app.isPackaged
    ? path.join(process.resourcesPath, "python")
    : path.join(app.getAppPath(), "build", "python");
  const hasPython = hasBundledPython(pythonDir, existsSync);
  if (hasPython) {
    Object.assign(process.env, pythonEnv(pythonDir, userData, process.env));
  }
  const keys = createKeys(path.join(userData, "keys.json"), {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptStringAsync(s),
    decrypt: async (b) => (await safeStorage.decryptStringAsync(b)).result,
  });
  let runtime: Promise<ModelRuntime> | null = null;
  const getRuntime = () => (runtime ??= piRuntime(agentDir));
  let win: BrowserWindow | null = null;
  const agent = createAgent({
    agentDir,
    conversationsDir: path.join(userData, "conversations"),
    store,
    defaultRoot,
    hasPython,
    disk: realDisk(defaultRoot),
    keys,
    browser: { printToPdf, readPage },
    runtime: getRuntime,
    emit: (event) => {
      if (win && !win.isDestroyed())
        win.webContents.send(EVENT_CHANNELS.agent, event);
    },
  });
  app.on("before-quit", () => void agent.dispose());

  const handlers = createHandlers(store, notice, files, {
    disk: realDisk(defaultRoot),
    pickFolder,
    agent,
    keys,
    runtime: getRuntime,
    canStoreKeys: () => safeStorage.isAsyncEncryptionAvailable(),
    version: app.getVersion(),
  });
  registerHandlers(ipcMain, handlers);

  win = createWindow();
  store.onChange(() => {
    if (win && !win.isDestroyed())
      win.webContents.send(EVENT_CHANNELS.state, handlers.state());
  });
  app.on("second-instance", () => {
    if (!win || win.isDestroyed()) win = createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Group the window with the installed shortcut (appId in electron-builder.yml).
  if (app.isPackaged) app.setAppUserModelId("tw.ai-calendar.app");
  void app.whenReady().then(start);
  app.on("window-all-closed", () => app.quit());
}
