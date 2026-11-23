import { useState } from "react";
import type { AssignmentPatch } from "../../../shared/api";
import type { Data } from "../../../shared/types";
import { Button, Field, inputClass } from "../ui";
import { FileList } from "./FileList";
import { displayAssignmentFolder } from "./folders";
import { StepList } from "./StepList";

type Props = {
  data: Readonly<Data>;
  assignmentId: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  historyVersion: number;
  /** Opens the AI on this 作業, sending the text at once when given. */
  onAskAi: (assignmentId: string, send?: string) => void;
};

const END_OF_DAY = "23:59";
const SPLIT_STEPS = "把這份作業拆成步驟，每步估計需要的時間";

/** One 作業: 截止, 說明, 步驟, 附件, 產出 and whether it is handed in. */
export function AssignmentDetail({
  data,
  assignmentId,
  onBack,
  onMessage,
  historyVersion,
  onAskAi,
}: Props) {
  const a = data.assignments.find((x) => x.id === assignmentId)!;
  const course = data.courses.find((c) => c.id === a.courseId)!;
  const [title, setTitle] = useState(a.title);
  const [date, setDate] = useState(a.due?.slice(0, 10) ?? "");
  const [time, setTime] = useState(a.due?.slice(11) ?? "");
  const [description, setDescription] = useState(a.description);
  const [confirming, setConfirming] = useState(false);

  /** Saves a change; when it fails, the fields it carried go back to what is saved. */
  const update = (patch: AssignmentPatch) =>
    void window.api.updateAssignment(assignmentId, patch).then((r) => {
      if (r.ok) return;
      if (patch.title !== undefined) setTitle(a.title);
      if (patch.due !== undefined) {
        setDate(a.due?.slice(0, 10) ?? "");
        setTime(a.due?.slice(11) ?? "");
      }
      if (patch.description !== undefined) setDescription(a.description);
      onMessage(r.error);
    });

  function saveDue() {
    const due = date ? `${date}T${time || END_OF_DAY}` : null;
    if (due !== a.due) update({ due });
  }

  async function remove() {
    const r = await window.api.deleteAssignment(assignmentId);
    if (!r.ok) return onMessage(r.error);
    onMessage(
      `已刪除，資料夾仍在 ${displayAssignmentFolder(data, course.folder, a.folder)}`,
    );
    onBack();
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[720px] flex-col gap-8 px-8 py-6">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 self-start text-[13px] text-ink-soft hover:text-ink"
          >
            <span
              className="size-2 rounded-full"
              style={{ background: course.color }}
            />
            ← {course.name}
          </button>
          <div className="flex items-center gap-2">
            <input
              aria-label="作業標題"
              className={`${inputClass} h-10 border-transparent text-[20px] font-semibold hover:border-line-strong`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                if (title !== a.title) update({ title });
              }}
            />
            <label className="flex shrink-0 items-center gap-1.5 px-2 text-[13px]">
              <input
                type="checkbox"
                className="size-4 accent-ink"
                checked={a.status === "已繳交"}
                onChange={(e) =>
                  update({ status: e.target.checked ? "已繳交" : "未完成" })
                }
              />
              已繳交
            </label>
            <Button onClick={() => onAskAi(assignmentId)}>問 AI</Button>
            <Button
              onClick={() =>
                void window.api
                  .openFolder("作業", assignmentId)
                  .then((r) => !r.ok && onMessage(r.error))
              }
            >
              開啟資料夾
            </Button>
            {confirming ? (
              <>
                <Button onClick={() => setConfirming(false)}>取消</Button>
                <Button variant="danger" onClick={() => void remove()}>
                  確定刪除
                </Button>
              </>
            ) : (
              <Button variant="danger" onClick={() => setConfirming(true)}>
                刪除作業
              </Button>
            )}
          </div>
        </div>

        <div className="flex items-end gap-2">
          <Field label="截止日期" className="w-44">
            <input
              type="date"
              className={`${inputClass} font-num`}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              onBlur={saveDue}
            />
          </Field>
          <Field label="截止時間" className="w-32">
            <input
              type="time"
              className={`${inputClass} font-num`}
              value={time}
              placeholder={END_OF_DAY}
              onChange={(e) => setTime(e.target.value)}
              onBlur={saveDue}
            />
          </Field>
          <span className="pb-2 text-[12px] text-ink-soft">
            沒填時間就是當天 23:59
          </span>
        </div>

        <Field label="說明">
          <textarea
            className={`${inputClass} h-28 resize-y py-2 leading-relaxed`}
            placeholder="作業要求、老師的提醒…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => {
              if (description !== a.description) update({ description });
            }}
          />
        </Field>

        <StepList
          assignmentId={assignmentId}
          steps={a.steps}
          historyVersion={historyVersion}
          onMessage={onMessage}
          onAskAi={() => onAskAi(assignmentId, SPLIT_STEPS)}
        />

        <FileList
          kind="附件"
          id={assignmentId}
          title="附件"
          hint="作業題目、截圖等參考檔案。"
          onMessage={onMessage}
        />

        <FileList
          kind="產出"
          id={assignmentId}
          title="產出"
          hint="做好、要繳交的檔案。"
          onMessage={onMessage}
        />
      </div>
    </div>
  );
}
