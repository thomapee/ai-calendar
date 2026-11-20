import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
} from "electron";
import inspector from "node:inspector";
import path from "node:path";
import { checkPrompt } from "./agent-prefill";
import {
  startAgentRuntime,
  type AgentRuntime,
  type AgentStatusPayload,
} from "./agent-runtime";
import { createAgentView, type AgentView } from "./agent-view";
import {
  createApprovalTestHook,
  type ApprovalTestHook,
} from "./approval-test-hook";
import { checkGeminiKey } from "./key-check";
import { checkKeyFormat } from "./key-format";
import * as keyStore from "./key-store";
import { refusesDebugging, testHooksEnabled } from "./launch-guard";
import {
  captureConsole,
  createLog,
  logFile,
  logFolderHint,
  type Log,
} from "./log";
import { externalLinkTarget, isAllowedNavigation } from "./navigation";
import {
  MigrationFailedError,
  startServer,
  type ServerHandle,
} from "./server-host";
import { startupErrorUrl } from "./startup-error";

// Chromium's native occlusion tracking can leave the first page unpainted (a white window)
// when the app starts without foreground focus, e.g. launched by another process.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

const refused = refusesDebugging(
  (name) => app.commandLine.hasSwitch(name),
  inspector.url(),
);
/** Test hooks for the desktop smoke test; dead without the Node inspector, as shipped. */
const testMode = testHooksEnabled(process.env, inspector.url());
// Must run before the single-instance lock, which is keyed on the userData folder.
if (testMode && process.env.PLANNER_USER_DATA) {
  app.setPath("userData", process.env.PLANNER_USER_DATA);
}
// The agent workspace goes under Documents: the agent spec keeps it out of the real one.
if (testMode && process.env.PLANNER_DOCUMENTS) {
  app.setPath("documents", process.env.PLANNER_DOCUMENTS);
}
/** Answers approval dialogs for the agent spec (ruling R12); test hooks only. */
const approvalTestHook: ApprovalTestHook | undefined = testMode
  ? createApprovalTestHook()
  : undefined;

let mainWindow: BrowserWindow | null = null;
let server: ServerHandle | null = null;
/** Origin of the page allowed to call the key IPC: the server, or the dev server. */
let trustedOrigin: string | null = null;
/** Whether a key is stored; the key itself never leaves keyStore and the server port. */
let keySet = false;
/** The agent runtime, started on the first `planner:agent:open`. */
let agentStart: Promise<AgentRuntime> | null = null;
/** The dsh web UI in the planner window; created by `registerAgentIpc`. */
let agentView: AgentView | null = null;
let quitting = false;

function trusted(event: Electron.IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return !!trustedOrigin && !!url && isAllowedNavigation(url, trustedOrigin);
}

function registerKeyIpc(log: Log): void {
  ipcMain.handle("planner:api-key:status", (event) => {
    if (!trusted(event)) return { set: false };
    return { set: keySet };
  });
  ipcMain.handle("planner:api-key:save", async (event, raw: unknown) => {
    if (!trusted(event)) return { ok: false, error: "無法儲存金鑰" };
    const checked = checkKeyFormat(typeof raw === "string" ? raw : "");
    if (!checked.ok) return checked;
    log.addSecret(checked.key);
    const verdict = await checkGeminiKey(checked.key);
    if (!verdict.ok) return verdict;
    try {
      await keyStore.save(checked.key);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      return {
        ok: false,
        error: message === keyStore.KEY_UNAVAILABLE ? message : "無法儲存金鑰",
      };
    }
    keySet = true;
    server?.post({ type: "api-key", key: checked.key });
    return verdict;
  });
  ipcMain.handle("planner:api-key:clear", async (event) => {
    if (!trusted(event)) return;
    await keyStore.clear();
    keySet = false;
    server?.post({ type: "api-key", key: null });
  });
}

const AGENT_FAILED: AgentStatusPayload = {
  state: "failed",
  settingsWritable: false,
};

function pushAgentStatus(payload: AgentStatusPayload): void {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send("planner:agent:status", payload);
}

/** Starts the approval host, workspace and dsh supervisor once; later calls share it. */
function ensureAgent(log: Log): Promise<AgentRuntime> {
  if (agentStart) return agentStart;
  const handle = server;
  // The agent needs the server's /mcp and /llm: none under PLANNER_DEV_URL.
  if (!handle) return Promise.reject(new Error("No planner server."));
  const starting = startAgentRuntime({
    log,
    server: handle,
    getWindow: () => mainWindow,
    push: pushAgentStatus,
    onStatus: (status) => agentView?.statusChanged(status),
    approvalTestHook,
  }).then((runtime) => {
    if (quitting) void runtime.stop();
    return runtime;
  });
  agentStart = starting;
  // A failed start may be tried again by the next open.
  starting.catch(() => {
    if (agentStart === starting) agentStart = null;
  });
  return starting;
}

