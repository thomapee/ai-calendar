"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDays,
  formatTimeRange,
  localToUtcMs,
  utcMsToLocal,
  WEEKDAY_CHARS,
} from "@/lib/time";
import type { WeekData, WeekEvent } from "@/lib/week-types";
import { describeCheck, type CheckStatus } from "@/lib/slots";
import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  PX_PER_HOUR,
  SNAP_MINUTES,
  layoutDay,
  localMinutesToY,
  resizeMinutes,
  yToLocalMinutes,
} from "./grid-geometry";
import { EventMenu, type MenuItem } from "./event-menu";
import type { DragPayload } from "./inbox";
import type { PreviewGhost } from "./preview-ghosts";
import { checkAt, shadeDay } from "./drag-shading";

/** What is being dragged; `blockId` is set when an existing block is moved. */
export type DragState = { payload: DragPayload; blockId?: string };

export type BlockMenuAction = "done" | "delete";

const HOURS = Array.from(
  { length: GRID_END_HOUR - GRID_START_HOUR },
  (_, i) => GRID_START_HOUR + i,
);
const GRID_HEIGHT = (GRID_END_HOUR - GRID_START_HOUR) * PX_PER_HOUR;

function isPlannedBlock(e: WeekEvent): boolean {
  return (
    e.kind === "block" && e.blockStatus === "planned" && e.itemId !== undefined
  );
}

function minutesOfDay(ms: number, tz: string): number {
  const [h = 0, m = 0] = utcMsToLocal(ms, tz).time.split(":").map(Number);
  return h * 60 + m;
}

/** Local dates an all-day event covers (its end is exclusive). */
function coversDate(event: WeekEvent, date: string, tz: string): boolean {
  const first = utcMsToLocal(event.start, tz).date;
  const last =
    event.end > event.start ? utcMsToLocal(event.end - 1, tz).date : first;
  return first <= date && date <= last;
}

/** Timed events touching `date`, each clipped to that local day. */
function clipToDay(events: WeekEvent[], date: string, tz: string): WeekEvent[] {
  const dayStart = localToUtcMs(date, "00:00", tz);
  const dayEnd = localToUtcMs(addDays(date, 1), "00:00", tz);
  return events
    .filter((e) =>
      e.end > e.start
        ? e.start < dayEnd && e.end > dayStart
        : e.start >= dayStart && e.start < dayEnd,
    )
    .map((e) => ({
      ...e,
      start: Math.max(e.start, dayStart),
      end: Math.min(e.end, dayEnd),
    }));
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
  if (event.kind === "imported") style.backgroundImage = HATCH;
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
  imported: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
};

const SHADE_CLASS: Record<CheckStatus, string> = {
  ok: "bg-emerald-400/25",
  clash: "bg-amber-400/45",
  after_deadline: "",
  outside_window: "",
  crosses_midnight: "",
};
const GHOST_CLASS =
  "pointer-events-none absolute inset-x-0.5 z-10 overflow-hidden rounded border-2 px-1 text-xs leading-tight";
const GHOST_OK = "border-sky-500 bg-sky-200/60 dark:bg-sky-900/60";
const GHOST_CONFLICT = "border-red-500 bg-red-200/60 dark:bg-red-900/60";
/** A block the preview moves away: dimmed, dotted violet (red when it has a problem). */
const ORIGIN_MOVE =
  "border-2 border-dotted border-violet-500 bg-violet-100/60 opacity-60 dark:bg-violet-950/60";
/** A block the preview deletes (or a move origin with a problem): red, never the block's own dashed sky. */
const ORIGIN_RED = {
  remove:
    "border-2 border-solid border-red-500 bg-red-100/70 opacity-70 dark:bg-red-950/60",
  move: "border-2 border-dotted border-red-500 bg-red-100/60 opacity-60 dark:bg-red-950/60",
} as const;
function touchClass(g: PreviewGhost): string {
  if (g.op === "remove") return ORIGIN_RED.remove;
  return g.reasons.length > 0 ? ORIGIN_RED.move : ORIGIN_MOVE;
}
const HATCH =
  "repeating-linear-gradient(45deg, rgb(113 113 122 / 0.45) 0 3px, transparent 3px 6px)";
const SLOT_PX = (SNAP_MINUTES / 60) * PX_PER_HOUR;
const LAST_START = GRID_END_HOUR * 60 - SNAP_MINUTES;

