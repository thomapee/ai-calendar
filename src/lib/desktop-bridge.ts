// What the desktop shell sends about AI 代理 (mirrors desktop/src/gemini/snapshot.ts). Codes
// only: every string a student reads is the renderer's (src/lib/agent-labels.ts).

export type RefuseReason =
  | "protected"
  | "agent-config"
  | "outside"
  | "install"
  | "system"
  | "download-run"
  | "subexpression"
  | "recursive-delete"
  | "too-long"
  | "unsupported";

/** Run a command (the ask card) or save a file in 桌面, 文件 or 下載 (the save card). */
export type AskInfo =
  | {
      kind: "command";
      command: string;
      folder: string;
      description: string | null;
    }
  | { kind: "save"; file: string; folder: string };

export type AgentToolKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other";

export type AgentEntry =
  | { type: "user" | "reply"; id: string; text: string }
  | {
      type: "tool";
      id: string;
      kind: AgentToolKind;
      plannerTool: string | null;
      status: "running" | "done" | "failed" | "refused";
      reason: RefuseReason | null;
    }
  | ({
      type: "ask";
      id: string;
      answer: "allowed" | "refused" | null;
    } & AskInfo)
  | {
      type: "notice";
      id: string;
      code: "restarted" | "quarantined" | "cancelled";
    }
  | {
      type: "error";
      id: string;
      code:
        | "bad_key"
        | "no_credit"
        | "no_key"
        | "unavailable"
        | "quarantine_failed";
      retryText: string | null;
    };

export type AgentTurn =
  | { state: "idle" }
  | {
      state: "running";
      elapsedS: number;
      phase: "thinking" | "preparing-command" | "waiting-for-you" | "working";
    };

export type AgentSnapshot = {
  keySet: boolean;
  runtime: {
    state: "idle" | "starting" | "ready" | "failed";
    /** Seconds since this start began; only while starting. */
    elapsedS?: number;
    /** Why it failed, when the student can fix it. */
    error?: "quarantine_failed";
  };
  turn: AgentTurn;
  entries: AgentEntry[];
};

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
    /** Starts Gemini CLI when a key is set (call only after the privacy notice). */
    open(): Promise<AgentSnapshot>;
    restart(): Promise<AgentSnapshot>;
    /** 新對話: ends a running turn and clears the chat. */
    newConversation(): Promise<AgentSnapshot>;
    /** At most 8,000 characters; false while a turn runs or the agent is not ready. */
    send(text: string): Promise<{ ok: boolean }>;
    cancel(): Promise<void>;
    answer(askId: string, allow: boolean): Promise<{ ok: boolean }>;
    /** Returns an unsubscribe function. */
    onSnapshot(callback: (snapshot: AgentSnapshot) => void): () => void;
  };
};
