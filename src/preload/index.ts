import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AgentEvent } from "../shared/agent";
import type { Api, AppState, InvokeMethod } from "../shared/api";
import { EVENT_CHANNELS, INVOKE_CHANNELS } from "../shared/api";
import type { TronClassDownloadProgress } from "../shared/tronclass";
import type { UpdateProgress } from "../shared/update";

const invokers = Object.fromEntries(
  (Object.keys(INVOKE_CHANNELS) as InvokeMethod[]).map((m) => [
    m,
    (...args: unknown[]) => ipcRenderer.invoke(INVOKE_CHANNELS[m], ...args),
  ]),
) as Pick<Api, InvokeMethod>;

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: Api = {
  ...invokers,
  onState: (cb) => listen<AppState>(EVENT_CHANNELS.state, cb),
  onAgent: (cb) => listen<AgentEvent>(EVENT_CHANNELS.agent, cb),
  onDownloadProgress: (cb) =>
    listen<TronClassDownloadProgress>(EVENT_CHANNELS.download, cb),
  onUpdateProgress: (cb) => listen<UpdateProgress>(EVENT_CHANNELS.update, cb),
  pathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld("api", api);
