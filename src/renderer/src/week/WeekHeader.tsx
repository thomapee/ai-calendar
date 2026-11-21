import { addDays } from "../../../shared/calendar";
import { Button } from "../ui/Button";

type Props = {
  weekStart: string;
  canUndo: boolean;
  canRedo: boolean;
  onWeek: (start: string) => void;
  onToday: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSettings: () => void;
};

function rangeLabel(start: string): { main: string; year: string } {
  const end = addDays(start, 6);
  const [y1, m1, d1] = start.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = end.split("-").map(Number) as [number, number, number];
  const main =
    m1 === m2 ? `${m1}月${d1}日 – ${d2}日` : `${m1}月${d1}日 – ${m2}月${d2}日`;
  return { main, year: y1 === y2 ? `${y1}` : `${y1} – ${y2}` };
}

export function WeekHeader(p: Props) {
  const { main, year } = rangeLabel(p.weekStart);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
      <div className="mr-3 flex items-baseline gap-2">
        <h1 className="text-[18px] font-semibold tracking-tight">{main}</h1>
        <span className="font-num text-[13px] text-ink-faint tabular-nums">
          {year}
        </span>
      </div>
      <Button
        aria-label="上一週"
        onClick={() => p.onWeek(addDays(p.weekStart, -7))}
      >
        ‹
      </Button>
      <Button onClick={p.onToday}>今天</Button>
      <Button
        aria-label="下一週"
        onClick={() => p.onWeek(addDays(p.weekStart, 7))}
      >
        ›
      </Button>
      <div className="ml-auto flex items-center gap-1">
        <Button disabled={!p.canUndo} onClick={p.onUndo} title="Ctrl+Z">
          復原
        </Button>
        <Button disabled={!p.canRedo} onClick={p.onRedo} title="Ctrl+Y">
          重做
        </Button>
        <Button onClick={p.onSettings}>設定</Button>
      </div>
    </header>
  );
}
