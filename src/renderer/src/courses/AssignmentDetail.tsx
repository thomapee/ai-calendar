import type { AssignmentPatch } from "../../../shared/api";
import type { Data } from "../../../shared/types";
import { dueLabel, fromMinutes } from "../../../shared/calendar";
import { Button, report } from "../ui";
import { useClock } from "../week";
import { FileList } from "./FileList";
import { canMakeUp } from "./groups";
import { SubmitToTronClass } from "./SubmitToTronClass";

type Props = {
  data: Readonly<Data>;
  assignmentId: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  /** Opens the AI on this 作業 in a new conversation. */
  onAskAi: (assignmentId: string) => void;
};

/** One 作業: 截止, 說明, 附件, 產出 and whether it is handed in. */
export function AssignmentDetail({
  data,
  assignmentId,
  onBack,
  onMessage,
  onAskAi,
}: Props) {
  const a = data.assignments.find((x) => x.id === assignmentId)!;
  const course = data.courses.find((c) => c.id === a.courseId)!;
  const { today, minutes } = useClock();
  const now = `${today}T${fromMinutes(minutes)}`;

  const update = (patch: AssignmentPatch) =>
    report(window.api.updateAssignment(assignmentId, patch), onMessage);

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
            <h1 className="min-w-0 flex-1 truncate text-[20px] font-semibold">
              {a.title}
            </h1>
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
          </div>
        </div>

        <p className="font-num text-[14px]">
          {a.due ? `截止 ${dueLabel(a.due)}` : "沒有截止"}
          {canMakeUp(a, now) && `，可補繳至 ${dueLabel(a.makeUpUntil!)}`}
        </p>

        {a.description && (
          <p className="text-[14px] leading-relaxed whitespace-pre-wrap">
            {a.description}
          </p>
        )}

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
