import { useEffect, useMemo, useRef } from "react";
import type {
  AssistantView,
  ChatItem,
  FileRestoreSummary,
} from "../../../shared/agent";
import { Markdown } from "./Markdown";
import { Sources } from "./Sources";
import { ToolStep } from "./ToolStep";
import { UserMessage } from "./UserMessage";

type Props = {
  items: ChatItem[];
  /** The reply being written; it continues the last assistant item when there is one. */
  live: AssistantView | null;
  running: boolean;
  costUsd: number;
  onEdit: (entryId: string, text: string) => Promise<boolean>;
  onOpenAttachment: (entryId: string, path: string) => void;
  onRestoreFiles: (entryId: string) => Promise<FileRestoreSummary | null>;
};

/** How close to the bottom still counts as following it. */
const FOLLOW_PX = 40;

export function formatCost(usd: number): string {
  return usd < 0.01 ? "< US$0.01" : `US$${usd.toFixed(2)}`;
}

function Assistant({
  message,
  streaming,
}: {
  message: AssistantView;
  streaming: boolean;
}) {
  const last = message.parts.length - 1;
  return (
    <div className="my-3 text-[14px] leading-relaxed">
      {message.parts.map((part, i) => {
        if (part.type === "tool") return <ToolStep key={i} step={part.step} />;
        if (part.type === "text") return <Markdown key={i} text={part.text} />;
        if (part.type === "sources") return <Sources key={i} {...part} />;
        return (
          <details key={i} className="my-1 text-[13px] text-ink-soft">
            <summary className="cursor-pointer select-none">
              {streaming && i === last ? "思考中…" : "思考過程"}
            </summary>
            <p className="mt-1 whitespace-pre-wrap">{part.text}</p>
          </details>
        );
      })}
      {message.stopped && <p className="text-[12px] text-ink-faint">已停止</p>}
      {message.error && (
        <p role="alert" className="mt-1 text-[13px] text-danger">
          {message.error}
        </p>
      )}
    </div>
  );
}

/** The saved items, with the live reply folded into the last assistant item. */
function withLive(items: ChatItem[], live: AssistantView | null): ChatItem[] {
  if (!live) return items;
  const last = items[items.length - 1];
  if (last?.role !== "assistant")
    return [...items, { role: "assistant", ...live }];
  const merged: ChatItem = {
    ...last,
    parts: [...last.parts, ...live.parts],
    error: live.error ?? last.error,
    stopped: live.stopped || last.stopped,
  };
  return [...items.slice(0, -1), merged];
}

export function Transcript(p: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const shown = useMemo(() => withLive(p.items, p.live), [p.items, p.live]);

  // Until the model's first words the reply is empty, which takes some seconds.
  const last = shown.at(-1);
  const answering = last?.role === "assistant" && last.parts.length > 0;

  // Follow new text unless the student scrolled up to read; a message of theirs is always shown.
  const asked = p.items.findLast((i) => i.role === "user")?.id;
  const lastAsked = useRef(asked);
  useEffect(() => {
    const el = scroller.current;
    if (lastAsked.current !== asked) following.current = true;
    lastAsked.current = asked;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [shown, p.running, asked]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-1"
      >
        {shown.map((item, i) =>
          item.role === "user" ? (
            <UserMessage
              key={item.id}
              message={item}
              running={p.running}
              onEdit={p.onEdit}
              onOpenAttachment={p.onOpenAttachment}
              onRestoreFiles={p.onRestoreFiles}
            />
          ) : (
            <Assistant
              key={item.id}
              message={item}
              streaming={p.running && i === shown.length - 1}
            />
          ),
        )}
        {p.running && !answering && (
          <p role="status" className="my-3 text-[13px] text-ink-soft">
            思考中…
          </p>
        )}
      </div>
      {p.costUsd > 0 && (
        <p className="px-4 pb-1 text-right font-num text-[12px] text-ink-faint">
          本段對話 {formatCost(p.costUsd)}
        </p>
      )}
    </div>
  );
}
