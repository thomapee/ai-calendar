import type { ReactNode } from "react";
import type { AppState } from "../../../shared/api";
import { Toast } from "../ui/Toast";
import { AssignmentDetail } from "./AssignmentDetail";
import { CourseDetail } from "./CourseDetail";
import { CourseList } from "./CourseList";

type Props = {
  state: AppState;
  header: (controls?: ReactNode) => ReactNode;
  message: string | null;
  onMessage: (message: string | null) => void;
  courseId: string | null;
  assignmentId: string | null;
  onSelect: (courseId: string | null, assignmentId?: string | null) => void;
};

/** The 課程 page: the course list, and the selected course or 作業. */
export function CoursesPage({
  state,
  header,
  message,
  onMessage,
  courseId,
  assignmentId,
  onSelect,
}: Props) {
  const { courses } = state.data;
  // A selection that no longer exists (deleted, or undone) falls back to the first course.
  const selected =
    courses.find((c) => c.id === courseId)?.id ?? courses[0]?.id ?? null;
  const assignment = state.data.assignments.find((a) => a.id === assignmentId);

  return (
    <div className="flex h-full flex-col">
      {header()}
      <div className="flex min-h-0 flex-1">
        <CourseList
          courses={courses}
          selectedId={selected}
          onSelect={(id) => onSelect(id, null)}
          onMessage={onMessage}
        />
        {assignment && selected === assignment.courseId ? (
          <AssignmentDetail
            // Re-keyed on the saved fields so undo resets what the form shows.
            key={`${assignment.id}-${assignment.title}-${assignment.due}-${assignment.description}`}
            data={state.data}
            assignmentId={assignment.id}
            onBack={() => onSelect(selected, null)}
            onMessage={onMessage}
          />
        ) : selected ? (
          <CourseDetail
            // Re-keyed on the name so an undone rename resets the name field.
            key={`${selected}-${courses.find((c) => c.id === selected)!.name}`}
            data={state.data}
            courseId={selected}
            onOpenAssignment={(id) => onSelect(selected, id)}
            onDeleted={() => onSelect(null, null)}
            onMessage={onMessage}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 text-ink-soft">
            <p className="text-[15px]">還沒有課程</p>
            <p className="text-[13px]">
              在左下角輸入課程名稱，按「新增課程」。
            </p>
          </div>
        )}
      </div>
      {message && <Toast message={message} onClose={() => onMessage(null)} />}
    </div>
  );
}
