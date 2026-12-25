import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  dayOfWeek,
  fromMinutes,
  occurrencesInWeek,
  toMinutes,
  WEEKDAYS,
  weekDates,
  type Occurrence,
} from "../../../shared/calendar";
import type { Data } from "../../../shared/types";
import { moveRange, rangeFromDrag, resizeEnd, type GridMetrics } from "./drag";
import { DueBadge } from "./DueBadge";
import { dueMarkers } from "./due";
import { layoutDay, visibleHours } from "./layout";

const PX_PER_MIN = 1.2;
const CLICK_PX = 4;

type Range = { start: string; end: string };

type Props = {
  data: Readonly<Data>;
  weekStart: string;
  today: string;
  /** Minutes since midnight today, for the now-line; read with `today` from one clock. */
  now: number;
  onCreate: (date: string, range: Range) => void;
  onOpen: (occ: Occurrence) => void;
  onMove: (occ: Occurrence, date: string, range: Range) => void;
  onResize: (occ: Occurrence, end: string) => void;
  /** A change waiting for 只改這次 or 全部, shown dashed where it will land. */
  preview: { occ: Occurrence; date: string; range: Range } | null;
  onOpenAssignment?: (assignmentId: string) => void;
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
  now,
  onCreate,
  onOpen,
  onMove,
  onResize,
  preview,
  onOpenAssignment,
}: Props) {
  const { settings, events, assignments } = data;
  // Worked out again only when the data or the week changes, not on every pointer move.
  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const occs = useMemo(
    () => occurrencesInWeek(events, weekStart),
    [events, weekStart],
  );
  const markers = useMemo(
    () => dueMarkers({ assignments }, dates),
    [assignments, dates],
  );
  const visible = useMemo(
    () => visibleHours(settings.dayStart, settings.dayEnd, occs),
    [settings.dayStart, settings.dayEnd, occs],
  );
  const placedByDay = useMemo(
    () =>
      dates.map((date) =>
        layoutDay(
          occs.filter((o) => o.occurrenceDate === date),
          visible.start,
          visible.end,
          PX_PER_MIN,
        ),
      ),
    [dates, occs, visible],
  );
  const handedIn = useMemo(
    () =>
      new Set(
        assignments.filter((a) => a.status === "已繳交").map((a) => a.id),
      ),
    [assignments],
  );
  const metrics: GridMetrics = {
    dayStart: visible.start,
    dayEnd: visible.end,
    pxPerMin: PX_PER_MIN,
    slotMinutes: settings.slotMinutes,
  };
  const dayStartMin = toMinutes(visible.start);
  const height = (toMinutes(visible.end) - dayStartMin) * PX_PER_MIN;
  /** A 讀書時段 of a 作業 already handed in. */
  const studyDone = (occ: Occurrence) =>
    occ.assignmentId !== null && handedIn.has(occ.assignmentId);

  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };

  const geometry = () => {
    const rect = gridRef.current!.getBoundingClientRect();
    return { rect, colWidth: rect.width / 7 };
  };

  // The move target for a block being dragged.
  const moveTarget = (d: Extract<Drag, { kind: "move" }>) => {
    const day = clampDay(d.day + Math.round(d.dx / d.colWidth));
    return { day, range: moveRange(d.occ.start, d.occ.end, d.dy, metrics) };
  };

  // The window's pointer events during a drag. Events can come faster than renders, so the drag
  // itself is read from dragRef; the props are always the latest.
  const dragMove = useEffectEvent((e: globalThis.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const { rect } = geometry();
    if (d.kind === "create") setDrag({ ...d, y1: e.clientY - rect.top });
    else if (d.kind === "move")
      setDrag({ ...d, dx: e.clientX - d.x0, dy: e.clientY - rect.top - d.y0 });
    else setDrag({ ...d, dy: e.clientY - rect.top - d.y0 });
  });
  /** A pointerup finishes the drag; a pointercancel or a blur drops it. */
  const dragEnd = useEffectEvent((e: Event) => {
    const d = dragRef.current;
    setDrag(null);
    if (!d || e.type !== "pointerup") return;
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
      // A click on the bottom edge is a click: snapping would move an end that is off the grid.
      if (Math.abs(d.dy) < CLICK_PX) return onOpen(d.occ);
      const end = resizeEnd(d.occ.start, d.occ.end, d.dy, metrics);
      if (end !== d.occ.end) onResize(d.occ, end);
    }
  });
  const isDragging = drag !== null;
  useEffect(() => {
    if (!isDragging) return;
    const move = (e: globalThis.PointerEvent) => dragMove(e);
    const end = (e: Event) => dragEnd(e);
    const ends = ["pointerup", "pointercancel", "blur"] as const;
    window.addEventListener("pointermove", move);
    for (const type of ends) window.addEventListener(type, end);
    return () => {
      window.removeEventListener("pointermove", move);
      for (const type of ends) window.removeEventListener(type, end);
    };
  }, [isDragging]);

  function startCreate(e: PointerEvent<HTMLDivElement>, day: number) {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const y = e.clientY - geometry().rect.top;
    setDrag({ kind: "create", day, y0: y, y1: y });
  }

  function startMove(e: PointerEvent, occ: Occurrence, day: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { rect, colWidth } = geometry();
    setDrag({
      kind: "move",
      occ,
      day,
      x0: e.clientX,
      colWidth,
      // From the grid's top, as the week may be scrolled during the drag.
      y0: e.clientY - rect.top,
      dx: 0,
      dy: 0,
    });
  }

  function startResize(e: PointerEvent, occ: Occurrence) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const y0 = e.clientY - geometry().rect.top;
    setDrag({ kind: "resize", occ, y0, dy: 0 });
  }

  const top = (time: string) => (toMinutes(time) - dayStartMin) * PX_PER_MIN;

  // The dashed preview of what the current drag will produce.
  let ghost: { day: number; range: Range } | null = null;
  if (drag?.kind === "create") {
    ghost = {
      day: drag.day,
      range: rangeFromDrag(drag.y0, drag.y1, metrics),
    };
  } else if (
    drag?.kind === "move" &&
    (Math.abs(drag.dx) >= CLICK_PX || Math.abs(drag.dy) >= CLICK_PX)
  ) {
    ghost = moveTarget(drag);
  } else if (drag?.kind === "resize" && Math.abs(drag.dy) >= CLICK_PX) {
    const day = dates.indexOf(drag.occ.occurrenceDate);
    ghost = {
      day,
      range: {
        start: drag.occ.start,
        end: resizeEnd(drag.occ.start, drag.occ.end, drag.dy, metrics),
      },
    };
  }
  if (!ghost && preview && dates.includes(preview.date)) {
    ghost = {
      day: dates.indexOf(preview.date),
      range: preview.range,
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
        {dates.map((date, i) => {
          const isToday = date === today;
          const day = Number(date.slice(8));
          const wd = WEEKDAYS[dayOfWeek(date)];
          return (
            <div
              key={date}
              className={`flex flex-col gap-1 px-3 pt-2 pb-2 ${isToday ? "bg-today" : ""}`}
            >
              <div className="flex items-baseline gap-1.5">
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
              <DueBadge
                dues={markers.filter((m) => m.day === i)}
                courses={data.courses}
                onOpenAssignment={onOpenAssignment}
                leftward={i > 3}
              />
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
                {fromMinutes(m)}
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
              const placed = placedByDay[day]!;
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
                    const done = studyDone(p.occ);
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
                        className={`absolute overflow-hidden rounded-[5px] border-l-[3px] border-event bg-event-wash px-1.5 py-1 text-left ${faded ? "opacity-30" : done ? "opacity-55" : ""}`}
                        style={{
                          top: p.top + 1,
                          height: Math.max(p.height - 2, 14),
                          left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                          width: `calc(${100 / p.cols}% - 4px)`,
                        }}
                        onPointerDown={(e) => startMove(e, p.occ, day)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") onOpen(p.occ);
                        }}
                      >
                        <div
                          className={`truncate text-[13px] leading-tight font-medium ${done ? "line-through" : ""}`}
                        >
                          {done && "✓ "}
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
                      className="pointer-events-none absolute inset-x-0.5 rounded-[5px] border-[1.5px] border-dashed border-event bg-event-wash/50"
                      style={{
                        top: top(ghost.range.start),
                        height: top(ghost.range.end) - top(ghost.range.start),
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
