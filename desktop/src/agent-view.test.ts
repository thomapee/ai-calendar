// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DshStatus } from "./dsh/supervisor";

// A stand-in for the few Electron pieces agent-view.ts touches.
const { views } = vi.hoisted(() => ({ views: [] as FakeView[] }));
type FakeView = {
  visible: boolean;
  bounds: unknown;
  webContents: EventEmitter & { url: string };
};
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  class WebContentsView {
    visible = true;
    bounds: unknown = null;
    webContents = Object.assign(new EventEmitter(), {
      url: "",
      setWindowOpenHandler() {},
      loadURL(this: { url: string }, url: string) {
        this.url = url;
        return Promise.resolve();
      },
      getURL(this: { url: string }) {
        return this.url;
      },
      isDestroyed: () => false,
      executeJavaScript: () => Promise.resolve(true),
      close() {},
    });
    constructor() {
      views.push(this);
    }
    setVisible(v: boolean) {
      this.visible = v;
    }
    setBounds(b: unknown) {
      this.bounds = b;
    }
  }
  const dshSession = {
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
  };
  return {
    WebContentsView,
    session: { fromPartition: () => dshSession },
    shell: { openExternal: vi.fn() },
  };
});

import { createAgentView } from "./agent-view";

const URL_READY = "http://127.0.0.1:5200/?token=t";
const ready: DshStatus = {
  state: "ready",
  url: URL_READY,
  settingsWritable: true,
};
const RECT = { x: 16, y: 56, width: 900, height: 600 };

function setup() {
  // [0, 0] while the window is minimized.
  const size = { current: [1280, 800] };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getContentSize: () => size.current,
    contentView: { addChildView() {} },
  });
  const view = createAgentView({
    getWindow: () => win as never,
    log: () => {},
  });
  const loadPage = () => {
    const contents = views.at(-1)!.webContents;
    contents.emit("did-finish-load");
  };
  return { view, loadPage, current: () => views.at(-1)!, win, size };
}

beforeEach(() => {
  views.length = 0;
});

describe("createAgentView", () => {
  it("is visible only while shown, ready and loaded", () => {
    const { view, loadPage, current } = setup();
    expect(view.show(RECT)).toBe(true);
    expect(current().visible).toBe(false);
    view.statusChanged(ready);
    loadPage();
    expect(current().visible).toBe(true);
    expect(current().bounds).toEqual(RECT);
    view.hide();
    expect(current().visible).toBe(false);
  });

  it("shows the view once a later setBounds is valid after a refused rect", () => {
    const { view, loadPage, current } = setup();
    view.statusChanged(ready);
    loadPage();
    expect(view.show({ x: Number.NaN })).toBe(false);
    expect(current().visible).toBe(false);
    expect(view.setBounds(RECT)).toBe(true);
    expect(current().visible).toBe(true);
    // A refused update keeps the last good bounds on screen.
    expect(view.setBounds("bad")).toBe(false);
    expect(current().visible).toBe(true);
  });

  it("does not show on setBounds once the tab was left", () => {
    const { view, loadPage, current } = setup();
    view.statusChanged(ready);
    loadPage();
    view.show(RECT);
    view.hide();
    view.setBounds(RECT);
    expect(current().visible).toBe(false);
  });

  it.each(["restore", "resize", "maximize", "unmaximize"])(
    "places the view again on the window's %s after a rect clipped while minimized",
    (event) => {
      const { view, loadPage, current, win, size } = setup();
      view.statusChanged(ready);
      loadPage();
      view.show(RECT);
      size.current = [0, 0];
      view.setBounds(RECT);
      expect(current().bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });
      size.current = [1280, 800];
      win.emit(event);
      expect(current().bounds).toEqual(RECT);
      expect(current().visible).toBe(true);
    },
  );

  it("keeps a hidden view hidden when the window is restored", () => {
    const { view, loadPage, current, win } = setup();
    view.statusChanged(ready);
    loadPage();
    view.show(RECT);
    view.hide();
    win.emit("restore");
    expect(current().visible).toBe(false);
  });
});
