import type { ReactNode } from "react";
import { Button } from "./Button";

export type Page = "week" | "courses";

type Props = {
  page: Page;
  onPage: (page: Page) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSettings: () => void;
  aiOpen: boolean;
  onToggleAi: () => void;
  /** The page's own controls, between the switch and 復原. */
  children?: ReactNode;
};

const PAGES: [Page, string][] = [
  ["week", "週曆"],
  ["courses", "課程"],
];

export function AppHeader(p: Props) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
      <nav className="mr-4 flex rounded-lg bg-paper p-0.5">
        {PAGES.map(([page, label]) => (
          <button
            key={page}
            type="button"
            aria-pressed={p.page === page}
            onClick={() => p.onPage(page)}
            className={
              "rounded-md px-3 py-1 text-[13px] whitespace-nowrap transition-colors " +
              (p.page === page
                ? "bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(31_43_46/0.12)]"
                : "text-ink-soft hover:text-ink")
            }
          >
            {label}
          </button>
        ))}
      </nav>
      {p.children}
      <div className="ml-auto flex items-center gap-1">
        <Button
          aria-pressed={p.aiOpen}
          onClick={p.onToggleAi}
          className="aria-pressed:bg-ink/10 aria-pressed:font-semibold"
        >
          AI
        </Button>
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