function registerAgentIpc(log: Log): void {
  const view = createAgentView({
    getWindow: () => mainWindow,
    log: (line) => log.write(line),
  });
  agentView = view;
  // `open` starts dsh (the tab calls it only after the privacy notice) and shows the view.
  ipcMain.handle("planner:agent:open", async (event, rect: unknown) => {
    if (!trusted(event)) return AGENT_FAILED;
    // Shown before the await: a hide() sent while dsh starts must win.
    if (!view.show(rect)) console.warn("Agent view: refused rect.");
    try {
      return (await ensureAgent(log)).payload();
    } catch (err) {
      console.error("Failed to start the agent:", err);
      return AGENT_FAILED;
    }
  });
  ipcMain.handle("planner:agent:restart", async (event) => {
    if (!trusted(event)) return AGENT_FAILED;
    try {
      const runtime = await ensureAgent(log);
      runtime.supervisor.restart();
      return runtime.payload();
    } catch (err) {
      console.error("Failed to restart the agent:", err);
      return AGENT_FAILED;
    }
  });
  ipcMain.handle("planner:agent:bounds", (event, rect: unknown) => {
    if (!trusted(event)) return false;
    return view.setBounds(rect);
  });
  ipcMain.handle("planner:agent:hide", (event) => {
    if (!trusted(event)) return;
    view.hide();
  });
  // Queued in main until dsh is ready; never starts dsh itself (the notice gates that).
  ipcMain.handle("planner:agent:prefill", (event, raw: unknown) => {
    if (!trusted(event)) return { ok: false };
    const prompt = checkPrompt(raw);
    if (prompt === null) return { ok: false };
    view.prefill(prompt);
    return { ok: true };
  });
}

function createWindow(appUrl: string): BrowserWindow {
  const appOrigin = new URL(appUrl).origin;
  const win = new BrowserWindow({
    title: "AI日曆",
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
  // A full page load skips the agent tab's unmount, which would have hidden the view.
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) agentView?.hide();
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.loadURL(appUrl).catch((err: unknown) => {
    console.error("Failed to load the planner window:", err);
  });
  return win;
}

async function resolveAppUrl(
  log: Log,
  logFolder: string,
): Promise<string | null> {
  if (app.isPackaged || process.env.PLANNER_DESKTOP_PROD === "1") {
    let handle: ServerHandle;
    try {
      handle = await startServer({
        log,
        testHooks: testMode,
        onMcpToolsListed: () => {
          const at = Date.now();
          void agentStart
            ?.then((runtime) => runtime.supervisor.mcpToolsListed(at))
            .catch(() => {});
        },
        onGaveUp: () => {
          dialog.showErrorBox(
            "AI日曆無法啟動",
            `背景服務一再停止。按「確定」後 AI日曆會關閉，請再重新開啟。\n${logFolderHint(logFolder)}`,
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
    trustedOrigin = handle.origin;
    if (testMode) {
      // Read by the smoke test through the main-process inspector only.
      Object.assign(globalThis, {
        __plannerTest: {
          port: handle.port,
          serverPid: handle.pid,
          token: handle.token,
          mcpToken: handle.mcpToken,
          proxyToken: handle.proxyToken,
        },
        // The agent spec's handles: approval answers, and the agent's status with dsh's URL.
        __plannerAgentTest: {
          approvals: approvalTestHook,
          status: async () => {
            const runtime = await agentStart?.catch(() => null);
            if (!runtime) return null;
            const s = runtime.supervisor.status();
            return {
              ...runtime.payload(),
              url: s.state === "ready" ? s.url : null,
            };
          },
        },
      });
    }
    const stored = await keyStore.load();
    if (stored !== null) log.addSecret(stored);
    keySet = stored !== null;
    handle.post({ type: "api-key", key: stored });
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
  trustedOrigin = new URL(devUrl).origin;
  const stored = await keyStore.load();
  if (stored !== null) log.addSecret(stored);
  keySet = stored !== null;
  return devUrl;
}

if (refused) {
  console.error("Refusing to start with remote debugging enabled.");
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const logPath = logFile(app.getPath("userData"));
  const log = createLog(logPath);
  const logFolder = path.dirname(logPath);
  captureConsole(log);
  console.info(`Starting version ${app.getVersion()}.`);

  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(async () => {
    // No default menu: it is English and offers Reload and the developer tools. Copy and paste
    // in text fields keep working without it on Windows.
    Menu.setApplicationMenu(null);
    registerKeyIpc(log);
    registerAgentIpc(log);
    try {
      const url = await resolveAppUrl(log, logFolder);
      if (!url) {
        app.quit();
        return;
      }
      mainWindow = createWindow(url);
    } catch (err) {
      console.error("Failed to start the planner:", err);
      dialog.showErrorBox(
        "AI日曆",
        `無法啟動應用程式，請重新開啟。\n${logFolderHint(logFolder)}`,
      );
      app.quit();
    }
  });

  app.on("before-quit", () => {
    quitting = true;
    void agentStart?.then((runtime) => runtime.stop()).catch(() => {});
    const handle = server;
    server = null;
    void handle?.stop();
  });

  app.on("window-all-closed", () => app.quit());
}
