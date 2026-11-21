import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Api, AppState, InvokeMethod } from "../shared/api";
import { CHANNELS } from "../shared/api";

const invokers = Object.fromEntries(
  (Object.keys(CHANNELS) as (InvokeMethod | "state")[])
    .filter((m): m is InvokeMethod => m !== "state")
    .map((m) => [
      m,
      (...args: unknown[]) => ipcRenderer.invoke(CHANNELS[m], ...args),
    ]),
) as Pick<Api, InvokeMethod>;

const api: Api = {
  ...invokers,
  onState: (cb) => {
    const listener = (_event: unknown, state: AppState) => cb(state);
    ipcRenderer.on(CHANNELS.state, listener);
    return () => ipcRenderer.removeListener(CHANNELS.state, listener);
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld("api", api);
