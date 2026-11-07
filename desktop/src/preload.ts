import { contextBridge, ipcRenderer } from "electron";

// Mirrors `PlannerBridge` in src/lib/desktop-bridge.ts. No method returns the key.
contextBridge.exposeInMainWorld("planner", {
  isDesktop: true,
  apiKey: {
    status: () => ipcRenderer.invoke("planner:api-key:status"),
    save: (key: string) => ipcRenderer.invoke("planner:api-key:save", key),
    clear: () => ipcRenderer.invoke("planner:api-key:clear"),
  },
});