type Hover = { date: string; startMin: number };
/** A bottom-handle resize in progress: `minutes` is the length it would take. */
type Resize = {
  id: string;
  startY: number;
  baseMin: number;
  minutes: number;
};

const MS_PER_MINUTE = 60_000;

export function WeekGrid({
  week,
  tz,
  drag = null,
  onBlockDragStart,
  onDropAt,
  onBlockAction,
  onResize,
  onSkipClass,
  ghosts = [],
}: {
  week: WeekData;
  tz: string;
  drag?: DragState | null;
  onBlockDragStart?: (event: WeekEvent) => void;
  onDropAt?: (date: string, startMin: number) => void;
  onBlockAction?: (blockId: string, action: BlockMenuAction) => void;
  /** Moves a block's end to `endMs`, keeping its start. */
  onResize?: (blockId: string, endMs: number) => void;
  onSkipClass?: (sessionId: string, date: string) => void;
  /** Changes of the open agent preview, drawn over whichever week is shown. */
  ghosts?: PreviewGhost[];
}) {
  const [hover, setHover] = useState<Hover | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [resize, setResize] = useState<Resize | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Set when a menu item ran: if the week update drops focus, it returns to the event.
  const pendingFocus = useRef<string | null>(null);

  function focusEvent(id: string) {
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-event-id="${id}"]`,
    );
    (el ?? rootRef.current)?.focus();
  }

  useEffect(() => {
    if (pendingFocus.current === null) return;
    // Restore focus only when the update dropped it (the event was removed or redrawn);
    // if the action changed nothing, a later refresh must not pull focus back here.
    const active = document.activeElement;
    if (!active || active === document.body) focusEvent(pendingFocus.current);
    pendingFocus.current = null;
  }, [week]);

  // A click anywhere means the student moved on: a later refresh must not take focus back.
  useEffect(() => {
    const clear = () => {
      pendingFocus.current = null;
    };
    document.addEventListener("pointerdown", clear, true);
    return () => document.removeEventListener("pointerdown", clear, true);
  }, []);

  function onMenuClose(id: string, reason: "escape" | "outside" | "chosen") {
    setMenuId(null);
    if (reason === "outside") return;
    focusEvent(id);
    pendingFocus.current = reason === "chosen" ? id : null;
  }

  const canMenu = (e: WeekEvent) =>
    (isPlannedBlock(e) && onBlockAction !== undefined) ||
    (e.kind === "class" && e.sessionId !== undefined && !!onSkipClass);

  function menuItems(e: WeekEvent): MenuItem[] {
    if (e.kind === "class" && e.sessionId !== undefined) {
      const sessionId = e.sessionId;
      return [
        {
          label: "這次停課",
          run: () => onSkipClass?.(sessionId, utcMsToLocal(e.start, tz).date),
        },
      ];
    }
    const minutes = (e.end - e.start) / MS_PER_MINUTE;
    return [
      { label: "完成", run: () => onBlockAction?.(e.id, "done") },
      {
        label: "延長 15 分",
        run: () => onResize?.(e.id, e.end + SNAP_MINUTES * MS_PER_MINUTE),
      },
      {
        label: "縮短 15 分",
        disabled: minutes <= SNAP_MINUTES,
        run: () => onResize?.(e.id, e.end - SNAP_MINUTES * MS_PER_MINUTE),
      },
      { label: "刪除", run: () => onBlockAction?.(e.id, "delete") },
    ];
  }

  // Blocks the open preview moves away or deletes, drawn in place so they keep their column.
  const touched = new Map(
    ghosts.flatMap((g) =>
      g.blockId && g.op !== "add" ? [[g.blockId, g] as const] : [],
    ),
  );
  const ghostStyle = (id: string, s: { start: number; end: number }) =>
    eventStyle({ id, kind: "block", title: "", color: null, ...s }, tz);
  const onDate = (ms: number, date: string) =>
    utcMsToLocal(ms, tz).date === date;

  const allDayEvents = week.events.filter(
    (e) => e.kind === "imported" && e.allDay,
  );
  const hasAllDay = allDayEvents.length > 0;

  const shading = useMemo(
    () =>
      drag
        ? week.days.map((date) =>
            shadeDay(date, drag.payload, week, tz, drag.blockId),
          )
        : null,
    [drag, week, tz],
  );

  const slotAt = (e: React.DragEvent<HTMLDivElement>) =>
    Math.min(
      LAST_START,
      yToLocalMinutes(e.clientY - e.currentTarget.getBoundingClientRect().top),
    );

  const ghostCheck =
    drag && hover
      ? checkAt(
          hover.date,
          hover.startMin,
          drag.payload,
          week,
          tz,
          drag.blockId,
        )
      : null;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="flex flex-col gap-3 outline-none"
    >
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
            className={`py-1 text-center font-medium ${hasAllDay ? "" : "border-b border-zinc-300 dark:border-zinc-700"}`}
          >
            {`${WEEKDAY_CHARS[i]} ${Number(date.slice(8))}`}
          </div>
        ))}
        {hasAllDay && (
          <div className="border-b border-zinc-300 dark:border-zinc-700" />
        )}
        {hasAllDay &&
          week.days.map((date) => (
            <div
              key={date}
              data-testid="all-day-strip"
              className="flex flex-col gap-0.5 border-b border-zinc-300 px-0.5 pb-1 dark:border-zinc-700"
            >
              {allDayEvents
                .filter((e) => coversDate(e, date, tz))
                .map((e) => (
                  <div
                    key={e.id}
                    role="group"
                    aria-label={`${e.title}（匯入）`}
                    className={`truncate rounded px-1 ${KIND_CLASS.imported}`}
                    style={{ backgroundImage: HATCH }}
                  >
                    {e.title}
                  </div>
                ))}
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
        {week.days.map((date, dayIndex) => (
          <div
            key={date}
            data-testid="day-column"
            className="relative border-l border-zinc-200 dark:border-zinc-800"
            style={{ height: GRID_HEIGHT }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              const startMin = slotAt(e);
              if (hover?.date !== date || hover.startMin !== startMin) {
                setHover({ date, startMin });
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setHover(null);
              }
            }}
            onDrop={(e) => {
              if (!drag) return;
              e.preventDefault();
              setHover(null);
              onDropAt?.(date, slotAt(e));
            }}
          >
            {shading?.[dayIndex]?.map(({ startMin, status }) =>
              status === "outside_window" ? null : (
                <div
                  key={startMin}
                  data-shade={status}
                  className={`pointer-events-none absolute inset-x-0 ${SHADE_CLASS[status]}`}
                  style={{
                    top: localMinutesToY(startMin),
                    height: SLOT_PX,
                    ...(status === "after_deadline"
                      ? { backgroundImage: HATCH }
                      : {}),
                  }}
                />
              ),
            )}
            {HOURS.map((h) => (
              <div
                key={h}
                className="absolute inset-x-0 border-t border-zinc-100 dark:border-zinc-900"
                style={{ top: localMinutesToY(h * 60) }}
              />
            ))}
            {layoutDay(
              clipToDay(
                week.events.filter((e) => !e.allDay),
                date,
                tz,
              ),
            ).map(({ event: piece, col, cols }) => {
              const e = week.events.find((x) => x.id === piece.id) ?? piece;
              const touch = touched.get(e.id);
              const movable = isPlannedBlock(e);
              const interactive = canMenu(e);
              const resizing = resize?.id === e.id ? resize : null;
              const resizable =
                movable &&
                !!onResize &&
                piece.start === e.start &&
                piece.end === e.end;
              return (
                <div
                  key={e.id}
                  data-event-id={interactive ? e.id : undefined}
                  role={
                    e.kind === "imported"
                      ? "group"
                      : interactive
                        ? "button"
                        : undefined
                  }
                  tabIndex={interactive ? 0 : undefined}
                  aria-haspopup={interactive ? "menu" : undefined}
                  aria-expanded={interactive ? menuId === e.id : undefined}
                  aria-label={
                    e.kind === "imported" ? `${e.title}（匯入）` : undefined
                  }
                  data-preview-removed={
                    touch?.op === "remove" ? "true" : undefined
                  }
                  data-preview-from={touch?.op === "move" ? "true" : undefined}
                  title={touch?.reasons[0]}
                  className={`absolute overflow-hidden rounded px-1 py-0.5 leading-tight ${touch ? touchClass(touch) : KIND_CLASS[e.kind]} ${movable ? "cursor-grab" : interactive ? "cursor-pointer" : ""}`}
                  style={{
                    ...eventStyle(piece, tz),
                    ...(resizing
                      ? { height: `${(resizing.minutes / 60) * PX_PER_HOUR}px` }
                      : {}),
                    left: `${(col / cols) * 100}%`,
                    width: `${100 / cols}%`,
                  }}
                  draggable={
                    movable && onBlockDragStart && !resizing ? true : undefined
                  }
                  onDragStart={(ev) => {
                    if (!movable || !onBlockDragStart) return;
                    ev.dataTransfer.setData("text/plain", e.title);
                    ev.dataTransfer.effectAllowed = "move";
                    setMenuId(null);
                    onBlockDragStart(e);
                  }}
                  onClick={
                    interactive
                      ? () => setMenuId(menuId === e.id ? null : e.id)
                      : undefined
                  }
                  onKeyDown={
                    interactive
                      ? (ev) => {
                          if (ev.target !== ev.currentTarget) return;
                          if (ev.key !== "Enter" && ev.key !== " ") return;
                          ev.preventDefault();
                          setMenuId(menuId === e.id ? null : e.id);
                        }
                      : undefined
                  }
                >
                  {touch && (
                    <span className="block text-[10px] font-semibold">
                      {touch.op === "remove" ? "刪除" : "移動前"}
                    </span>
                  )}
                  <span
                    className={`block font-medium ${touch?.op === "remove" ? "line-through" : ""}`}
                  >
                    {e.kind === "block" && e.blockStatus === "done"
                      ? `✓ ${e.title}`
                      : e.title}
                  </span>
                  {(e.kind === "imported" ||
                    piece.start !== e.start ||
                    piece.end !== e.end ||
                    minutesOfDay(e.start, tz) < GRID_START_HOUR * 60) && (
                    <span className="block text-zinc-600 dark:text-zinc-400">
                      {formatTimeRange(e.start, e.end, tz)}
                    </span>
                  )}
                  {e.location && (
                    <span className="block text-zinc-600 dark:text-zinc-400">
                      {e.location}
                    </span>
                  )}
                  {resizable && (
                    <div
                      data-testid="resize-handle"
                      aria-hidden
                      className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize touch-none bg-sky-500/40"
                      onClick={(ev) => ev.stopPropagation()}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        ev.currentTarget.setPointerCapture?.(ev.pointerId);
                        const baseMin = (e.end - e.start) / MS_PER_MINUTE;
                        setMenuId(null);
                        setResize({
                          id: e.id,
                          startY: ev.clientY,
                          baseMin,
                          minutes: baseMin,
                        });
                      }}
                      onPointerMove={(ev) => {
                        if (!resizing) return;
                        const minutes = resizeMinutes({
                          baseMin: resizing.baseMin,
                          deltaY: ev.clientY - resizing.startY,
                          startMinOfDay: minutesOfDay(e.start, tz),
                        });
                        if (minutes !== resizing.minutes) {
                          setResize({ ...resizing, minutes });
                        }
                      }}
                      onPointerUp={() => {
                        if (!resizing) return;
                        setResize(null);
                        if (resizing.minutes !== resizing.baseMin) {
                          onResize?.(
                            e.id,
                            e.start + resizing.minutes * MS_PER_MINUTE,
                          );
                        }
                      }}
                      onPointerCancel={() => setResize(null)}
                    />
                  )}
                </div>
              );
            })}
            {week.events
              .filter(
                (e) =>
                  e.id === menuId &&
                  canMenu(e) &&
                  utcMsToLocal(e.start, tz).date === date,
              )
              .map((e) => (
                <EventMenu
                  key={`menu-${e.id}`}
                  eventId={e.id}
                  items={menuItems(e)}
                  top={eventStyle(e, tz).top}
                  onClose={(reason) => onMenuClose(e.id, reason)}
                />
              ))}
            {ghosts.map((g) => {
              if (!g.to || !onDate(g.to.start, date)) return null;
              const first = g.reasons[0];
              return (
                <div
                  key={g.index}
                  data-testid="preview-ghost"
                  data-op={g.op}
                  title={first}
                  className={`${GHOST_CLASS} ${first ? GHOST_CONFLICT : GHOST_OK}`}
                  style={ghostStyle(`to-${g.index}`, g.to)}
                >
                  <span className="block font-medium">{g.title}</span>
                  {first && <span className="block">{first}</span>}
                </div>
              );
            })}
            {drag && hover && ghostCheck && hover.date === date && (
              <div
                data-testid="drag-ghost"
                className={`${GHOST_CLASS} ${GHOST_OK}`}
                style={{
                  top: localMinutesToY(hover.startMin),
                  height: Math.max(
                    (drag.payload.minutes / 60) * PX_PER_HOUR,
                    SLOT_PX,
                  ),
                }}
              >
                {describeCheck(ghostCheck, {
                  tz,
                  deadline: drag.payload.deadline,
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
