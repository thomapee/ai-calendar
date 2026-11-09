"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { refreshStaleSourcesAction } from "@/app/actions/calendar";
import {
  deleteBlockAction,
  moveBlockAction,
  placeBlockAction,
  setBlockStatusAction,
} from "@/app/actions/items";
import { addClassSkipAction } from "@/app/actions/setup";
import { buttonClass, ErrorText, useAction } from "@/components/use-action";
import { SAVE_FAILED } from "@/lib/messages";
import { mondayOf } from "@/lib/time";
import type { WeekData, WeekEvent } from "@/lib/week-types";
import type { Checkin } from "@/server/planner/checkin";
import type { InboxItem } from "@/server/planner/items";
import type { Conflict } from "@/server/previews/previews";
import type { PreviewView } from "@/server/previews/view";
import { CaptureBox } from "./capture-box";
import { CheckinPanel } from "./checkin-panel";
import type { ItemDraftData } from "./draft-card";
import { Inbox, type DragPayload } from "./inbox";
import { PreviewBanner } from "./preview-banner";
import { ghostsOf } from "./preview-ghosts";
import { PreviewPanel } from "./preview-panel";
import type { SplitDraftData } from "./split-draft";
import { startMs } from "./use-drag-shading";
import { WeekNav } from "./week-nav";
import { WeekGrid, type BlockMenuAction, type DragState } from "./week-grid";

const MS_PER_MINUTE = 60_000;
/** How often to ask the server for stale sources; it applies the 6 h rule. */
const STALE_POLL_MS = 30 * MS_PER_MINUTE;

type Slot = { start: string; end: string };
type Request =
  | ({ kind: "place"; itemId: string; stepId?: string } & Slot)
  | ({ kind: "move"; blockId: string } & Slot);
type Notice = { message: string; confirm?: Request };

function blockPayload(event: WeekEvent, items: InboxItem[]): DragPayload {
  const due = items.find((i) => i.id === event.itemId)?.due;
  return {
    itemId: event.itemId ?? "",
    stepId: event.stepId,
    minutes: (event.end - event.start) / MS_PER_MINUTE,
    deadline: due ? Date.parse(due) : null,
    title: event.title,
  };
}

