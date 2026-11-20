import type { AcpConnection } from "./acp";
import { QuarantineError } from "./quarantine";
import type {
  AgentEntry,
  AgentToolKind,
  AgentTurn,
  AskInfo,
  RefuseReason,
} from "./snapshot";

export type { AskInfo } from "./snapshot";

export type Decision =
  | { action: "allow" }
  | { action: "refuse"; reason: RefuseReason }
  | { action: "ask"; ask: AskInfo };

export type ConversationState = { turn: AgentTurn; entries: AgentEntry[] };

export type ConversationDeps = {
  /** The ready runtime's connection, or null. */
  connection(): AcpConnection | null;
  /** The planner MCP endpoint and its Bearer token, given to every session. */
  mcp: { url: string; token: string };
  workspace: string;
  /** Runs before every `session/new` (the workspace `.gemini` check). */
  beforeSession(): Promise<"quarantined" | null>;
  decide(toolCall: unknown): Decision;
  onChange(state: ConversationState): void;
  log(line: string): void;
  now?: () => number;
};

/** A session/new unanswered this long ends the turn as unavailable (the student can retry). */
export const SESSION_NEW_TIMEOUT_MS = 60_000;

/** Error markers the `/llm` proxy puts in its 400 bodies (src/server/proxy/llm-proxy.ts). */
const MARKERS: Array<[string, "bad_key" | "no_credit" | "no_key"]> = [
  ["PLANNER_BAD_KEY", "bad_key"],
  ["PLANNER_NO_CREDIT", "no_credit"],
  ["PLANNER_NO_KEY", "no_key"],
];

const KINDS: readonly AgentToolKind[] = [
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
];

type PermissionOption = { optionId?: unknown; kind?: unknown };
type ToolUpdate = {
  toolCallId?: unknown;
  status?: unknown;
  kind?: unknown;
};
type ToolEntry = Extract<AgentEntry, { type: "tool" }>;
type AskEntry = Extract<AgentEntry, { type: "ask" }>;
type Running = {
  /** Bumped when a turn ends early, so a late reply from the agent is ignored. */
  gen: number;
  startedAt: number;
  phase: Extract<AgentTurn, { state: "running" }>["phase"];
};

const toolKind = (k: unknown): AgentToolKind =>
  typeof k === "string" && (KINDS as readonly string[]).includes(k)
    ? (k as AgentToolKind)
    : "other";

const toolStatus = (s: unknown): ToolEntry["status"] | null =>
  s === "completed"
    ? "done"
    : s === "failed"
      ? "failed"
      : s === "pending" || s === "in_progress"
        ? "running"
        : null;

/** `get_today` from Gemini CLI's `mcp_planner_get_today__mcp_planner_get_today_<n>_0`. */
const plannerToolOf = (id: string): string | null =>
  /^mcp_planner_([a-z][a-z0-9_]*?)__/.exec(id)?.[1] ?? null;

/** The error code for a failed prompt, from the proxy's markers anywhere in the error. */
export function errorCode(
  error: unknown,
): "bad_key" | "no_credit" | "no_key" | "unavailable" {
  let text = "";
  try {
    const e = error as { message?: unknown; data?: unknown };
    const message = typeof e?.message === "string" ? e.message : "";
    text = `${message} ${JSON.stringify(e?.data ?? null)}`;
  } catch {
    text = String(error);
  }
  return (
    MARKERS.find(([marker]) => text.includes(marker))?.[1] ?? "unavailable"
  );
}

/**
 * One AI 代理 conversation over ACP: a session created lazily on the first send, the entries the
 * chat shows, the running turn, and the student's open asks. Main holds it; the renderer only
 * draws `state()`.
 */
export class Conversation {
  private entries: AgentEntry[] = [];
  private sessionId: string | null = null;
  private running: Running | null = null;
  private gen = 0;
  private nextId = 1;
  /** toolCallId → entry id. */
  private tools = new Map<string, string>();
  /** The reply entry the next message chunk appends to. */
  private replyId: string | null = null;
  private asks = new Map<string, { resolve(allow: boolean | null): void }>();
  private last: ConversationState = { turn: { state: "idle" }, entries: [] };
  private readonly now: () => number;

  constructor(private readonly deps: ConversationDeps) {
    this.now = deps.now ?? Date.now;
  }

  state(): ConversationState {
    return this.last;
  }

  /** Re-pushes the running turn with fresh seconds (the 1 s ticker). */
  tick(): void {
    if (this.running) this.push();
  }

