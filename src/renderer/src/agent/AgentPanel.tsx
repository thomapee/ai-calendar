import { useEffect, useEffectEvent, useState, type DragEvent } from "react";
import type { AiContext } from "../../../shared/agent";
import type { Result } from "../../../shared/api";
import { WEEKDAYS } from "../../../shared/calendar";
import type { Data } from "../../../shared/types";
import { MAX_ATTACHMENTS } from "../../../shared/attachments";
import { Button, Toast } from "../ui";
import { Composer } from "./Composer";
import { ConversationMenu } from "./ConversationMenu";
import { Transcript } from "./Transcript";
import { useAgent } from "./use-agent";
import { useAttachments, type Pending } from "./use-attachments";

/**
 * A message handed to the AI from elsewhere (交給 AI, AI 拆步驟). It belongs to the app, not
 * to the panel, so it survives the panel closing and a trip to 設定. `send` goes out as soon as
 * the conversation is ready; with no key it becomes a `draft`, which waits for a key and then
 * lands in the message box unsent. `id` tells two hand-overs with equal text apart.
 */
export type Handover = { text: string; mode: "send" | "draft"; id: number };

type Props = {
  onOpenSettings: () => void;
  /** Names for the chips. */
  data: Readonly<Data>;
  /** What the student is looking at; it goes along with every message. */
  context: AiContext;
  onClearContext: (key: "assignmentId" | "range") => void;
  /** A message handed over by the page; the panel sends it or drafts it, then clears it. */
  handover: Handover | null;
  onHandover: (next: Handover | null) => void;
  /** Focuses the composer each time it changes. */
  focusKey?: number;
};

/** A drag that carries files (not text or a link). */
const carriesFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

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
  handover,
  onHandover,
  focusKey = 0,
}: Props) {
  const { view, live, conversations, refreshConversations } = useAgent();
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const attachments = useAttachments(() =>
    setToast((t) => ({
      text: `一則訊息最多附上 ${MAX_ATTACHMENTS} 個檔案`,
      key: (t?.key ?? 0) + 1,
    })),
  );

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

  /** Another conversation is about something else: the chips and a waiting hand-over go. */
  const afterSwitch = (switched: boolean) => {
    if (!switched) return;
    onClearContext("assignmentId");
    onClearContext("range");
    onHandover(null);
  };

  /**
   * Sends a message with the files picked for it. Pasted data has no file yet, so main saves it
   * first; the picked files leave the box only once the message has been accepted.
   */
  async function send(text: string, picked: Pending[] = []) {
    const paths: string[] = [];
    for (const p of picked) {
      if (p.path) {
        paths.push(p.path);
        continue;
      }
      const saved = await window.api.agentSaveAttachment(
        new Uint8Array(await p.file.arrayBuffer()),
        p.name,
      );
      if (!saved.ok) {
        setError(saved.error);
        return false;
      }
      paths.push(saved.value);
    }
    const context =
      Object.keys(sentContext).length > 0 ? sentContext : undefined;
    const sent = await run(
      paths.length > 0
        ? window.api.agentSend(text, context, paths)
        : context
          ? window.api.agentSend(text, context)
          : window.api.agentSend(text),
    );
    if (sent) attachments.remove(picked.map((p) => p.id));
    return sent;
  }

  const ready = view !== null;
  const hasKey = view?.hasKey ?? false;
  const sendHandover = useEffectEvent((text: string) => void send(text));
  useEffect(() => {
    if (!handover || !ready) return;
    if (!hasKey) {
      // The panel asks for a key meanwhile; the text keeps waiting as a draft.
      if (handover.mode === "send") onHandover({ ...handover, mode: "draft" });
      return;
    }
    // With a key a draft is already in the box (the Composer mounted in this same commit and
    // took its text), so only a message to send still has to go out.
    onHandover(null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- send sets state only after its reply.
    if (handover.mode === "send") sendHandover(handover.text);
  }, [handover, ready, hasKey, onHandover]);

  if (!view) return null;
  const shownError = error ?? view.error;

  return (
    <aside
      aria-label="AI"
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        if (view.hasKey) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(false);
        if (view.hasKey) attachments.add(Array.from(e.dataTransfer.files));
      }}
      className={`relative flex w-[420px] shrink-0 flex-col border-l border-line bg-surface ${dragging ? "outline-2 -outline-offset-2 outline-ink outline-dashed" : ""}`}
    >
      <div className="flex h-14 shrink-0 items-center border-b border-line px-2">
        <ConversationMenu
          title={view.title}
          conversations={conversations}
          disabled={view.running}
          onOpenMenu={() => void refreshConversations()}
          onOpen={(id) => void run(window.api.agentOpen(id)).then(afterSwitch)}
          onNew={() => void run(window.api.agentNew()).then(afterSwitch)}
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
              onOpenAttachment={(id, path) =>
                void run(window.api.agentOpenAttachment(id, path))
              }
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
            initialText={handover?.mode === "draft" ? handover.text : undefined}
            running={view.running}
            focusKey={focusKey}
            onSend={(text) => send(text, attachments.items)}
            attachments={attachments.items}
            onAttach={attachments.add}
            onRemoveAttachment={(id) => attachments.remove([id])}
            onStop={() => void run(window.api.agentStop())}
          />
        </>
      )}
      {toast && (
        <Toast
          key={toast.key}
          text={toast.text}
          onClose={() => setToast(null)}
        />
      )}
    </aside>
  );
}
