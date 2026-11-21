import { useState } from "react";
import type { Course } from "../../../shared/types";
import { Button } from "../ui/Button";
import { inputClass } from "../ui/Field";

type Props = {
  courses: Course[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMessage: (message: string) => void;
};

/** The course list on the left of the 課程 page, with the form for a new course. */
export function CourseList({
  courses,
  selectedId,
  onSelect,
  onMessage,
}: Props) {
  const [name, setName] = useState("");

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
      <form
        className="flex flex-col gap-1.5 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void window.api.addCourse({ name }).then((r) => {
            if (!r.ok) return onMessage(r.error);
            setName("");
            onSelect(r.value);
          });
        }}
      >
        <input
          aria-label="新課程名稱"
          placeholder="例如：微積分"
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" variant="primary">
          新增課程
        </Button>
      </form>
    </aside>
  );
}
