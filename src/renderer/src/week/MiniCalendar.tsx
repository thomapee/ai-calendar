import { useState } from "react";
import {
  addDays,
  WEEKDAYS,
  weekStart as startOfWeek,
} from "../../../shared/calendar";
import { Button } from "../ui";

type Props = {
  /** A date in the week on screen; its month shows first and its week is marked. */
  selected: string;
  today: string;
  weekStartsOn: 0 | 1;
  onPick: (date: string) => void;
};

const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

function shiftMonth(first: string, n: number): string {
  const [y, m] = first.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

/** A month to pick a date from; the week on screen is shaded. */
export function MiniCalendar({ selected, today, weekStartsOn, onPick }: Props) {
  const [month, setMonth] = useState(() => monthOf(selected));
  const gridStart = startOfWeek(month, weekStartsOn);
  // Six rows always fit a month and keep the popup from changing height.
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const shownWeek = startOfWeek(selected, weekStartsOn);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const heads = Array.from(
    { length: 7 },
    (_, i) => WEEKDAYS[(weekStartsOn + i) % 7],
  );

  return (
    <div className="w-64 p-3">
      <div className="mb-2 flex items-center">
        <Button
          icon
          aria-label="上個月"
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          ‹
        </Button>
        <span className="flex-1 text-center text-[14px] font-semibold">
          {y}年{m}月
        </span>
        <Button
          icon
          aria-label="下個月"
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          ›
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center text-[12px] text-ink-faint">
        {heads.map((h) => (
          <span key={h} className="py-1">
            {h}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 text-center">
        {days.map((date) => {
          const inMonth = date.startsWith(month.slice(0, 7));
          const inWeek = startOfWeek(date, weekStartsOn) === shownWeek;
          const isToday = date === today;
          return (
            <button
              key={date}
              type="button"
              aria-label={date}
              aria-current={isToday ? "date" : undefined}
              onClick={() => onPick(date)}
              className={
                "h-8 font-num text-[13px] tabular-nums hover:bg-ink/6 " +
                (inWeek ? "bg-today " : "") +
                (isToday
                  ? "font-semibold text-danger"
                  : inMonth
                    ? "text-ink"
                    : "text-ink-faint")
              }
            >
              {Number(date.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
