"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { buttonClass } from "@/components/use-action";
import { phaseLabel } from "@/lib/agent-labels";
import type { AgentSnapshot, PlannerBridge } from "@/lib/desktop-bridge";
import { AgentEntry } from "./agent-entry";
import { useZhGuard } from "./use-zh-guard";

/** The bridge's limit (desktop/src/gemini/ipc.ts). */
const MAX_PROMPT_LENGTH = 8000;

const primaryClass =
  "rounded bg-sky-700 px-4 py-1 text-sm text-white hover:bg-sky-800 disabled:opacity-50";

/**
 * The conversation: entries, the running turn's line and the composer. Draws `snapshot`
 * only; every action goes to main through `agent`. Text only: images reach the model as
 * 工作區 files the agent reads.
 */
export function AgentChat({
  agent,
  snapshot,
  initialText,
  onSnapshot,
}: {
  agent: PlannerBridge["agent"];
  snapshot: AgentSnapshot;
  initialText: string;
  onSnapshot: (snapshot: AgentSnapshot) => void;
}) {
  const [text, setText] = useState(initialText);
  const [sending, setSending] = useState(false);
  const guard = useZhGuard();
  const end = useRef<HTMLDivElement>(null);
  const { turn, entries } = snapshot;
  const running = turn.state === "running";
  const ready = snapshot.runtime.state === "ready";
  const canSend = ready && !running && !sending && text.trim() !== "";
  const last = entries.at(-1);

  // Keep the newest entry in view.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [entries.length, last]);

  async function send(value: string) {
    const prompt = value.trim();
    if (prompt === "") return;
    setSending(true);
    try {
      const { ok } = await agent.send(prompt);
      if (ok && value === text) setText("");
    } catch {
      // main refused it; the text stays for another try
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter breaks the line; Enter while an IME composes picks a word.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (canSend) void send(text);
  }

  async function newConversation() {
    try {
      onSnapshot(await agent.newConversation());
    } catch {
      // the next pushed snapshot shows the state
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded border border-zinc-300 p-3 dark:border-zinc-700"
      >
        {entries.map((entry) => (
          <AgentEntry
            key={entry.id}
            entry={entry}
            guard={guard}
            busy={running || sending || !ready}
            onAnswer={(askId, allow) => agent.answer(askId, allow)}
            onRetry={(retry) => void send(retry)}
          />
        ))}
        {turn.state === "running" && (
          <p role="status" className="text-xs text-zinc-600 dark:text-zinc-400">
            {phaseLabel(turn.phase, turn.elapsedS)}
          </p>
        )}
        <div ref={end} />
      </div>
      <textarea
        aria-label="想請 AI 代理做什麼？"
        placeholder="想請 AI 代理做什麼？"
        className="min-h-20 rounded border border-zinc-300 p-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        maxLength={MAX_PROMPT_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={buttonClass}
          onClick={() => void newConversation()}
        >
          新對話
        </button>
        {running && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => void agent.cancel().catch(() => {})}
          >
            停止
          </button>
        )}
        <button
          type="button"
          className={primaryClass}
          disabled={!canSend}
          onClick={() => void send(text)}
        >
          送出
        </button>
      </div>
    </div>
  );
}
