import { spawn } from "node:child_process";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  safeStorage,
  session,
  shell,
} from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { EVENT_CHANNELS } from "../shared/api";
import {
  createAgent,
  createKeys,
  hasBundledPython,
  loadMxc,
  piEnvironment,
  piRuntime,
  pythonEnv,
  cleanCheckpoints,
  cleanTrash,
  type ModelRuntime,
} from "./agent";
import {
  defaultRootName,
  followStore,
  realDisk,
  workspaceRoot,
} from "./courses";
import { folderGuard } from "./actions";
import { printToPdf } from "./browser";
import { createFiles, recycleOnly } from "./files";
import { allowForeground } from "./foreground";
import { createHandlers, registerHandlers } from "./ipc";
import { quitGuard, startFailureMessage } from "./lifecycle";
import { once, removeAfterExit, resetApp } from "./reset";
import { lockNavigation } from "./navigation";
import { Store } from "./store";
import { createUpdater } from "./update";
import {
  createCredentialStore,
  createElectronTransport,
  createTronClass,
  createTronClassCheck,
  createTronClassDownload,
  createTronClassSubmit,
} from "./tronclass";

const THUMBNAIL_HEIGHT = 96;

/** A preview of an image for the chat: a data URL about 96 px high, null when it is not an image. */
function thumbnailOf(bytes: Uint8Array): string | null {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) return null;
  const small =
    image.getSize().height > THUMBNAIL_HEIGHT
      ? image.resize({ height: THUMBNAIL_HEIGHT })
      : image;
  return small.toDataURL();
}

function createWindow(): BrowserWindow {
  // The app's own page needs no camera, microphone, location, notifications or the like.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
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
  lockNavigation(win.webContents, (url) => shell.openExternal(url));
  win.once("ready-to-show", () => win.show());
  // Only `pnpm dev` loads from the Vite server; the installed app never follows the variable.
  const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  return win;
}

/** The main window, once `start` has made it. */
let win: BrowserWindow | null = null;

/** Sends the app's window an event, when there is a window. */
function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
/** The `before-quit` listener, once `start` has made it. */
let guard: ReturnType<typeof quitGuard> | null = null;

/** The Recycle Bin, only where a drive has one. */
const recycle = recycleOnly((p) => shell.trashItem(p));

