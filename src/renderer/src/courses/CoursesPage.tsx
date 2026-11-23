import type { ReactNode } from "react";
import type { AppState } from "../../../shared/api";
import { Toast } from "../ui/Toast";
import { AssignmentDetail } from "./AssignmentDetail";
import { CourseDetail } from "./CourseDetail";
import { CourseList } from "./CourseList";

type Props = {
  state: AppState;
  header: (controls?: ReactNode) => ReactNode;
  /** A message to show; a new `id` shows it again with a fresh timer. */
  toast: { text: string; id: number } | null;
  /** Tells two toasts with the same text apart. */
  onMessage: (message: string | null) => void;
  courseId: string | null;
  assignmentId: string | null;
  onSelect: (courseId: string | null, assignmentId?: string | null) => void;
  /** Counts 復原 and 重做; the forms start over from the data when it changes. */
  historyVersion: number;
  /** The AI panel, when open, at the right. */
  aiPanel?: ReactNode;
  /** Opens the AI on a 作業, sending the text at once when given. */
  onAskAi: (assignmentId: string, send?: string) => void;
};

/** The 課程 page: the course list, and the selected course or 作業. */
export function CoursesPage({
  state,
  header,
  toast,
  onMessage,
  courseId,
  assignmentId,
  onSelect,
  historyVersion,
  aiPanel,
  onAskAi,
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
            // Saving keeps the form (and focus); 復原 and 重做 start it over.
            key={`${assignment.id}-${historyVersion}`}
            data={state.data}
            assignmentId={assignment.id}
            historyVersion={historyVersion}
            onBack={() => onSelect(selected, null)}
            onMessage={onMessage}
            onAskAi={onAskAi}
          />
        ) : selected ? (
          <CourseDetail
            key={`${selected}-${historyVersion}`}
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
        {aiPanel}
      </div>
      {toast && (
        <Toast
          key={toast.id}
          text={toast.text}
          onClose={() => onMessage(null)}
        />
      )}
    </div>
  );
}
