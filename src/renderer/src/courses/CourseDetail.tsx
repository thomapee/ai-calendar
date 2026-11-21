import { useState } from "react";
import type { Data } from "../../../shared/types";
import { Button } from "../ui/Button";
import { inputClass } from "../ui/Field";
import { ClassTimes } from "./ClassTimes";
import { FileList } from "./FileList";
import { displayCourseFolder } from "./folders";

type Props = {
  data: Readonly<Data>;
  courseId: string;
  onOpenAssignment: (assignmentId: string) => void;
  onDeleted: () => void;
  onMessage: (message: string) => void;
};

function dueLabel(due: string | null): string {
  if (!due) return "沒有截止";
  const [date, time] = due.split("T") as [string, string];
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d} ${time}`;
}

/** One course: name and color, class times, 教材 and its 作業. */
export function CourseDetail({
  data,
  courseId,
  onOpenAssignment,
  onDeleted,
  onMessage,
}: Props) {
  const course = data.courses.find((c) => c.id === courseId)!;
  const [name, setName] = useState(course.name);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useState("");
  const assignments = data.assignments
    .filter((a) => a.courseId === courseId)
    .sort(
      (a, b) =>
        Number(a.status === "已繳交") - Number(b.status === "已繳交") ||
        (a.due ?? "9999").localeCompare(b.due ?? "9999"),
    );

  async function remove() {
    const folder = displayCourseFolder(data, course.folder);
    const r = await window.api.deleteCourse(courseId);
    if (!r.ok) return onMessage(r.error);
    onMessage(`已刪除，資料夾仍在 ${folder}`);
    onDeleted();
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[720px] flex-col gap-8 px-8 py-6">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="課程顏色"
            className="size-9 shrink-0 cursor-pointer rounded-md border border-line-strong bg-surface p-1"
            value={course.color}
            onChange={(e) =>
              void window.api
                .updateCourse(courseId, { color: e.target.value })
                .then((r) => !r.ok && onMessage(r.error))
            }
          />
          <input
            aria-label="課程名稱"
            className={`${inputClass} h-10 border-transparent text-[20px] font-semibold hover:border-line-strong`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (name === course.name) return;
              void window.api.updateCourse(courseId, { name }).then((r) => {
                if (r.ok) return;
                setName(course.name);
                onMessage(r.error);
              });
            }}
          />
          <Button
            onClick={() =>
              void window.api
                .openFolder("課程", courseId)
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
              刪除課程
            </Button>
          )}
        </div>

        <ClassTimes data={data} courseId={courseId} onMessage={onMessage} />

        <FileList
          kind="教材"
          id={courseId}
          title="教材"
          hint="App 只保存教材，不會修改內容。"
          onMessage={onMessage}
        />

        <section>
          <h2 className="mb-2 text-[15px] font-semibold">作業</h2>
          {assignments.length > 0 && (
            <ul className="mb-2 divide-y divide-line rounded-lg border border-line">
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
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void window.api.addAssignment(courseId, { title }).then((r) => {
                if (!r.ok) return onMessage(r.error);
                setTitle("");
                onOpenAssignment(r.value);
              });
            }}
          >
            <input
              aria-label="新作業標題"
              placeholder="例如：期中報告"
              className={inputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button type="submit">新增作業</Button>
          </form>
        </section>
      </div>
    </div>
  );
}
