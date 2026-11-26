import { useState } from "react";
import { addDays } from "../../../shared/calendar";
import { Button, useDismiss } from "../ui";
import { MiniCalendar } from "./MiniCalendar";

type Props = {
  weekStart: string;
  today: string;
  weekStartsOn: 0 | 1;
  /** Shows the week holding this date. */
  onDate: (date: string) => void;
};

function rangeLabel(start: string): { main: string; year: string } {
  const end = addDays(start, 6);
  const [y1, m1, d1] = start.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = end.split("-").map(Number) as [number, number, number];
  const main =
    m1 === m2 ? `${m1}月${d1}日 – ${d2}日` : `${m1}月${d1}日 – ${m2}月${d2}日`;
  return { main, year: y1 === y2 ? `${y1}` : `${y1} – ${y2}` };
}

/**
 * The week's range and its navigation, shown inside the app header. The range has a fixed
 * width, so 上週 and 下週 stay put from week to week; a click on it opens a month to pick from.
 */
export function WeekHeader(p: Props) {
  const { main, year } = rangeLabel(p.weekStart);
  const [picking, setPicking] = useState(false);
  const ref = useDismiss<HTMLDivElement>(picking, () => setPicking(false));
  return (
    <>
      <Button onClick={() => p.onDate(addDays(p.weekStart, -7))}>‹ 上週</Button>
      <div ref={ref} className="relative">
        <button
          type="button"
          aria-expanded={picking}
          aria-label={`${year} ${main}，選擇日期`}
          onClick={() => setPicking((v) => !v)}
          className="flex h-9 w-60 items-baseline justify-center gap-2 rounded-md px-2 hover:bg-ink/6"
        >
          <span className="self-center text-[18px] font-semibold tracking-tight">
            {main}
          </span>
          <span className="font-num text-[13px] text-ink-faint tabular-nums">
            {year}
          </span>
        </button>
        {picking && (
          <div className="absolute top-full left-1/2 z-20 mt-1 -translate-x-1/2 rounded-lg border border-line bg-surface shadow-[0_4px_16px_rgb(31_43_46/0.16)]">
            <MiniCalendar
              selected={p.weekStart}
              today={p.today}
              weekStartsOn={p.weekStartsOn}
              onPick={(date) => {
                p.onDate(date);
                setPicking(false);
              }}
            />
          </div>
        )}
      </div>
      <Button onClick={() => p.onDate(addDays(p.weekStart, 7))}>下週 ›</Button>
      <Button onClick={() => p.onDate(p.today)}>今天</Button>
    </>
  );
}
