import { dueLabel } from "../../../shared/calendar";
import type { Data } from "../../../shared/types";
import { Button, report } from "../ui";
import { byDue } from "../week";
import { FileList } from "./FileList";

type Props = {
  data: Readonly<Data>;
  courseId: string;
  onOpenAssignment: (assignmentId: string) => void;
  onMessage: (message: string) => void;
};

/** One course: its 教材 and its 作業. */
export function CourseDetail({
  data,
  courseId,
  onOpenAssignment,
  onMessage,
}: Props) {
  const course = data.courses.find((c) => c.id === courseId)!;
  const assignments = data.assignments
    .filter((a) => a.courseId === courseId)
    .sort(
      (a, b) =>
        Number(a.status === "已繳交") - Number(b.status === "已繳交") ||
        byDue(a, b),
    );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[720px] flex-col gap-8 px-8 py-6">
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

        <FileList
          kind="教材"
          id={courseId}
          title="教材"
          hint="App 只保存教材，不會修改內容。"
          onMessage={onMessage}
        />

        <section>
          <h2 className="mb-2 text-[15px] font-semibold">作業</h2>
          {assignments.length === 0 ? (
            <p className="text-[13px] text-ink-soft">沒有作業。</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {assignments.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => onOpenAssignment(a.id)}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left text-[14px] hover:bg-ink/4"
                  >
                    <span
                      className={
                        "min-w-0 flex-1 truncate " +
                        (a.status === "已繳交"
                          ? "text-ink-faint line-through"
                          : "")
                      }
                    >
                      {a.title}
                    </span>
                    <span className="font-num text-[13px] text-ink-soft tabular-nums">
                      {a.status === "已繳交" ? "已繳交" : dueLabel(a.due)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
