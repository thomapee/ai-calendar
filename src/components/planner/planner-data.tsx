import { connection } from "next/server";
import { agentStamp } from "@/server/agent/stamp";
import type { DraftItemCard } from "@/server/ai/capture-drafts";
import { getDb } from "@/server/db/client";
import { getWeek } from "@/server/calendar/week";
import { getCheckin } from "@/server/planner/checkin";
import { listCourses } from "@/server/planner/courses";
import { listPendingDrafts, pendingSplitDraft } from "@/server/planner/drafts";
import { listInbox } from "@/server/planner/items";
import { currentPreview } from "@/server/previews/previews";
import { previewView } from "@/server/previews/view";
import { addDays, appTimeZone, mondayOf, todayIn } from "@/lib/time";
import { ItemForm } from "./item-form";
import { PlannerShell } from "./planner-shell";
import type { SplitDraftData } from "./split-draft";

/** Read once per request after `connection()`; passed down so client and server agree. */
const currentTime = () => Date.now();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts only a real calendar date; anything else falls back to today. */
function parseWeekParam(value: string | string[] | undefined, today: string) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return today;
  return addDays(value, 0) === value ? value : today;
}

export async function PlannerData({
  searchParams,
}: {
  searchParams: PageProps<"/">["searchParams"];
}) {
  await connection();
  const tz = appTimeZone();
  const { week: weekParam, preview: previewParam } = await searchParams;
  const db = getDb();
  const now = currentTime();
  const today = todayIn(tz, now);
  const opened =
    previewParam === undefined || previewParam === ""
      ? null
      : // A repeated `?preview=` names no single preview.
        previewView(
          db,
          Array.isArray(previewParam) ? "" : previewParam,
          tz,
          now,
        );
  const preview = opened?.ok ? opened.view : null;
  // An explicit week wins; otherwise a preview opens on the week of its first change.
  const firstChange = preview?.rows[0]?.to ?? preview?.rows[0]?.from;
  const weekStart = mondayOf(
    weekParam === undefined && firstChange
      ? firstChange.start.slice(0, 10)
      : parseWeekParam(weekParam, today),
  );
  const week = getWeek(db, weekStart, tz);
  const pending = currentPreview(db);
  const courses = listCourses(db).map(({ id, name }) => ({ id, name }));
  const drafts = listPendingDrafts(db, "item").map((d) => ({
    id: d.id,
    hasSource: d.source !== null && !("agent" in d.source),
    fromAgent: d.source !== null && "agent" in d.source,
    // Image bytes stay on the server; the card fetches them when 原文 opens.
    sourceText: d.source !== null && "text" in d.source ? d.source.text : null,
    items: (d.payload as { items: DraftItemCard[] }).items,
  }));
  const inbox = listInbox(db);
  const splitDrafts = Object.fromEntries(
    inbox.flatMap((item) => {
      const d = pendingSplitDraft(db, item.id);
      return d
        ? [[item.id, { id: d.id, steps: (d.payload as SplitDraftData).steps }]]
        : [];
    }),
  );
  const hasTimetableDraft = listPendingDrafts(db, "timetable").length > 0;
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
      <PlannerShell
        checkin={getCheckin(db, tz, now)}
        items={inbox}
        week={week}
        tz={tz}
        now={now}
        courses={courses}
        drafts={drafts}
        hasTimetableDraft={hasTimetableDraft}
        splitDrafts={splitDrafts}
        pendingPreview={
          pending ? { id: pending.id, count: pending.changes.length } : null
        }
        agentStamp={agentStamp(db).stamp}
        preview={preview}
        previewError={opened && !opened.ok ? opened.error : null}
        itemForm={<ItemForm key="item-form" courses={courses} tz={tz} />}
      />
    </main>
  );
}
