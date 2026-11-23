import { useEffect, useRef, useState } from "react";
import type { AiContext } from "../../../shared/agent";
import type { Result } from "../../../shared/api";
import type { Data } from "../../../shared/types";
import { Button } from "../ui/Button";
import { Composer } from "./Composer";
import { ConversationMenu } from "./ConversationMenu";
import { Transcript } from "./Transcript";
import { useAgent } from "./use-agent";

type Props = {
  onOpenSettings: () => void;
  /** Names for the chips. */
  data: Readonly<Data>;
  /** What the student is looking at; it goes along with every message. */
  context: AiContext;
  onClearContext: (key: "assignmentId" | "range") => void;
  /** A message to send once, as soon as the conversation is ready. */
  autoSend: string | null;
  onAutoSent: () => void;
  /** Focuses the composer each time it changes. */
  focusKey?: number;
};

const WEEKDAYS = "日一二三四五六";

/** 「11/25（三）14:00–16:00」 */
function rangeLabel({ date, start, end }: NonNullable<AiContext["range"]>) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${m}/${d}（${weekday}）${start}–${end}`;
}

function Chip({
  label,
  removeLabel,
  onRemove,
}: {
  label: string;
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <span className="flex max-w-full items-center gap-1 rounded-full border border-line-strong bg-surface py-0.5 pr-1 pl-2.5 text-[12px]">
      <span className="truncate">{label}</span>
      <button
        type="button"
        aria-label={removeLabel}
        onClick={onRemove}
        className="rounded-full px-1 text-ink-faint hover:bg-ink/8 hover:text-ink"
      >
        ×
      </button>
    </span>
  );
}

/** The AI panel beside the week and the 課程 page. */
export function AgentPanel({
  onOpenSettings,
  data,
  context,
  onClearContext,
  autoSend,
  onAutoSent,
  focusKey = 0,
}: Props) {
  const { view, live, conversations, refreshConversations } = useAgent();
  const [error, setError] = useState<string | null>(null);

  // A 作業 that was deleted (or undone away) is not worth a chip or a mention.
  const assignment = context.assignmentId
    ? data.assignments.find((a) => a.id === context.assignmentId)
    : undefined;
  const sentContext: AiContext = {
    ...(assignment && { assignmentId: assignment.id }),
    ...(context.range && { range: context.range }),
  };

  /** Runs a call, shows its error under the composer, and reports whether it worked. */
  async function run(call: Promise<Result>) {
    const r = await call;
    setError(r.ok ? null : r.error);
    return r.ok;
  }

  /** Another conversation is about something else: the chips go (after a successful switch). */
  const clearContext = (switched: boolean) => {
    if (!switched) return;
    onClearContext("assignmentId");
    onClearContext("range");
  };

  const send = (text: string) =>
    run(
      Object.keys(sentContext).length > 0
        ? window.api.agentSend(text, sentContext)
        : window.api.agentSend(text),
    );

  const ready = view !== null;
  const hasKey = view?.hasKey ?? false;
  // A message that arrived while there was no key: once there is one it becomes the draft.
  const [draft, setDraft] = useState<{ text: string; id: number }>();
  const waitedForKey = useRef(false);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    if (autoSend === null || !ready) return;
    if (!hasKey) {
      waitedForKey.current = true; // stays pending; the panel asks for a key meanwhile
      return;
    }
    onAutoSent();
    if (waitedForKey.current) {
      waitedForKey.current = false;
      setDraft((d) => ({ text: autoSend, id: (d?.id ?? 0) + 1 }));
    } else void sendRef.current(autoSend);
  }, [autoSend, ready, hasKey, onAutoSent]);

  if (!view) return null;
  const shownError = error ?? view.error;

  return (
    <aside
      aria-label="AI"
      className="flex w-[420px] shrink-0 flex-col border-l border-line bg-surface"
    >
      <div className="flex h-11 shrink-0 items-center border-b border-line px-2">
        <ConversationMenu
          title={view.title}
          conversations={conversations}
          disabled={view.running}
          onOpenMenu={() => void refreshConversations()}
          onOpen={(id) => void run(window.api.agentOpen(id)).then(clearContext)}
          onNew={() => void run(window.api.agentNew()).then(clearContext)}
        />
      </div>

      {!view.hasKey ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-[15px]">還沒有 {view.provider} 的 API 金鑰</p>
          <p className="text-[13px] text-ink-soft">
            到設定貼上金鑰，或改選有金鑰的模型。
          </p>
          <Button variant="primary" onClick={onOpenSettings}>
            前往設定
          </Button>
        </div>
      ) : (
        <>
          {view.items.length === 0 && !live ? (
            <p className="flex-1 px-4 py-8 text-center text-[13px] text-ink-soft">
              交給 AI 的事，例如：讀第1章教材整理重點
            </p>
          ) : (
            <Transcript
              items={view.items}
              live={live}
              running={view.running}
              costUsd={view.costUsd}
              onEdit={(id, text) => void run(window.api.agentEdit(id, text))}
              onShowBranch={(id) => void run(window.api.agentShowBranch(id))}
            />
          )}
          {shownError && (
            <p role="alert" className="px-4 pb-2 text-[13px] text-danger">
              {shownError}
            </p>
          )}
          {(assignment || context.range) && (
            <div className="flex flex-wrap gap-1.5 px-3 pb-1">
              {assignment && (
                <Chip
                  label={`作業：${assignment.title}`}
                  removeLabel="移除作業"
                  onRemove={() => onClearContext("assignmentId")}
                />
              )}
              {context.range && (
                <Chip
                  label={`時段：${rangeLabel(context.range)}`}
                  removeLabel="移除時段"
                  onRemove={() => onClearContext("range")}
                />
              )}
            </div>
          )}
          <Composer
            running={view.running}
            focusKey={focusKey}
            draft={draft}
            onSend={send}
            onStop={() => void run(window.api.agentStop())}
          />
        </>
      )}
    </aside>
  );
}
