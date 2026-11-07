/** The surface the Electron preload exposes as `window.planner`. No method returns the key. */
export type PlannerBridge = {
  isDesktop: true;
  apiKey: {
    status(): Promise<{ set: boolean }>;
    save(key: string): Promise<{ ok: true } | { ok: false; error: string }>;
    clear(): Promise<void>;
  };
};
