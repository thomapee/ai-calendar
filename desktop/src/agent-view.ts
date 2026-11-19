import { session, shell, WebContentsView, type BrowserWindow } from "electron";
import { checkRect } from "./agent-bounds";
import { PrefillQueue, prefillScript } from "./agent-prefill";
import type { DshStatus } from "./dsh/supervisor";
import { externalLinkTarget, isAllowedNavigation } from "./navigation";
import { WORKSPACE_NAME } from "./workspace";

/** dsh's own session: never the planner's, so no `x-planner-token` injection (docs/architecture.md, Agent runtime). */
const PARTITION = "persist:dsh";
/** Copy buttons in dsh's page need it; every other permission is refused. */
const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write"]);

export type AgentView = {
  /**
   * The agent tab is open, at `rect` (validated). False when the rect was refused: the view
   * then stays hidden until a valid `setBounds` while the tab is still open.
   */
  show(rect: unknown): boolean;
  /** Moves the view; a refused rect keeps the last good bounds. */
  setBounds(rect: unknown): boolean;
  /** The tab was left: hide the view, keep it loaded. */
  hide(): void;
  statusChanged(status: DshStatus): void;
  /** Queues a checked prompt; delivered once dsh is ready and its page has loaded. */
  prefill(prompt: string): void;
};

/**
 * The dsh web UI inside the planner window. It is shown only while the tab is open and dsh is
 * ready with its page loaded; otherwise the planner's own pane (status, 重新啟動) is visible.
 */
export function createAgentView(opts: {
  getWindow: () => BrowserWindow | null;
  log: (line: string) => void;
}): AgentView {
  let view: WebContentsView | null = null;
  let host: BrowserWindow | null = null;
  /** The dsh origin allowed in the view (127.0.0.1:<dsh port>), or null before ready. */
  let dshOrigin: string | null = null;
  let loadedUrl: string | null = null;
  let loaded = false;
  let ready = false;
  /** The tab is open. */
  let shown = false;
  /** The view has valid bounds for this visit. */
  let placed = false;
  /**
   * The last valid slot rect from the renderer, before clipping. While the window is minimized
   * its content size is 0×0 and the clip gives a 0×0 view; the window events below place it
   * again from this rect, since restoring does not change the slot and the renderer sends none.
   */
  let lastRect: unknown = null;

  const queue = new PrefillQueue((prompt) => {
    const contents = view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    contents
      .executeJavaScript(prefillScript(prompt, { readyText: WORKSPACE_NAME }))
      .then((filled: unknown) => {
        if (filled !== true) opts.log("agent prefill: composer did not fill");
      })
      .catch((error: unknown) => {
        opts.log(`agent prefill failed: ${String(error)}`);
      });
  });

  const contentSize = (win: BrowserWindow) => {
    const [width = 0, height = 0] = win.getContentSize();
    return { width, height };
  };

  function update(): void {
    view?.setVisible(shown && placed && ready && loaded);
    queue.setReady(ready && loaded);
  }

  function ensureView(): WebContentsView | null {
    const win = opts.getWindow();
    if (!win || win.isDestroyed()) return null;
    if (view && host === win) return view;

    const dshSession = session.fromPartition(PARTITION);
    dshSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(ALLOWED_PERMISSIONS.has(permission)),
    );
    dshSession.setPermissionCheckHandler((_wc, permission) =>
      ALLOWED_PERMISSIONS.has(permission),
    );
    const created = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    const contents = created.webContents;

    contents.setWindowOpenHandler(({ url }) => {
      if (dshOrigin && isAllowedNavigation(url, dshOrigin)) {
        // dsh pages stay in this one view rather than an unguarded new window.
        void contents.loadURL(url).catch(() => {});
      } else {
        const target = externalLinkTarget(url);
        if (target) void shell.openExternal(target);
      }
      return { action: "deny" };
    });
    const allowed = (url: string) =>
      dshOrigin !== null && isAllowedNavigation(url, dshOrigin);
    contents.on("will-navigate", (event) => {
      if (allowed(event.url)) return;
      event.preventDefault();
      const target = externalLinkTarget(event.url);
      if (target) void shell.openExternal(target);
    });
    const deny = (event: { url: string; preventDefault(): void }) => {
      if (!allowed(event.url)) event.preventDefault();
    };
    contents.on("will-redirect", deny);
    contents.on("will-frame-navigate", deny);
    // No `will-download` handler on purpose: Electron's default shows the save dialog, so a
    // download from dsh's page needs the student's click before anything is written.
    contents.on("did-finish-load", () => {
      loaded = allowed(contents.getURL());
      update();
    });
    contents.on("did-fail-load", (_e, code, description, _url, isMainFrame) => {
      if (!isMainFrame) return;
      opts.log(`agent view load failed: ${code} ${description}`);
      loaded = false;
      update();
    });
    contents.on("render-process-gone", (_e, details) => {
      opts.log(`agent view renderer gone: ${details.reason}`);
      loaded = false;
      // Load the page again on the next ready status.
      loadedUrl = null;
      update();
    });

    created.setVisible(false);
    win.contentView.addChildView(created);
    const placeAgain = () => {
      if (view !== created || lastRect === null) return;
      place(lastRect);
      update();
    };
    win.on("restore", placeAgain);
    win.on("resize", placeAgain);
    win.on("maximize", placeAgain);
    win.on("unmaximize", placeAgain);
    win.on("closed", () => {
      if (view === created) {
        view = null;
        host = null;
        loadedUrl = null;
        loaded = false;
      }
      if (!contents.isDestroyed()) contents.close();
    });
    view = created;
    host = win;
    return created;
  }

  function place(rect: unknown): boolean {
    const v = ensureView();
    const win = host;
    if (!v || !win) return false;
    const bounds = checkRect(rect, contentSize(win));
    if (!bounds) return false;
    lastRect = rect;
    v.setBounds(bounds);
    return true;
  }

  return {
    show(rect) {
      shown = true;
      placed = place(rect);
      update();
      return placed;
    },
    setBounds(rect) {
      const ok = place(rect);
      if (ok && shown) {
        placed = true;
        update();
      }
      return ok;
    },
    hide() {
      shown = false;
      update();
    },
    statusChanged(status) {
      ready = status.state === "ready";
      if (status.state === "ready") {
        const v = ensureView();
        if (v && loadedUrl !== status.url) {
          dshOrigin = new URL(status.url).origin;
          loadedUrl = status.url;
          loaded = false;
          // The URL carries dsh's connection token; it never reaches the planner renderer.
          v.webContents.loadURL(status.url).catch((error: unknown) => {
            opts.log(`agent view load failed: ${String(error)}`);
          });
        }
      }
      update();
    },
    prefill(prompt) {
      queue.push(prompt);
    },
  };
}
