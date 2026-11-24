import { useState } from "react";
import type { AssignmentPatch } from "../../../shared/api";
import type { Data } from "../../../shared/types";
import { Button, Field, inputClass, report, useDraft } from "../ui";
import { FileList } from "./FileList";
import { displayAssignmentFolder } from "./folders";
import { StepList } from "./StepList";
import { SubmitToTronClass } from "./SubmitToTronClass";

type Props = {
  data: Readonly<Data>;
  assignmentId: string;
  onBack: () => void;
  onMessage: (message: string) => void;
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
  onAskAi,
}: Props) {
  const a = data.assignments.find((x) => x.id === assignmentId)!;
  const course = data.courses.find((c) => c.id === a.courseId)!;
  const title = useDraft(a.title);
  const date = useDraft(a.due?.slice(0, 10) ?? "");
  const time = useDraft(a.due?.slice(11) ?? "");
  const description = useDraft(a.description);
  const [confirming, setConfirming] = useState(false);

  const update = (patch: AssignmentPatch) =>
    report(window.api.updateAssignment(assignmentId, patch), onMessage);

  /** Saves the 截止 from the date and time as they now read. */
  const saveDue = (day: string, at: string) => {
    const due = day ? `${day}T${at || END_OF_DAY}` : null;
    return due === a.due ? Promise.resolve(true) : update({ due });
  };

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
              value={title.value}
              onChange={(e) => title.set(e.target.value)}
              onBlur={() =>
                void title.commit((next) => update({ title: next }))
              }
            />
            <label className="flex shrink-0 items-center gap-1.5 px-2 text-[13px]">
              <input
                type="checkbox"
                className="size-4 accent-ink"
                checked={a.status === "已繳交"}
                onChange={(e) =>
                  void update({
                    status: e.target.checked ? "已繳交" : "未完成",
                  })
                }
              />
              已繳交
            </label>
            <Button onClick={() => onAskAi(assignmentId)}>問 AI</Button>
            <Button
              onClick={() =>
                void report(
                  window.api.openFolder("作業", assignmentId),
                  onMessage,
                )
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
              value={date.value}
              onChange={(e) => date.set(e.target.value)}
              onBlur={() =>
                void date.commit((next) => saveDue(next, time.value))
              }
            />
          </Field>
          <Field label="截止時間" className="w-32">
            <input
              type="time"
              className={`${inputClass} font-num`}
              value={time.value}
              placeholder={END_OF_DAY}
              onChange={(e) => time.set(e.target.value)}
              onBlur={() =>
                void time.commit((next) => saveDue(date.value, next))
              }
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
            value={description.value}
            onChange={(e) => description.set(e.target.value)}
            onBlur={() =>
              void description.commit((next) => update({ description: next }))
            }
          />
        </Field>

        <StepList
          assignmentId={assignmentId}
          steps={a.steps}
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

        {a.tronclassId !== undefined && (
          <SubmitToTronClass assignmentId={assignmentId} />
        )}
      </div>
    </div>
  );
}
