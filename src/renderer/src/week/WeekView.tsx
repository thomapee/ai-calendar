import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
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
import { occurrenceColor } from "./colors";
import {
  moveRange,
  rangeFromDrag,
  resizeEnd,
  slotAt,
  type GridMetrics,
} from "./drag";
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
  /** Where a 讀書時段 dragged from the 作業 panel would land. */
  dropTarget?: { date: string; range: Range; color: string } | null;
  onOpenAssignment?: (assignmentId: string) => void;
  /** Lets the page map a pointer position to a slot on the grid. */
  handle?: Ref<GridHandle>;
};

export type GridHandle = {
  /** The day and snapped start time under a pointer, or null outside the grid. */
  slotAt: (
    clientX: number,
    clientY: number,
  ) => { date: string; start: string } | null;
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
  dropTarget = null,
  onOpenAssignment,
  handle,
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
    () =>
      visibleHours(
        settings.dayStart,
        settings.dayEnd,
        occs,
        markers.map((m) => m.time),
      ),
    [settings.dayStart, settings.dayEnd, occs, markers],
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
  const colorOf = (occ: Occurrence) => occurrenceColor(data, occ);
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

  useImperativeHandle(handle, () => ({
    slotAt: (x, y) => {
      if (!gridRef.current) return null;
      const rect = gridRef.current.getBoundingClientRect();
      if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom)
        return null;
      const day = clampDay(Math.floor((x - rect.left) / (rect.width / 7)));
      return { date: dates[day]!, start: slotAt(metrics, y - rect.top) };
    },
  }));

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
    ghost = { ...moveTarget(drag), color: colorOf(drag.occ) };
  } else if (drag?.kind === "resize") {
    const day = dates.indexOf(drag.occ.occurrenceDate);
    ghost = {
      day,
      range: {
        start: drag.occ.start,
        end: resizeEnd(drag.occ.start, drag.occ.end, drag.dy, metrics),
      },
      color: colorOf(drag.occ),
    };
  }
  if (!ghost && dropTarget && dates.includes(dropTarget.date)) {
    ghost = {
      day: dates.indexOf(dropTarget.date),
      range: dropTarget.range,
      color: dropTarget.color,
    };
  }
  if (!ghost && preview && dates.includes(preview.date)) {
    ghost = {
      day: dates.indexOf(preview.date),
      range: preview.range,
      color: colorOf(preview.occ),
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
          const wd = WEEKDAYS[dayOfWeek(date)];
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
                    const color = colorOf(p.occ);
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
                        className={`absolute overflow-hidden rounded-[5px] border-l-[3px] px-1.5 py-1 text-left ${faded ? "opacity-30" : done ? "opacity-55" : ""}`}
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

                  {markers
                    .filter((m) => m.day === day)
                    .map((m) => (
                      <button
                        key={m.assignment.id}
                        type="button"
                        aria-label={`截止：${m.assignment.title} ${m.time}`}
                        title={`截止 ${m.time}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => onOpenAssignment?.(m.assignment.id)}
                        // The line sits on the due time; the label rests on top of it, so
                        // a 23:59 截止 at the grid's bottom edge stays readable.
                        className="absolute inset-x-0 z-[1] flex -translate-y-full flex-col items-end"
                        style={{ top: top(m.time) + 1 }}
                      >
                        <span className="mr-1 max-w-[90%] truncate rounded-t bg-danger px-1.5 py-px text-[11px] leading-tight font-medium text-white">
                          截止 {m.assignment.title}
                        </span>
                        <span className="h-0 w-full border-t-2 border-danger" />
                      </button>
                    ))}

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
