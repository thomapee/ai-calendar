import { connection } from "next/server";
import { getDb } from "@/server/db/client";
import { getWeek } from "@/server/calendar/week";
import { addDays, mondayOf, todayIn } from "@/lib/time";
import { WeekGrid } from "./week-grid";
import { WeekNav } from "./week-nav";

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
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { week: weekParam } = await searchParams;
  const weekStart = mondayOf(parseWeekParam(weekParam, todayIn(tz)));
  const week = getWeek(getDb(), weekStart, tz);
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
      <WeekNav weekStart={week.weekStart} semesterWeek={week.semesterWeek} />
      <WeekGrid week={week} tz={tz} />
    </main>
  );
}
