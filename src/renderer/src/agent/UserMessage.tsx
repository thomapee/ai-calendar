import { useRef, useState } from "react";
import type { FileRestoreSummary, UserView } from "../../../shared/agent";
import { Button } from "../ui";
import { SentChip } from "./AttachmentChip";
import { FileRestore } from "./FileRestore";
import { MessageText } from "./MessageText";

type Props = {
  message: UserView;
  /** 編輯 is hidden while the AI works. */
  running: boolean;
  /** Resolves true when the edit was accepted; until then the draft stays. */
  onEdit: (entryId: string, text: string) => Promise<boolean>;
  onShowBranch: (entryId: string) => void;
  /** Opens one of the message's files in its default app. */
  onOpenAttachment: (entryId: string, path: string) => void;
  /** 還原檔案 from this message's turn on; null when it failed. */
  onRestoreFiles: (entryId: string) => Promise<FileRestoreSummary | null>;
};

/** `‹ 2/3 ›`: flips between the versions of an edited message. */
function BranchSwitch({
  branch,
  onShow,
}: {
  branch: NonNullable<UserView["branch"]>;
  onShow: (entryId: string) => void;
}) {
  const previous = branch.ids[branch.index - 1];
  const next = branch.ids[branch.index + 1];
  return (
    <span className="flex items-center text-[12px] text-ink-soft">
      <button
        type="button"
        aria-label="上一個版本"
        disabled={previous === undefined}
        onClick={() => previous !== undefined && onShow(previous)}
        className="rounded px-1.5 hover:bg-ink/6 disabled:opacity-35 disabled:hover:bg-transparent"
      >
        ‹
      </button>
      <span className="font-num tabular-nums">
        {branch.index + 1}/{branch.count}
      </span>
      <button
        type="button"
        aria-label="下一個版本"
        disabled={next === undefined}
        onClick={() => next !== undefined && onShow(next)}
        className="rounded px-1.5 hover:bg-ink/6 disabled:opacity-35 disabled:hover:bg-transparent"
      >
        ›
      </button>
    </span>
  );
}

/** The files of a message; clicking one opens it. */
function Attachments({
  message,
  onOpen,
}: {
  message: UserView;
  onOpen: (entryId: string, path: string) => void;
}) {
  if (message.attachments.length === 0) return null;
  return (
    <div className="flex max-w-[90%] flex-wrap justify-end gap-1.5">
      {message.attachments.map((a) => (
        <SentChip
          key={a.path}
          name={a.name}
          isImage={a.isImage}
          thumbnail={a.thumbnail}
          missing={a.missing}
          onOpen={() => onOpen(message.id, a.path)}
        />
      ))}
    </div>
  );
}

export function UserMessage({
  message,
  running,
  onEdit,
  onShowBranch,
  onOpenAttachment,
  onRestoreFiles,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  // An edit in flight: a second click must not send it again.
  const sending = useRef(false);

  async function send(text: string) {
    if (sending.current) return;
    sending.current = true;
    try {
      // A failed edit keeps the text, as the message box does.
      if (await onEdit(message.id, text)) setDraft(null);
    } finally {
      sending.current = false;
    }
  }

  if (draft !== null)
    return (
      <div className="my-3 flex flex-col gap-2">
        <Attachments message={message} onOpen={onOpenAttachment} />
        <textarea
          aria-label="編輯訊息"
          autoFocus
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-full resize-y rounded-md border border-line-strong bg-surface px-2.5 py-2 text-[14px] outline-none focus:border-ink"
        />
        <div className="flex justify-end gap-1">
          <Button onClick={() => setDraft(null)}>取消</Button>
          <Button
            variant="primary"
            disabled={draft.trim() === "" && message.attachments.length === 0}
            onClick={() => void send(draft.trim())}
          >
            送出
          </Button>
        </div>
      </div>
    );

  return (
    <div className="my-3 flex flex-col items-end gap-1">
      <Attachments message={message} onOpen={onOpenAttachment} />
      {message.text !== "" && (
        <div className="max-w-[90%] rounded-lg bg-paper px-3 py-2 text-[14px]">
          <MessageText text={message.text} />
        </div>
      )}
      <div className="flex items-center gap-2">
        {message.branch && (
          <BranchSwitch branch={message.branch} onShow={onShowBranch} />
        )}
        {!running && (
          <button
            type="button"
            onClick={() => setDraft(message.text)}
            className="rounded px-1.5 text-[12px] text-ink-soft hover:bg-ink/6 hover:text-ink"
          >
            編輯
          </button>
        )}
      </div>
      <FileRestore
        available={message.canRestoreFiles === true && !running}
        onRestore={() => onRestoreFiles(message.id)}
      />
    </div>
  );
}
