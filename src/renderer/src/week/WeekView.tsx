import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  occurrencesInWeek,
  toMinutes,
  weekDates,
  type Occurrence,
} from "../../../shared/calendar";
import type { Data } from "../../../shared/types";
import { moveRange, rangeFromDrag, resizeEnd, type GridMetrics } from "./drag";
import { layoutDay, visibleHours } from "./layout";
import { localMinutes } from "./today";

export const PX_PER_MIN = 1.2;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const UNCATEGORIZED = "#8d999b";
const CLICK_PX = 4;

type Range = { start: string; end: string };

type Props = {
  data: Readonly<Data>;
  weekStart: string;
  today: string;
  onCreate: (date: string, range: Range) => void;
  onOpen: (occ: Occurrence) => void;
  onMove: (occ: Occurrence, date: string, range: Range) => void;
  onResize: (occ: Occurrence, end: string) => void;
  /** A change waiting for 只改這次 or 全部, shown dashed where it will land. */
  preview: { occ: Occurrence; date: string; range: Range } | null;
};

type Drag =
  | { kind: "create"; day: number; y0: number; y1: number }
  | {
      kind: "move";
      occ: Occurrence;
      day: number;
      x0: number;
      colWidth: number;
      y0: number;
      dx: number;
      dy: number;
    }
  | { kind: "resize"; occ: Occurrence; y0: number; dy: number };

const clampDay = (d: number) => Math.min(6, Math.max(0, d));

