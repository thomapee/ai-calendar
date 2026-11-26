import type { ReactNode } from "react";
import type { AppState } from "../../../shared/api";
import { Toast, type ToastMessage } from "../ui";
import { AssignmentDetail } from "./AssignmentDetail";
import { CourseDetail } from "./CourseDetail";
import { CourseList } from "./CourseList";
import { DownloadButton } from "./download";
import { TronClassCheck } from "./TronClassCheck";

type Props = {
  state: AppState;
  header: (controls?: ReactNode) => ReactNode;
  /** A message to show; a new `id` shows it again with a fresh timer. */
  toast: ToastMessage | null;
  /** Tells two toasts with the same text apart. */
  onMessage: (message: string | null) => void;
  courseId: string | null;
  assignmentId: string | null;
  onSelect: (courseId: string | null, assignmentId?: string | null) => void;
  /** Opens the AI on a 作業 in a new conversation. */
  onAskAi: (assignmentId: string) => void;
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
  onAskAi,
}: Props) {
  const { courses } = state.data;
  // A selection that no longer exists (deleted, or undone) falls back to the first course.
  const selected =
    courses.find((c) => c.id === courseId)?.id ?? courses[0]?.id ?? null;
  const assignment = state.data.assignments.find((a) => a.id === assignmentId);

  return (
    <div className="flex h-full flex-col">
      {header(
        <>
          <TronClassCheck onMessage={onMessage} />
          <DownloadButton
            input="all"
            label="下載所有資料"
            onMessage={onMessage}
          />
        </>,
      )}
      <div className="flex min-h-0 flex-1">
        <CourseList
          courses={courses}
          selectedId={selected}
          onSelect={(id) => onSelect(id, null)}
        />
        {assignment && selected === assignment.courseId ? (
          <AssignmentDetail
            key={assignment.id}
            data={state.data}
            assignmentId={assignment.id}
            onBack={() => onSelect(selected, null)}
            onMessage={onMessage}
            onAskAi={onAskAi}
          />
        ) : selected ? (
          <CourseDetail
            key={selected}
            data={state.data}
            courseId={selected}
            onOpenAssignment={(id) => onSelect(selected, id)}
            onMessage={onMessage}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 text-ink-soft">
            <p className="text-[15px]">還沒有課程</p>
            <p className="text-[13px]">
              到設定連接 TronClass，課程和作業會自動抓進來。
            </p>
          </div>
        )}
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
