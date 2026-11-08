import Link from "next/link";
import { addDays } from "@/lib/time";

const md = (date: string): string => date.slice(5).replace("-", "/");

export function WeekNav({
  weekStart,
  semesterWeek,
  overdueCount = 0,
  onOpenCheckin,
  preview,
}: {
  weekStart: string;
  semesterWeek: number | null;
  overdueCount?: number;
  onOpenCheckin?: () => void;
  /** An open preview rides along in the links so it stays open; `thisWeek` is today's Monday. */
  preview?: { id: string; thisWeek: string };
}) {
  const href = (week: string) =>
    `/?week=${week}${preview ? `&preview=${preview.id}` : ""}`;
  const label = `${semesterWeek === null ? "" : `第 ${semesterWeek} 週 · `}${md(weekStart)} – ${md(addDays(weekStart, 6))}`;
  const linkClass =
    "rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
  return (
    <nav className="flex items-center gap-3" aria-label="週次導覽">
      <Link
        className={linkClass}
        href={href(addDays(weekStart, -7))}
        prefetch={false}
      >
        上一週
      </Link>
      <Link
        className={linkClass}
        href={preview ? href(preview.thisWeek) : "/"}
        prefetch={false}
      >
        本週
      </Link>
      <Link
        className={linkClass}
        href={href(addDays(weekStart, 7))}
        prefetch={false}
      >
        下一週
      </Link>
      <span className="text-sm font-medium">{label}</span>
      <a className={linkClass} href="/api/export" download>
        匯出 .ics
      </a>
      {onOpenCheckin && (
        <button type="button" className={linkClass} onClick={onOpenCheckin}>
          {overdueCount > 0 ? `明天 · ${overdueCount}` : "明天"}
        </button>
      )}
    </nav>
  );
}
