import { contextBridge, ipcRenderer } from "electron";
import type { AgentSnapshot } from "./gemini/snapshot";

// Mirrors `PlannerBridge` in src/lib/desktop-bridge.ts. No method returns the key or a token.
contextBridge.exposeInMainWorld("planner", {
  isDesktop: true,
  apiKey: {
    status: () => ipcRenderer.invoke("planner:api-key:status"),
    save: (key: string) => ipcRenderer.invoke("planner:api-key:save", key),
    clear: () => ipcRenderer.invoke("planner:api-key:clear"),
  },
  agent: {
    open: () => ipcRenderer.invoke("planner:agent:open"),
    restart: () => ipcRenderer.invoke("planner:agent:restart"),
    newConversation: () => ipcRenderer.invoke("planner:agent:new"),
    send: (text: string) => ipcRenderer.invoke("planner:agent:send", text),
    cancel: () => ipcRenderer.invoke("planner:agent:cancel"),
    answer: (askId: string, allow: boolean) =>
      ipcRenderer.invoke("planner:agent:answer", { askId, allow }),
    onSnapshot: (callback: (snapshot: AgentSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: AgentSnapshot) =>
        callback(snapshot);
      ipcRenderer.on("planner:agent:snapshot", listener);
      return () => {
        ipcRenderer.removeListener("planner:agent:snapshot", listener);
      };
    },
  },
});
