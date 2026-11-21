import { contextBridge, ipcRenderer } from "electron";
import type { Api, AppState } from "../shared/api";
import { CHANNELS } from "../shared/api";

const invoke =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args);

const api: Api = {
  getState: invoke(CHANNELS.getState) as Api["getState"],
  addEvent: invoke(CHANNELS.addEvent) as Api["addEvent"],
  updateEvent: invoke(CHANNELS.updateEvent) as Api["updateEvent"],
  deleteEvent: invoke(CHANNELS.deleteEvent) as Api["deleteEvent"],
  addCategory: invoke(CHANNELS.addCategory) as Api["addCategory"],
  updateCategory: invoke(CHANNELS.updateCategory) as Api["updateCategory"],
  deleteCategory: invoke(CHANNELS.deleteCategory) as Api["deleteCategory"],
  updateSettings: invoke(CHANNELS.updateSettings) as Api["updateSettings"],
  undo: invoke(CHANNELS.undo) as Api["undo"],
  redo: invoke(CHANNELS.redo) as Api["redo"],
  onState: (cb) => {
    const listener = (_event: unknown, state: AppState) => cb(state);
    ipcRenderer.on(CHANNELS.state, listener);
    return () => ipcRenderer.removeListener(CHANNELS.state, listener);
  },
};

contextBridge.exposeInMainWorld("api", api);