async function start(): Promise<void> {
  const file = path.join(app.getPath("userData"), "data.json");
  const { store, recovered } = await Store.open(file);
  const notice = recovered
    ? `資料檔無法讀取，已另存為 ${path.basename(recovered)} 並重新開始`
    : null;
  const defaultRoot = path.join(
    app.getPath("documents"),
    defaultRootName(app.isPackaged),
  );
  const { idle } = followStore(store, defaultRoot);
  const renameFolders = folderGuard(defaultRoot);
  store.beforeSave(async (current, next) => {
    // The folders of the change before are made first: made later, one just renamed would be back.
    await idle();
    return renameFolders(current, next);
  });
  cleanTrash(workspaceRoot(store.data, defaultRoot), new Date()).catch(
    (err: unknown) => console.error("Cleaning 垃圾桶 failed:", err),
  );
  cleanCheckpoints(
    path.join(app.getPath("userData"), "conversations", "checkpoints"),
    new Date(),
  ).catch((err: unknown) => console.error("Cleaning checkpoints:", err));
  const disk = realDisk(defaultRoot);
  const files = createFiles({
    store,
    defaultRoot,
    openPath: (p) => shell.openPath(p),
    reveal: (p) => shell.showItemInFolder(p),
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
  // Skills and scripts for the AI: electron-builder copies resources/skills and
  // resources/scripts next to python (extraResources); in dev they are read from the repo.
  const resourcesDir = app.isPackaged
    ? process.resourcesPath
    : path.join(app.getAppPath(), "resources");
  const hasPython = hasBundledPython(pythonDir, existsSync);
  if (hasPython) {
    Object.assign(process.env, pythonEnv(pythonDir, userData, process.env));
  }
  // MXC, which runs the AI's PowerShell in a container, finds its binaries here once installed
  // (electron-builder copies them out of app.asar); in dev, in its own package.
  if (app.isPackaged) {
    process.env.MXC_BIN_DIR = path.join(process.resourcesPath, "mxc");
    process.env.MXC_FFI_DIR = path.join(process.resourcesPath, "mxc", "x64");
  }
  const cipher = {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (s: string) => safeStorage.encryptStringAsync(s),
    decrypt: async (b: Buffer) =>
      (await safeStorage.decryptStringAsync(b)).result,
  };
  const keys = createKeys(path.join(userData, "keys.json"), cipher);
  const tronclass = createTronClass({
    credentials: createCredentialStore(
      path.join(userData, "tronclass.json"),
      cipher,
    ),
    transport: createElectronTransport(),
  });
  const checkTronClass = createTronClassCheck({
    tronclass,
    store,
    disk,
  });
  let runtime: Promise<ModelRuntime> | null = null;
  const getRuntime = () => {
    runtime ??= piRuntime(agentDir).catch((err: unknown) => {
      // Tried again next time.
      runtime = null;
      throw err;
    });
    return runtime;
  };
  // One 下載 for the buttons and the AI, so a file asked for by both is fetched once.
  const downloadTronClass = createTronClassDownload({
    tronclass,
    store,
    disk,
    onProgress: (progress) => {
      send(EVENT_CHANNELS.download, progress);
    },
  });
  const agent = createAgent({
    privateDir: userData,
    agentDir,
    conversationsDir: path.join(userData, "conversations"),
    store,
    defaultRoot,
    hasPython,
    pythonDir,
    resourcesDir,
    version: app.getVersion(),
    disk,
    keys,
    browser: { printToPdf },
    trashItem: recycle,
    tronclass: {
      ...tronclass,
      check: checkTronClass,
      download: downloadTronClass,
    },
    thumbnail: thumbnailOf,
    openPath: (p) => shell.openPath(p),
    reveal: (p) => shell.showItemInFolder(p),
    runtime: getRuntime,
    beforeSignIn: allowForeground,
    openUrl: (url) => shell.openExternal(url),
    readClipboard: () => clipboard.readText(),
    afterSignIn: () => {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      // Windows lets no app take the front from the one in use; on top for a moment, it does.
      win.setAlwaysOnTop(true);
      win.focus();
      win.setAlwaysOnTop(false);
    },
    emit: (event) => {
      send(EVENT_CHANNELS.agent, event);
    },
  });
  // Set when the app quits for its installer, which waits for it: its window, still open then,
  // must not keep it running.
  let updating = false;
  // Back from the browser, the code copied from Google's sign-in page finishes 登入 Google.
  app.on("browser-window-focus", () => {
    void agent.offerSignInCode();
  });
  guard = quitGuard({
    needsCleanup: () => agent.active(),
    cleanup: () => agent.dispose(),
    quit: () => app.quit(),
    keepRunning: () => !updating && win !== null && !win.isDestroyed(),
    timeoutMs: 4000,
  });
  app.on("before-quit", guard);

  const handlers = createHandlers(store, notice, files, {
    pickFolder,
    agent,
    keys,
    canStoreKeys: () => safeStorage.isAsyncEncryptionAvailable(),
    tronclass,
    checkTronClass,
    downloadTronClass,
    submitToTronClass: createTronClassSubmit({ tronclass, store, defaultRoot }),
    updater: createUpdater({
      version: app.getVersion(),
      dir: path.join(app.getPath("temp"), "ai-calendar-update"),
      fetch: (url, init) => net.fetch(url, init),
      onProgress: (progress) => send(EVENT_CHANNELS.update, progress),
      // As electron-updater runs it: silent, as an update (the student's data stays), and
      // reopening the app when done. It waits for this app to close.
      install: (installer) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(installer, ["--updated", "/S", "--force-run"], {
            detached: true,
            stdio: "ignore",
          });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            updating = true;
            app.quit();
            resolve();
          });
        }),
    }),
    version: app.getVersion(),
    clearAllData: once(() =>
      resetApp({
        userData,
        defaultRoot,
        data: () => store.data,
        trashItem: recycle,
        stopAgent: () => agent.dispose(),
        closeStore: async () => {
          await store.close();
          await idle();
        },
        clearTronClass: () => tronclass.clearAccount(),
        clearBrowserData: () => session.defaultSession.clearStorageData(),
        relaunch: () => {
          removeAfterExit(
            {
              pid: process.pid,
              userData,
              exe: process.execPath,
              args: process.argv.slice(1),
              cwd: process.cwd(),
            },
            spawn,
          );
          app.exit(0);
        },
      }),
    ),
    push: (state) => {
      send(EVENT_CHANNELS.state, state);
    },
  });
  // Only the main frame of the app's own window may call in.
  registerHandlers(
    ipcMain,
    handlers,
    (event) =>
      win !== null &&
      !win.isDestroyed() &&
      event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame,
  );

  win = createWindow();
  // Pi takes a second or more to load and holds up the main process meanwhile; loading it once
  // the window is up keeps that off the first open of the AI.
  win.webContents.once("did-finish-load", () => {
    void getRuntime().catch((err: unknown) =>
      console.error("Loading Pi:", err),
    );
    // Loaded now, not at the first message, so a broken sandbox shows in the log at once.
    void loadMxc();
  });
  store.onChange(() => {
    send(EVENT_CHANNELS.state, handlers.state());
  });
  // With a saved account, TronClass is checked on every launch, in the background; a click on
  // 重新整理作業 meanwhile gets this run's result.
  void tronclass.configured().then(
    (ok) => ok && handlers.checkInBackground(),
    (err: unknown) => console.error("TronClass check on launch:", err),
  );
}

function focusWindow(): void {
  if (!win || win.isDestroyed()) {
    // The window was closed while the quit waits for the AI to stop: bring one back.
    if (!guard || guard.exiting()) return;
    win = createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.focus();
}

async function startOrExit(): Promise<void> {
  try {
    await start();
  } catch (err) {
    // Without this the process would live on, windowless, holding the single-instance lock.
    dialog.showErrorBox("AI日曆 無法啟動", startFailureMessage(err));
    app.exit(1);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Group the window with the installed shortcut (appId in electron-builder.yml).
  if (app.isPackaged) app.setAppUserModelId("tw.ai-calendar.app");
  app.on("second-instance", focusWindow);
  void app.whenReady().then(startOrExit);
  app.on("window-all-closed", () => app.quit());
}
