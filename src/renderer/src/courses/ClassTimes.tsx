import { useState } from "react";
import { dayOfWeek, weekDates, weekStart } from "../../../shared/calendar";
import type { Data } from "../../../shared/types";
import { Button } from "../ui/Button";
import { inputClass } from "../ui/Field";
import { localToday } from "../week/today";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

type Props = {
  data: Readonly<Data>;
  courseId: string;
  onMessage: (message: string) => void;
};

/** A course's weekly class 行程: listed, added by weekday and time, removed. */
export function ClassTimes({ data, courseId, onMessage }: Props) {
  const [weekday, setWeekday] = useState(1);
  const [start, setStart] = useState("10:10");
  const [end, setEnd] = useState("12:00");
  const classes = data.events
    .filter((e) => e.courseId === courseId && e.repeat && !e.stepId)
    .sort(
      (a, b) =>
        ((dayOfWeek(a.date) + 6) % 7) - ((dayOfWeek(b.date) + 6) % 7) ||
        a.start.localeCompare(b.start),
    );
  const order =
    data.settings.weekStartsOn === 1
      ? [1, 2, 3, 4, 5, 6, 0]
      : [0, 1, 2, 3, 4, 5, 6];

  async function add() {
    const dates = weekDates(
      weekStart(localToday(), data.settings.weekStartsOn),
    );
    const date = dates.find((d) => dayOfWeek(d) === weekday)!;
    const r = await window.api.addClassTime(courseId, { date, start, end });
    if (!r.ok) onMessage(r.error);
  }

  return (
    <section>
      <h2 className="mb-2 text-[15px] font-semibold">上課時間</h2>
      {classes.length > 0 && (
        <ul className="mb-2 flex flex-col gap-1">
          {classes.map((e) => (
            <li key={e.id} className="flex items-center gap-3 text-[14px]">
              <span className="w-10">週{WEEKDAYS[dayOfWeek(e.date)]}</span>
              <span className="font-num tabular-nums">
                {e.start}–{e.end}
              </span>
              <Button
                variant="danger"
                className="ml-auto"
                onClick={() =>
                  void window.api
                    .deleteEvent(e.id, { mode: "all" })
                    .then((r) => !r.ok && onMessage(r.error))
                }
              >
                刪除
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        aria-label="新增上課時間"
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <select
          aria-label="星期"
          className={`${inputClass} max-w-24`}
          value={weekday}
          onChange={(e) => setWeekday(Number(e.target.value))}
        >
          {order.map((d) => (
            <option key={d} value={d}>
              週{WEEKDAYS[d]}
            </option>
          ))}
        </select>
        <input
          aria-label="開始"
          type="time"
          className={`${inputClass} max-w-36 font-num`}
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
        <span className="text-ink-faint">–</span>
        <input
          aria-label="結束"
          type="time"
          className={`${inputClass} max-w-36 font-num`}
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
        <Button type="submit">新增</Button>
      </form>
    </section>
  );
}
