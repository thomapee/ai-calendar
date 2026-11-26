import type { Course } from "../../../shared/types";

type Props = {
  courses: Course[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** The course list on the left of the 課程 page. */
export function CourseList({ courses, selectedId, onSelect }: Props) {
  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line">
      <ul className="flex-1 overflow-y-auto p-2">
        {courses.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              aria-current={c.id === selectedId}
              onClick={() => onSelect(c.id)}
              className={
                "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[14px] " +
                (c.id === selectedId
                  ? "bg-today font-semibold"
                  : "hover:bg-ink/4")
              }
            >
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: c.color }}
              />
              <span className="truncate">{c.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
