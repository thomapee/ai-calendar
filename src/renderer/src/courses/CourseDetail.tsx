import { dueLabel, fromMinutes } from "../../../shared/calendar";
import type { Assignment, Data } from "../../../shared/types";
import { Button, report } from "../ui";
import { useClock } from "../week";
import { DownloadButton } from "./download";
import { FileList } from "./FileList";
import { canMakeUp, groupAssignments } from "./groups";

type Props = {
  data: Readonly<Data>;
  courseId: string;
  onOpenAssignment: (assignmentId: string) => void;
  onMessage: (message: string) => void;
};

/** One course: its 教材 and its 作業, split by where they stand. */
export function CourseDetail({
  data,
  courseId,
  onOpenAssignment,
  onMessage,
}: Props) {
  const course = data.courses.find((c) => c.id === courseId)!;
  const { today, minutes } = useClock();
  const now = `${today}T${fromMinutes(minutes)}`;
  const groups = groupAssignments(
    data.assignments.filter((a) => a.courseId === courseId),
    now,
  );
  const none =
    groups.todo.length + groups.overdue.length + groups.done.length === 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[720px] flex-col gap-8 px-8 py-6">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 flex-1 truncate text-[20px] font-semibold">
              {course.name}
            </h1>
            <Button
              onClick={() =>
                void report(window.api.openFolder("課程", courseId), onMessage)
              }
            >
              開啟資料夾
            </Button>
          </div>
          {course.tronclassId !== undefined && (
            <div className="-ml-3 flex items-center gap-1">
              <DownloadButton
                input={{ courseId, kind: "教材" }}
                label="下載教材"
                onMessage={onMessage}
              />
              <DownloadButton
                input={{ courseId, kind: "作業" }}
                label="下載作業"
                onMessage={onMessage}
              />
            </div>
          )}
        </div>

        <FileList
          kind="教材"
          id={courseId}
          title="教材"
          hint="App 只保存教材，不會修改內容。"
          onMessage={onMessage}
        />

        <section className="flex flex-col gap-4">
          <h2 className="text-[15px] font-semibold">作業</h2>
          {none ? (
            <p className="text-[13px] text-ink-soft">沒有作業。</p>
          ) : (
            <>
              <AssignmentGroup
                title="未繳交"
                list={groups.todo}
                onOpen={onOpenAssignment}
              />
              <AssignmentGroup
                title="已過期"
                list={groups.overdue}
                tone="text-danger"
                now={now}
                onOpen={onOpenAssignment}
              />
              <AssignmentGroup
                title="已繳交"
                list={groups.done}
                tone="text-ink-faint"
                onOpen={onOpenAssignment}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** One group of 作業, each with its 截止; an empty group is left out. */
function AssignmentGroup({
  title,
  list,
  tone = "text-ink-soft",
  now,
  onOpen,
}: {
  title: string;
  list: Assignment[];
  /** The colour of each 截止. */
  tone?: string;
  /** Given for 已過期, so one still open for 補繳 says until when. */
  now?: string;
  onOpen: (assignmentId: string) => void;
}) {
  if (list.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-[13px] text-ink-soft">
        {title}（{list.length}）
      </h3>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {list.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onOpen(a.id)}
              className="flex w-full items-center gap-3 px-3 py-2 text-left text-[14px] hover:bg-ink/4"
            >
              <span className="min-w-0 flex-1 truncate">{a.title}</span>
              {now !== undefined && canMakeUp(a, now) ? (
                <span className="font-num text-[13px] text-ink tabular-nums">
                  可補繳至 {dueLabel(a.makeUpUntil!)}
                </span>
              ) : (
                <span className={`font-num text-[13px] tabular-nums ${tone}`}>
                  {dueLabel(a.due)}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
