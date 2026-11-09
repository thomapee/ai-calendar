import { contextBridge, ipcRenderer } from "electron";

type AgentStatus = {
  state: "idle" | "starting" | "ready" | "failed";
  elapsedS?: number;
  settingsWritable: boolean;
};
type Rect = { x: number; y: number; width: number; height: number };

// Mirrors `PlannerBridge` in src/lib/desktop-bridge.ts. No method returns the key or dsh's URL.
contextBridge.exposeInMainWorld("planner", {
  isDesktop: true,
  apiKey: {
    status: () => ipcRenderer.invoke("planner:api-key:status"),
    save: (key: string) => ipcRenderer.invoke("planner:api-key:save", key),
    clear: () => ipcRenderer.invoke("planner:api-key:clear"),
  },
  agent: {
    open: (rect: Rect) => ipcRenderer.invoke("planner:agent:open", rect),
    setBounds: (rect: Rect) => ipcRenderer.invoke("planner:agent:bounds", rect),
    hide: () => ipcRenderer.invoke("planner:agent:hide"),
    restart: () => ipcRenderer.invoke("planner:agent:restart"),
    prefill: (prompt: string) =>
      ipcRenderer.invoke("planner:agent:prefill", prompt),
    onStatus: (callback: (status: AgentStatus) => void) => {
      const listener = (_event: unknown, status: AgentStatus) =>
        callback(status);
      ipcRenderer.on("planner:agent:status", listener);
      return () => {
        ipcRenderer.removeListener("planner:agent:status", listener);
      };
    },
  },
});
