import type { RuntimeStatus } from "./supervisor";

// What main sends the renderer about AI 代理 (mirrored in src/lib/desktop-bridge.ts). Codes only:
// the renderer owns every string a student reads.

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
  | {
      type: "ask";
      id: string;
      command: string;
      folder: string;
      description: string | null;
      answer: "allowed" | "refused" | null;
    }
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
  runtime: { state: RuntimeStatus["state"]; elapsedS?: number };
  turn: AgentTurn;
  entries: AgentEntry[];
};
