import { useState } from "react";
import type { Result } from "../../../shared/api";
import { Button } from "../ui/Button";
import { Composer } from "./Composer";
import { ConversationMenu } from "./ConversationMenu";
import { useAgent } from "./use-agent";

/** The AI panel beside the week and the 課程 page. */
export function AgentPanel({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { view, live, conversations, refreshConversations } = useAgent();
  const [error, setError] = useState<string | null>(null);

  /** Runs a call, shows its error under the composer, and reports whether it worked. */
  async function run(call: Promise<Result>) {
    const r = await call;
    setError(r.ok ? null : r.error);
    return r.ok;
  }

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
          onOpen={(id) => void run(window.api.agentOpen(id))}
          onNew={() => void run(window.api.agentNew())}
        />
      </div>

      {!view.hasKey ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-[15px]">還沒有 API 金鑰</p>
          <Button variant="primary" onClick={onOpenSettings}>
            前往設定
          </Button>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {view.items.length === 0 && !live ? (
              <p className="py-8 text-center text-[13px] text-ink-soft">
                交給 AI 的事，例如：讀第1章教材整理重點
              </p>
            ) : (
              [
                ...view.items,
                ...(live ? [{ role: "assistant" as const, ...live }] : []),
              ].map((item) => (
                <p key={item.id} className="whitespace-pre-wrap">
                  {item.role === "user"
                    ? item.text
                    : item.parts
                        .map((p) => (p.type === "text" ? p.text : ""))
                        .join("")}
                </p>
              ))
            )}
          </div>
          {shownError && (
            <p role="alert" className="px-4 pb-2 text-[13px] text-danger">
              {shownError}
            </p>
          )}
          <Composer
            running={view.running}
            onSend={(text) => run(window.api.agentSend(text))}
            onStop={() => void run(window.api.agentStop())}
          />
        </>
      )}
    </aside>
  );
}