export function WeekView({
  data,
  weekStart,
  today,
  onCreate,
  onOpen,
  onMove,
  onResize,
  preview,
}: Props) {
  const { settings } = data;
  const dates = weekDates(weekStart);
  const occs = occurrencesInWeek(data.events, weekStart);
  const visible = visibleHours(settings.dayStart, settings.dayEnd, occs);
  const metrics: GridMetrics = {
    dayStart: visible.start,
    dayEnd: visible.end,
    pxPerMin: PX_PER_MIN,
    slotMinutes: settings.slotMinutes,
  };
  const dayStartMin = toMinutes(visible.start);
  const height = (toMinutes(visible.end) - dayStartMin) * PX_PER_MIN;
  const colorOf = (id: string | null) =>
    data.categories.find((c) => c.id === id)?.color ?? UNCATEGORIZED;

  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };

  const [now, setNow] = useState(() => localMinutes());
  useEffect(() => {
    const t = setInterval(() => setNow(localMinutes()), 60_000);
    return () => clearInterval(t);
  }, []);

  const geometry = () => {
    const rect = gridRef.current!.getBoundingClientRect();
    return { rect, colWidth: rect.width / 7 };
  };

  // The move target for a block being dragged.
  const moveTarget = (d: Extract<Drag, { kind: "move" }>) => {
    const day = clampDay(d.day + Math.round(d.dx / d.colWidth));
    return { day, range: moveRange(d.occ.start, d.occ.end, d.dy, metrics) };
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: globalThis.PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const { rect } = geometry();
      if (d.kind === "create") setDrag({ ...d, y1: e.clientY - rect.top });
      else if (d.kind === "move")
        setDrag({ ...d, dx: e.clientX - d.x0, dy: e.clientY - d.y0 });
      else setDrag({ ...d, dy: e.clientY - d.y0 });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.kind === "create") {
        onCreate(dates[d.day]!, rangeFromDrag(d.y0, d.y1, metrics));
      } else if (d.kind === "move") {
        if (Math.abs(d.dx) < CLICK_PX && Math.abs(d.dy) < CLICK_PX)
          return onOpen(d.occ);
        const { day, range } = moveTarget(d);
        const date = dates[day]!;
        if (date !== d.occ.occurrenceDate || range.start !== d.occ.start)
          onMove(d.occ, date, range);
      } else {
        const end = resizeEnd(d.occ.start, d.occ.end, d.dy, metrics);
        if (end !== d.occ.end) onResize(d.occ, end);
      }
    };
    const cancel = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
    };
    // Listeners are bound once per drag; they read the latest drag from dragRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null]);

  function startCreate(e: PointerEvent<HTMLDivElement>, day: number) {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const y = e.clientY - geometry().rect.top;
    setDrag({ kind: "create", day, y0: y, y1: y });
  }

  function startMove(e: PointerEvent, occ: Occurrence, day: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    setDrag({
      kind: "move",
      occ,
      day,
      x0: e.clientX,
      colWidth: geometry().colWidth,
      y0: e.clientY,
      dx: 0,
      dy: 0,
    });
  }

  function startResize(e: PointerEvent, occ: Occurrence) {
    if (e.button !== 0) return;
    e.stopPropagation();
    setDrag({ kind: "resize", occ, y0: e.clientY, dy: 0 });
  }

  const top = (time: string) => (toMinutes(time) - dayStartMin) * PX_PER_MIN;

  // The dashed preview of what the current drag will produce.
  let ghost: { day: number; range: Range; color: string } | null = null;
  if (drag?.kind === "create") {
    ghost = {
      day: drag.day,
      range: rangeFromDrag(drag.y0, drag.y1, metrics),
      color: "#1f2b2e",
    };
  } else if (
    drag?.kind === "move" &&
    (Math.abs(drag.dx) >= CLICK_PX || Math.abs(drag.dy) >= CLICK_PX)
  ) {
    ghost = { ...moveTarget(drag), color: colorOf(drag.occ.categoryId) };
  } else if (drag?.kind === "resize") {
    const day = dates.indexOf(drag.occ.occurrenceDate);
    ghost = {
      day,
      range: {
        start: drag.occ.start,
        end: resizeEnd(drag.occ.start, drag.occ.end, drag.dy, metrics),
      },
      color: colorOf(drag.occ.categoryId),
    };
  }
  if (!ghost && preview && dates.includes(preview.date)) {
    ghost = {
      day: dates.indexOf(preview.date),
      range: preview.range,
      color: colorOf(preview.occ.categoryId),
    };
  }
  const dragging =
    drag && drag.kind !== "create" ? drag.occ : (preview?.occ ?? null);

  const hours: number[] = [];
  for (
    let m = Math.ceil(dayStartMin / 60) * 60;
    m < toMinutes(visible.end);
    m += 60
  )
    hours.push(m);
  const hourPx = 60 * PX_PER_MIN;
  const slotPx = settings.slotMinutes * PX_PER_MIN;
  const offset = (Math.ceil(dayStartMin / 60) * 60 - dayStartMin) * PX_PER_MIN;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto select-none">
      <div className="sticky top-0 z-10 grid grid-cols-[56px_repeat(7,1fr)] border-b border-line bg-paper">
        <div />
        {dates.map((date) => {
          const isToday = date === today;
          const day = Number(date.slice(8));
          const wd = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
          return (
            <div
              key={date}
              className={`flex items-baseline gap-1.5 px-3 pt-2 pb-2.5 ${isToday ? "bg-today" : ""}`}
            >
              <span
                className={`text-[13px] ${isToday ? "text-ink" : "text-ink-soft"}`}
              >
                週{wd}
              </span>
              <span
                className={`font-num text-[28px] leading-none tabular-nums ${isToday ? "font-semibold text-ink" : "font-light text-ink-soft"}`}
              >
                {day}
              </span>
            </div>
          );
        })}
      </div>

      <div className="pt-3 pb-6">
        <div className="grid grid-cols-[56px_1fr]" style={{ height }}>
          <div className="relative">
            {hours.map((m) => (
              <span
                key={m}
                className="absolute right-2 -translate-y-1/2 font-num text-[11px] text-ink-faint tabular-nums"
                style={{ top: (m - dayStartMin) * PX_PER_MIN }}
              >
                {String(m / 60).padStart(2, "0")}:00
              </span>
            ))}
          </div>

          <div
            ref={gridRef}
            className="relative grid grid-cols-7"
            style={{ height }}
          >
            {dates.map((date, day) => {
              const isToday = date === today;
              const placed = layoutDay(
                occs.filter((o) => o.occurrenceDate === date),
                visible.start,
                visible.end,
                PX_PER_MIN,
              );
              return (
                <div
                  key={date}
                  data-testid={`day-${date}`}
                  className={`relative border-l border-line ${isToday ? "bg-today/60" : ""}`}
                  style={{
                    backgroundImage: `repeating-linear-gradient(to bottom, var(--color-line) 0 1px, transparent 1px ${hourPx}px), repeating-linear-gradient(to bottom, color-mix(in srgb, var(--color-line) 45%, transparent) 0 1px, transparent 1px ${slotPx}px)`,
                    backgroundPositionY: `${offset}px`,
                  }}
                  onPointerDown={(e) => startCreate(e, day)}
                >
                  {placed.map((p) => {
                    const color = colorOf(p.occ.categoryId);
                    const faded =
                      dragging?.id === p.occ.id &&
                      dragging.occurrenceDate === p.occ.occurrenceDate &&
                      ghost;
                    return (
                      <div
                        key={`${p.occ.id}-${p.occ.occurrenceDate}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${p.occ.title} ${p.occ.start}–${p.occ.end}`}
                        className={`absolute overflow-hidden rounded-[5px] border-l-[3px] px-1.5 py-1 text-left ${faded ? "opacity-30" : ""}`}
                        style={{
                          top: p.top + 1,
                          height: Math.max(p.height - 2, 14),
                          left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                          width: `calc(${100 / p.cols}% - 4px)`,
                          borderLeftColor: color,
                          background: `color-mix(in srgb, ${color} 15%, white)`,
                        }}
                        onPointerDown={(e) => startMove(e, p.occ, day)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") onOpen(p.occ);
                        }}
                      >
                        <div className="truncate text-[13px] leading-tight font-medium">
                          {p.occ.title}
                        </div>
                        {p.height >= 36 && (
                          <div className="truncate font-num text-[11px] text-ink-soft tabular-nums">
                            {p.occ.start}–{p.occ.end}
                          </div>
                        )}
                        <div
                          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                          onPointerDown={(e) => startResize(e, p.occ)}
                        />
                      </div>
                    );
                  })}

                  {ghost && ghost.day === day && (
                    <div
                      className="pointer-events-none absolute inset-x-0.5 rounded-[5px] border-[1.5px] border-dashed"
                      style={{
                        top: top(ghost.range.start),
                        height: top(ghost.range.end) - top(ghost.range.start),
                        borderColor: ghost.color,
                        background: `color-mix(in srgb, ${ghost.color} 8%, transparent)`,
                      }}
                    >
                      <span className="px-1.5 font-num text-[11px] text-ink tabular-nums">
                        {ghost.range.start}–{ghost.range.end}
                      </span>
                    </div>
                  )}

                  {isToday &&
                    now >= dayStartMin &&
                    now <= toMinutes(visible.end) && (
                      <div
                        className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-ink"
                        style={{ top: (now - dayStartMin) * PX_PER_MIN }}
                      >
                        <span className="absolute -top-[4px] -left-[4px] size-[7px] rounded-full bg-ink" />
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
