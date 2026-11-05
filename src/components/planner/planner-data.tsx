import { connection } from "next/server";
import { getDb } from "@/server/db/client";
import Link from "next/link";
import { getWeek } from "@/server/calendar/week";
import { listCourses } from "@/server/planner/courses";
import { listInbox } from "@/server/planner/items";
import { addDays, appTimeZone, mondayOf, todayIn } from "@/lib/time";
import { ItemForm } from "./item-form";
import { PlannerShell } from "./planner-shell";
import { WeekNav } from "./week-nav";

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
  const { week: weekParam } = await searchParams;
  const weekStart = mondayOf(parseWeekParam(weekParam, todayIn(tz)));
  const db = getDb();
  const week = getWeek(db, weekStart, tz);
  const courses = listCourses(db).map(({ id, name }) => ({ id, name }));
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <WeekNav weekStart={week.weekStart} semesterWeek={week.semesterWeek} />
        <Link href="/settings" className="text-sm underline">
          設定
        </Link>
      </div>
      <PlannerShell
        items={listInbox(db)}
        week={week}
        tz={tz}
        now={currentTime()}
        courses={courses}
        itemForm={<ItemForm courses={courses} tz={tz} />}
      />
    </main>
  );
}
