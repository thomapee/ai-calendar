/** What the agent tab is told (`planner:agent:status`); dsh's URL stays in the main process. */
export type AgentStatus = {
  state: "idle" | "starting" | "ready" | "failed";
  /** Seconds since this start began; only while starting. */
  elapsedS?: number;
  settingsWritable: boolean;
};

/** The agent view's place in the window, in CSS pixels from the top-left of the page. */
export type AgentRect = { x: number; y: number; width: number; height: number };

/** The surface the Electron preload exposes as `window.planner`. No method returns the key. */
export type PlannerBridge = {
  isDesktop: true;
  apiKey: {
    status(): Promise<{ set: boolean }>;
    /** Checks the key with Google first; a key without paid credit is kept with a warning. */
    save(
      key: string,
    ): Promise<{ ok: true; warning?: string } | { ok: false; error: string }>;
    clear(): Promise<void>;
  };
  agent: {
    /** Starts dsh if needed and shows its view at `rect`. */
    open(rect: AgentRect): Promise<AgentStatus>;
    setBounds(rect: AgentRect): Promise<boolean>;
    /** Hides the view (it stays loaded). */
    hide(): Promise<void>;
    restart(): Promise<AgentStatus>;
    /** Queued until dsh is ready; the newest prompt wins. At most 8,000 characters. */
    prefill(prompt: string): Promise<{ ok: boolean }>;
    /** Returns an unsubscribe function. */
    onStatus(callback: (status: AgentStatus) => void): () => void;
  };
};
