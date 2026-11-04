import Link from "next/link";
import { utcMsToLocal } from "@/lib/time";
import type { WeekData, WeekEvent } from "@/lib/week-types";
import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  PX_PER_HOUR,
  localMinutesToY,
} from "./grid-geometry";

const WEEKDAY_CHARS = ["一", "二", "三", "四", "五", "六", "日"];
const HOURS = Array.from(
  { length: GRID_END_HOUR - GRID_START_HOUR },
  (_, i) => GRID_START_HOUR + i,
);
const GRID_HEIGHT = (GRID_END_HOUR - GRID_START_HOUR) * PX_PER_HOUR;

function minutesOfDay(ms: number, tz: string): number {
  const [h = 0, m = 0] = utcMsToLocal(ms, tz).time.split(":").map(Number);
  return h * 60 + m;
}

function eventStyle(event: WeekEvent, tz: string): React.CSSProperties {
  const startMin = minutesOfDay(event.start, tz);
  const endMin = startMin + (event.end - event.start) / 60_000;
  const top = Math.max(0, localMinutesToY(startMin));
  const bottom = Math.min(GRID_HEIGHT, localMinutesToY(endMin));
  const style: React.CSSProperties = {
    top: `${top}px`,
    height: `${Math.max(bottom - top, 12)}px`,
  };
  if (event.kind === "class" && event.color) {
    style.backgroundColor = `color-mix(in srgb, ${event.color} 25%, transparent)`;
    style.borderColor = event.color;
  }
  return style;
}

const KIND_CLASS: Record<WeekEvent["kind"], string> = {
  class: "border-l-4 border-zinc-400",
  commitment: "bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100",
  block: "border-2 border-dashed border-sky-500 bg-background",
};

export function WeekGrid({ week, tz }: { week: WeekData; tz: string }) {
  return (
    <div className="flex flex-col gap-3">
      {!week.semesterSet && (
        <p className="rounded border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <Link href="/settings" className="underline">
            先到設定填寫學期開始與結束日期，課表才會顯示。
          </Link>
        </p>
      )}
      <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] text-xs">
        <div />
        {week.days.map((date, i) => (
          <div
            key={date}
            className="border-b border-zinc-300 py-1 text-center font-medium dark:border-zinc-700"
          >
            {`${WEEKDAY_CHARS[i]} ${Number(date.slice(8))}`}
          </div>
        ))}
        <div className="relative" style={{ height: GRID_HEIGHT }}>
          {HOURS.map((h) => (
            <span
              key={h}
              className="absolute right-1 -translate-y-1/2 text-zinc-500"
              style={{ top: localMinutesToY(h * 60) }}
            >
              {String(h).padStart(2, "0")}
            </span>
          ))}
        </div>
        {week.days.map((date) => (
          <div
            key={date}
            data-testid="day-column"
            className="relative border-l border-zinc-200 dark:border-zinc-800"
            style={{ height: GRID_HEIGHT }}
          >
            {HOURS.map((h) => (
              <div
                key={h}
                className="absolute inset-x-0 border-t border-zinc-100 dark:border-zinc-900"
                style={{ top: localMinutesToY(h * 60) }}
              />
            ))}
            {week.events
              .filter((e) => utcMsToLocal(e.start, tz).date === date)
              .map((e) => (
                <div
                  key={e.id}
                  className={`absolute inset-x-0.5 overflow-hidden rounded px-1 py-0.5 leading-tight ${KIND_CLASS[e.kind]}`}
                  style={eventStyle(e, tz)}
                >
                  <span className="block font-medium">
                    {e.kind === "block" && e.blockStatus === "done"
                      ? `✓ ${e.title}`
                      : e.title}
                  </span>
                  {e.location && (
                    <span className="block text-zinc-600 dark:text-zinc-400">
                      {e.location}
                    </span>
                  )}
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
