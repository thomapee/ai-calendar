import { useState } from "react";
import type { UserView } from "../../../shared/agent";
import { Button } from "../ui/Button";
import { MessageText } from "./MessageText";

type Props = {
  message: UserView;
  /** 編輯 is hidden while the AI works. */
  running: boolean;
  onEdit: (entryId: string, text: string) => void;
  onShowBranch: (entryId: string) => void;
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

export function UserMessage({ message, running, onEdit, onShowBranch }: Props) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft !== null)
    return (
      <div className="my-3 flex flex-col gap-2">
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
            disabled={draft.trim() === ""}
            onClick={() => {
              onEdit(message.id, draft.trim());
              setDraft(null);
            }}
          >
            送出
          </Button>
        </div>
      </div>
    );

  return (
    <div className="my-3 flex flex-col items-end gap-1">
      <div className="max-w-[90%] rounded-lg bg-paper px-3 py-2 text-[14px]">
        <MessageText text={message.text} />
      </div>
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
    </div>
  );
}