  /** Starts a turn; false when one is running or the runtime is not ready. */
  send(text: string): Promise<boolean> {
    const connection = this.deps.connection();
    if (this.running || !connection) return Promise.resolve(false);
    const gen = ++this.gen;
    this.running = { gen, startedAt: this.now(), phase: "thinking" };
    this.add({ type: "user", id: this.id(), text });
    this.replyId = null;
    void this.runTurn(connection, text, gen);
    return Promise.resolve(true);
  }

  cancel(): void {
    if (!this.running) return;
    if (!this.sessionId) {
      // Still creating the session: there is nothing to cancel on the agent's side, so the turn
      // ends here and the pending session/new (or beforeSession) is abandoned by its gen.
      this.gen++;
      this.endTurn();
      this.add({ type: "notice", id: this.id(), code: "cancelled" });
      return;
    }
    const connection = this.deps.connection();
    if (this.sessionId && connection)
      connection.notify("session/cancel", { sessionId: this.sessionId });
    this.closeAsks();
  }

  /** 新對話: ends any running turn, forgets the session and clears the chat. */
  reset(): void {
    this.cancel();
    this.gen++;
    this.running = null;
    this.sessionId = null;
    this.entries = [];
    this.tools.clear();
    this.replyId = null;
    this.push();
  }

  /** The student answered an ask card; false when there is no such open ask. */
  answer(askId: string, allow: boolean): boolean {
    const pending = this.asks.get(askId);
    if (!pending) return false;
    this.asks.delete(askId);
    pending.resolve(allow);
    return true;
  }

  /** The runtime died and came back: its session is gone with it. */
  runtimeRestarted(): void {
    this.closeAsks();
    this.sessionId = null;
    if (this.running) {
      this.gen++;
      this.running = null;
      this.entries = this.entries.map((e) =>
        e.type === "tool" && e.status === "running"
          ? { ...e, status: "failed" }
          : e,
      );
    }
    this.add({ type: "notice", id: this.id(), code: "restarted" });
  }

