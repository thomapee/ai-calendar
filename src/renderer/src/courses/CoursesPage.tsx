import type { ReactNode } from "react";
import type { AppState } from "../../../shared/api";

type Props = {
  state: AppState;
  header: (controls?: ReactNode) => ReactNode;
  message: string | null;
  onMessage: (message: string | null) => void;
};

/** The 課程 page; filled in by the course list and detail. */
export function CoursesPage({ state, header }: Props) {
  return (
    <div className="flex h-full flex-col">
      {header()}
      {state.data.courses.length === 0 && (
        <div className="flex flex-1 items-center justify-center text-ink-soft">
          還沒有課程
        </div>
      )}
    </div>
  );
}
