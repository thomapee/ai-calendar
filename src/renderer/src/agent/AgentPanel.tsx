import type { AiContext } from "../../../shared/agent";
import type { Data } from "../../../shared/types";
import { MAX_ATTACHMENTS } from "../../../shared/attachments";
import { Button, Toast, useFileDrop, useInlineError, useToast } from "../ui";
import { Composer } from "./Composer";
import { ModelPicker } from "./ModelPicker";
import { SubmitCard } from "./SubmitCard";
import { AgyPermissionCard } from "./AgyPermissionCard";
import { AgySignIn } from "./AgySignIn";
import { AgyQuotaMenu } from "./AgyQuotaMenu";
import { ConversationMenu } from "./ConversationMenu";
import { Transcript } from "./Transcript";
import { useAgent } from "./use-agent";
import { useAttachments, type Pending } from "./use-attachments";

type Props = {
  onOpenSettings: () => void;
  /** Names for the chips. */
  data: Readonly<Data>;
  /** What the student is looking at; it goes along with every message. */
  context: AiContext;
  onClearContext: () => void;
  /** Focuses the composer each time it changes. */
  focusKey?: number;
};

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
  focusKey = 0,
}: Props) {
  const { view, live, conversations, refreshConversations } = useAgent();
  // Errors show under the composer.
  const { error, setError, run } = useInlineError();
  const { toast, show } = useToast();
  const attachments = useAttachments(() =>
    show(`一則訊息最多附上 ${MAX_ATTACHMENTS} 個檔案`),
  );
  const drop = useFileDrop(attachments.add, view?.hasKey ?? false);

  // A 作業 that was deleted (or undone away) is not worth a chip or a mention.
  const assignment = context.assignmentId
    ? data.assignments.find((a) => a.id === context.assignmentId)
    : undefined;
  const material =
    context.material &&
    data.courses.some((c) => c.id === context.material?.courseId)
      ? context.material
      : undefined;

  /** Another conversation is about something else: the chip goes. */
  const afterSwitch = (switched: boolean) => {
    if (switched) onClearContext();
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
    const sent = await run(
      window.api.agentSend(
        text,
        assignment ? { assignmentId: assignment.id } : material && { material },
        paths,
      ),
    );
    if (sent) attachments.remove(picked.map((p) => p.id));
    return sent;
  }

  if (!view) return null;
  const shownError = error ?? view.error;

  return (
    <aside
      aria-label="AI"
      {...drop.handlers}
      className={`relative flex w-[420px] shrink-0 flex-col border-l border-line bg-surface ${drop.over ? "outline-2 -outline-offset-2 outline-ink outline-dashed" : ""}`}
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
        {/* On Antigravity, once agy, signed in, has listed its own options. */}
        {view.agyOptions.some((o) => o.category === "model") && (
          <span className="ml-auto">
            <AgyQuotaMenu
              disabled={view.running}
              onSwitchAccount={() => void run(window.api.agentSignInAgy())}
            />
          </span>
        )}
      </div>

      {!view.hasKey ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-[15px]">還沒有 Google Gemini 的 API 金鑰</p>
          <p className="text-[13px] text-ink-soft">到設定貼上金鑰。</p>
          <Button variant="primary" onClick={onOpenSettings}>
            前往設定
          </Button>
          <Button
            onClick={() =>
              void run(window.api.updateAiSettings({ model: "antigravity" }))
            }
          >
            改用 Antigravity
          </Button>
        </div>
      ) : (
        <>
          {view.agyMissing ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-[15px]">這台電腦還沒安裝 Antigravity</p>
              <p className="text-[13px] text-ink-soft">
                會從 Google 官方下載安裝 Antigravity CLI。
              </p>
              <Button
                variant="primary"
                disabled={view.agyInstalling}
                onClick={() => void run(window.api.agentInstallAgy())}
              >
                {view.agyInstalling ? "安裝中…" : "安裝 Antigravity"}
              </Button>
            </div>
          ) : view.agySignedOut || view.agySignInUrl !== null ? (
            <AgySignIn
              url={view.agySignInUrl}
              switching={!view.agySignedOut}
              run={run}
            />
          ) : view.items.length === 0 && !live && !view.running ? (
            <p className="flex-1 px-4 py-8 text-center text-[13px] text-ink-soft">
              交給 AI 的事，例如：讀第1章教材整理重點
            </p>
          ) : (
            <Transcript
              key={view.conversationId}
              items={view.items}
              live={live}
              running={view.running}
              costUsd={view.costUsd}
              onEdit={(id, text) => run(window.api.agentEdit(id, text))}
              onRestoreFiles={async (id) => {
                const r = await window.api.agentRestoreFiles(id);
                setError(r.ok ? null : r.error);
                return r.ok ? r.value : null;
              }}
              onOpenAttachment={(id, path) =>
                void run(window.api.agentOpenAttachment(id, path))
              }
            />
          )}
          {view.submitRequest && (
            <SubmitCard
              key={view.submitRequest.id}
              request={view.submitRequest}
              onAnswer={(id, yes) => run(window.api.agentAnswerSubmit(id, yes))}
            />
          )}
          {view.agyPermission && (
            <AgyPermissionCard
              key={view.agyPermission.id}
              request={view.agyPermission}
              onAnswer={(id, optionId) =>
                run(window.api.agentAnswerAgy(id, optionId))
              }
            />
          )}
          {shownError && (
            <p role="alert" className="px-4 pb-2 text-[13px] text-danger">
              {shownError}
            </p>
          )}
          {assignment && (
            <div className="flex flex-wrap gap-1.5 px-3 pb-1">
              <Chip
                label={`作業：${assignment.title}`}
                removeLabel="移除作業"
                onRemove={onClearContext}
              />
            </div>
          )}
          {material && (
            <div className="flex flex-wrap gap-1.5 px-3 pb-1">
              <Chip
                label={`教材：${material.name}`}
                removeLabel="移除教材"
                onRemove={onClearContext}
              />
            </div>
          )}
          <ModelPicker
            settings={data.settings.ai}
            disabled={view.running}
            onChange={(patch) => void run(window.api.updateAiSettings(patch))}
            agyOptions={view.agyOptions}
          />
          {!view.agyMissing &&
            !view.agySignedOut &&
            view.agySignInUrl === null && (
              <Composer
                running={view.running}
                focusKey={focusKey}
                onSend={(text) => send(text, attachments.items)}
                attachments={attachments.items}
                onAttach={attachments.add}
                onRemoveAttachment={(id) => attachments.remove([id])}
                onStop={() => void run(window.api.agentStop())}
              />
            )}
        </>
      )}
      {toast && (
        <Toast key={toast.id} text={toast.text} onClose={() => show(null)} />
      )}
    </aside>
  );
}