  handleUpdate(params: unknown): void {
    const p = params as {
      sessionId?: unknown;
      update?: Record<string, unknown>;
    };
    if (!this.running || !p?.update || p.sessionId !== this.sessionId) return;
    const u = p.update;
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const content = u.content as
          { type?: unknown; text?: unknown } | undefined;
        if (content?.type !== "text" || typeof content.text !== "string")
          return;
        this.running.phase = "working";
        const reply = this.replyId
          ? this.entries.find((e) => e.id === this.replyId)
          : undefined;
        if (reply && reply.type === "reply") {
          this.replace({ ...reply, text: reply.text + content.text });
        } else {
          const id = this.id();
          this.replyId = id;
          this.add({ type: "reply", id, text: content.text });
        }
        return;
      }
      case "agent_thought_chunk":
        // The thought text is never stored or shown.
        this.running.phase = "thinking";
        this.push();
        return;
      case "tool_call":
      case "tool_call_update":
        this.onTool(u, u.sessionUpdate === "tool_call");
        return;
      default:
        return;
    }
  }

  /** Answers `session/request_permission` with the decision, asking the student if needed. */
  async handlePermission(params: unknown): Promise<unknown> {
    const p = params as { options?: unknown; toolCall?: ToolUpdate } | null;
    const options = Array.isArray(p?.options)
      ? (p.options as PermissionOption[])
      : [];
    const pick = (kind: "allow_once" | "reject_once") => {
      const option = options.find((o) => o?.kind === kind);
      return typeof option?.optionId === "string"
        ? { outcome: { outcome: "selected", optionId: option.optionId } }
        : { outcome: { outcome: "cancelled" } };
    };
    let decision: { action: string; reason?: RefuseReason; ask?: AskInfo };
    try {
      decision = this.deps.decide(p?.toolCall);
    } catch {
      decision = { action: "refuse", reason: "unsupported" };
    }
    const toolCall = p?.toolCall ?? {};
    const entryId = this.running ? this.onTool(toolCall, true) : null;
    if (decision.action === "allow") return pick("allow_once");
    if (decision.action === "ask" && decision.ask && this.running) {
      const ask: AskEntry = {
        type: "ask",
        id: this.id(),
        ...decision.ask,
        answer: null,
      };
      this.running.phase = "waiting-for-you";
      this.add(ask);
      const allow = await new Promise<boolean | null>((resolve) =>
        this.asks.set(ask.id, { resolve }),
      );
      this.asks.delete(ask.id);
      const current = this.entries.find((e) => e.id === ask.id);
      if (current?.type === "ask")
        this.replace({ ...current, answer: allow ? "allowed" : "refused" });
      if (allow === null) return { outcome: { outcome: "cancelled" } };
      if (this.running) this.running.phase = "working";
      this.push();
      return pick(allow ? "allow_once" : "reject_once");
    }
    const reason =
      decision.action === "refuse" && decision.reason
        ? decision.reason
        : "unsupported";
    const entry = entryId ? this.entries.find((e) => e.id === entryId) : null;
    if (entry?.type === "tool")
      this.replace({ ...entry, status: "refused", reason });
    return pick("reject_once");
  }

  private async runTurn(
    connection: AcpConnection,
    text: string,
    gen: number,
  ): Promise<void> {
    try {
      if (!this.sessionId) {
        if (
          (await this.deps.beforeSession()) === "quarantined" &&
          gen === this.gen
        )
          this.add({ type: "notice", id: this.id(), code: "quarantined" });
        if (gen !== this.gen) return;
        const created = await connection.request<{ sessionId?: unknown }>(
          "session/new",
          {
            cwd: this.deps.workspace,
            mcpServers: [
              {
                type: "http",
                name: "planner",
                url: this.deps.mcp.url,
                headers: [
                  {
                    name: "Authorization",
                    value: `Bearer ${this.deps.mcp.token}`,
                  },
                ],
              },
            ],
          },
          SESSION_NEW_TIMEOUT_MS,
        );
        if (gen !== this.gen) return;
        if (typeof created?.sessionId !== "string")
          throw new Error("session/new returned no sessionId");
        this.sessionId = created.sessionId;
      }
      const result = await connection.request<{ stopReason?: unknown }>(
        "session/prompt",
        { sessionId: this.sessionId, prompt: [{ type: "text", text }] },
      );
      if (gen !== this.gen) return;
      this.deps.log(`agent turn ended: ${String(result?.stopReason)}`);
      this.endTurn();
      if (result?.stopReason === "cancelled")
        this.add({ type: "notice", id: this.id(), code: "cancelled" });
      else this.push();
    } catch (error) {
      if (gen !== this.gen) return;
      if (error instanceof QuarantineError) {
        this.deps.log(`agent session not started: ${error.message}`);
        this.endTurn();
        this.add({
          type: "error",
          id: this.id(),
          code: "quarantine_failed",
          retryText: null,
        });
        return;
      }
      const code = errorCode(error);
      this.deps.log(`agent turn failed: ${code}`);
      this.endTurn();
      this.add({
        type: "error",
        id: this.id(),
        code,
        retryText: code === "unavailable" ? text : null,
      });
    }
  }

  private endTurn(): void {
    this.closeAsks();
    this.running = null;
    this.replyId = null;
  }

  /** Answers every open ask with "cancelled" (the turn is over). */
  private closeAsks(): void {
    for (const [, pending] of this.asks) pending.resolve(null);
    this.asks.clear();
  }

  /** Creates or updates the tool entry for a tool_call(_update); returns its entry id. */
  private onTool(u: ToolUpdate, create: boolean): string | null {
    if (typeof u.toolCallId !== "string" || !this.running) return null;
    const existingId = this.tools.get(u.toolCallId);
    const existing = existingId
      ? this.entries.find((e) => e.id === existingId)
      : undefined;
    const status = toolStatus(u.status);
    if (existing?.type === "tool") {
      const next: ToolEntry = { ...existing };
      if (u.kind !== undefined) next.kind = toolKind(u.kind);
      // A refused call stays refused when Gemini CLI reports it failed.
      if (status && existing.status !== "refused") next.status = status;
      this.replace(next);
      this.trackPhase(next.kind, u.status);
      return existing.id;
    }
    if (!create && status === null) return null;
    const id = this.id();
    this.tools.set(u.toolCallId, id);
    const kind = toolKind(u.kind);
    this.replyId = null;
    this.trackPhase(kind, u.status);
    this.add({
      type: "tool",
      id,
      kind,
      plannerTool: plannerToolOf(u.toolCallId),
      status: status ?? "running",
      reason: null,
    });
    return id;
  }

  private trackPhase(kind: AgentToolKind, status: unknown): void {
    if (!this.running || this.running.phase === "waiting-for-you") return;
    this.running.phase =
      kind === "execute" && status === "pending"
        ? "preparing-command"
        : "working";
  }

  private id(): string {
    return `e${this.nextId++}`;
  }

  private add(entry: AgentEntry): void {
    this.entries = [...this.entries, entry];
    this.push();
  }

  private replace(entry: AgentEntry): void {
    this.entries = this.entries.map((e) => (e.id === entry.id ? entry : e));
    this.push();
  }

  private push(): void {
    const turn: AgentTurn = this.running
      ? {
          state: "running",
          elapsedS: Math.max(
            0,
            Math.floor((this.now() - this.running.startedAt) / 1000),
          ),
          phase: this.running.phase,
        }
      : { state: "idle" };
    this.last = { turn, entries: this.entries };
    this.deps.onChange(this.last);
  }
}
