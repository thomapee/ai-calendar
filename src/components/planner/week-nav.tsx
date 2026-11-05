import Link from "next/link";
import { addDays } from "@/lib/time";

const md = (date: string): string => date.slice(5).replace("-", "/");

export function WeekNav({
  weekStart,
  semesterWeek,
}: {
  weekStart: string;
  semesterWeek: number | null;
}) {
  const label = `${semesterWeek === null ? "" : `第 ${semesterWeek} 週 · `}${md(weekStart)} – ${md(addDays(weekStart, 6))}`;
  const linkClass =
    "rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
  return (
    <nav className="flex items-center gap-3" aria-label="週次導覽">
      <Link
        className={linkClass}
        href={`/?week=${addDays(weekStart, -7)}`}
        prefetch={false}
      >
        上一週
      </Link>
      <Link className={linkClass} href="/" prefetch={false}>
        本週
      </Link>
      <Link
        className={linkClass}
        href={`/?week=${addDays(weekStart, 7)}`}
        prefetch={false}
      >
        下一週
      </Link>
      <span className="text-sm font-medium">{label}</span>
      <a className={linkClass} href="/api/export" download>
        匯出 .ics
      </a>
    </nav>
  );
}