/** Owns the drag state shared by the inbox (source) and the week grid (target). */
export function PlannerShell({
  checkin,
  items,
  week,
  tz,
  now,
  itemForm,
  courses,
  drafts,
  hasTimetableDraft = false,
  splitDrafts,
  pendingPreview = null,
  agentStamp = "",
  preview = null,
  previewError = null,
}: {
  checkin: Checkin;
  items: InboxItem[];
  week: WeekData;
  tz: string;
  now: number;
  itemForm: ReactNode;
  courses: Array<{ id: string; name: string }>;
  drafts: ItemDraftData[];
  hasTimetableDraft?: boolean;
  splitDrafts?: Record<string, SplitDraftData>;
  /** The pending agent preview, for the banner. */
  pendingPreview?: { id: string; count: number } | null;
  /** What the banner's poll compares against (GET /api/agent/stamp). */
  agentStamp?: string;
  /** The preview opened with `?preview=`, with the conflicts found now. */
  preview?: PreviewView | null;
  /** Why `?preview=` could not be opened. */
  previewError?: string | null;
}) {
  const router = useRouter();
  const [drag, setDrag] = useState<DragState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [checkinOpen, setCheckinOpen] = useState(checkin.autoOpen);
  const [pending, startTransition] = useTransition();
  const blockAction = useAction();
  // What the panel shows and Apply sends; replaced when the server reports new conflicts.
  const [review, setReview] = useState<{
    key: string;
    conflicts: Conflict[];
    token: string;
  } | null>(null);
  const reviewKey = preview ? `${preview.id}:${preview.token}` : null;
  const shown =
    preview && review?.key === reviewKey
      ? review
      : preview && reviewKey
        ? { key: reviewKey, conflicts: preview.conflicts, token: preview.token }
        : null;

  // URL sources older than 6 h refresh when the planner opens, then the server
  // is asked every 30 min and whenever the window becomes visible again. The
  // action re-renders the page when a source refreshed. Failures stay silent
  // here; the settings page shows each source's error.
  useEffect(() => {
    function refreshStale() {
      refreshStaleSourcesAction().catch(() => {
        // Silent by design.
      });
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") refreshStale();
    }
    refreshStale();
    const timer = setInterval(refreshStale, STALE_POLL_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // dragend fires on the source element, which may have been re-rendered away.
  useEffect(() => {
    if (!drag) return;
    const clear = () => setDrag(null);
    window.addEventListener("dragend", clear);
    return () => window.removeEventListener("dragend", clear);
  }, [drag]);

  function send(request: Request, confirmed: boolean) {
    startTransition(async () => {
      try {
        const slot = { start: request.start, end: request.end, confirmed };
        const result =
          request.kind === "place"
            ? await placeBlockAction({
                itemId: request.itemId,
                stepId: request.stepId,
                ...slot,
              })
            : await moveBlockAction({ blockId: request.blockId, ...slot });
        if (result.ok) setNotice(null);
        else
          setNotice({
            message: result.error,
            confirm: result.needsConfirm ? request : undefined,
          });
      } catch {
        setNotice({ message: SAVE_FAILED });
      }
    });
  }

  function onDropAt(date: string, startMin: number) {
    if (!drag) return;
    const { payload, blockId } = drag;
    setDrag(null);
    const start = startMs(date, startMin, tz);
    const slot = {
      start: new Date(start).toISOString(),
      end: new Date(start + payload.minutes * MS_PER_MINUTE).toISOString(),
    };
    send(
      blockId
        ? { kind: "move", blockId, ...slot }
        : {
            kind: "place",
            itemId: payload.itemId,
            stepId: payload.stepId,
            ...slot,
          },
      false,
    );
  }

  function onBlockAction(blockId: string, action: BlockMenuAction) {
    blockAction.run(() =>
      action === "done"
        ? setBlockStatusAction(blockId, "done")
        : deleteBlockAction(blockId),
    );
  }

  function onResize(blockId: string, endMs: number) {
    const block = week.events.find((e) => e.id === blockId);
    if (!block) return;
    send(
      {
        kind: "move",
        blockId,
        start: new Date(block.start).toISOString(),
        end: new Date(endMs).toISOString(),
      },
      false,
    );
  }

  function onSkipClass(sessionId: string, date: string) {
    blockAction.run(() => addClassSkipAction({ sessionId, date }));
  }

  function closePreview() {
    // Navigating away from `?preview=` re-renders the server data, so no extra refresh.
    router.replace(`/?week=${week.weekStart}`);
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <WeekNav
          weekStart={week.weekStart}
          semesterWeek={week.semesterWeek}
          overdueCount={checkin.overdue.length}
          onOpenCheckin={() => setCheckinOpen(true)}
          preview={
            preview
              ? { id: preview.id, thisWeek: mondayOf(checkin.today) }
              : undefined
          }
        />
        <nav className="flex gap-4 text-sm">
          <Link href="/agent" className="underline">
            隨時問
          </Link>
          <Link href="/settings" className="underline">
            設定
          </Link>
        </nav>
      </div>
      {/* Mounted with the panel open too, so the agent's changes still refresh the page. */}
      <PreviewBanner
        current={preview ? null : pendingPreview}
        stamp={agentStamp}
      />
      {previewError && (
        <p
          role="alert"
          className="rounded border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {previewError}
        </p>
      )}
      {checkinOpen && (
        <CheckinPanel
          checkin={checkin}
          tz={tz}
          onClose={() => setCheckinOpen(false)}
        />
      )}
      <div className="flex flex-col gap-6 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {notice && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
            >
              <span>{notice.message}</span>
              {notice.confirm && (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={pending}
                  onClick={() => notice.confirm && send(notice.confirm, true)}
                >
                  仍要放
                </button>
              )}
              <button
                type="button"
                className={buttonClass}
                onClick={() => setNotice(null)}
              >
                {notice.confirm ? "取消" : "關閉"}
              </button>
            </div>
          )}
          {preview && shown && (
            <PreviewPanel
              key={preview.id}
              preview={preview}
              conflicts={shown.conflicts}
              token={shown.token}
              onConflicts={(conflicts, token) =>
                setReview({ key: shown.key, conflicts, token })
              }
              onClose={closePreview}
            />
          )}
          <ErrorText error={blockAction.error} />
          <WeekGrid
            week={week}
            tz={tz}
            drag={drag}
            onBlockDragStart={(event) =>
              setDrag({
                payload: blockPayload(event, items),
                blockId: event.id,
              })
            }
            onDropAt={onDropAt}
            onBlockAction={onBlockAction}
            onResize={onResize}
            onSkipClass={onSkipClass}
            ghosts={
              preview && shown ? ghostsOf(preview.rows, shown.conflicts) : []
            }
          />
        </div>
        <aside className="flex w-full flex-col gap-4 lg:w-80">
          {itemForm}
          <CaptureBox
            courses={courses}
            tz={tz}
            now={now}
            drafts={drafts}
            hasTimetableDraft={hasTimetableDraft}
          />
          <Inbox
            items={items}
            courses={courses}
            tz={tz}
            now={now}
            splitDrafts={splitDrafts}
            onDragStart={(payload) => setDrag({ payload })}
          />
        </aside>
      </div>
    </>
  );
}
