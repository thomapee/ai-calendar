import { useState } from "react";
import type { ConversationSummary } from "../../../shared/agent";
import { Button } from "../ui/Button";

type Props = {
  title: string;
  conversations: ConversationSummary[];
  /** The menu cannot change the conversation while the AI works. */
  disabled: boolean;
  /** Called each time the menu opens, to refresh the list. */
  onOpenMenu: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
};

/** The conversation's title; opened, it lists earlier conversations and 新對話. */
export function ConversationMenu(p: Props) {
  const [open, setOpen] = useState(false);

  const pick = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="relative min-w-0 flex-1">
      <button
        type="button"
        disabled={p.disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) p.onOpenMenu();
          setOpen(!open);
        }}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="flex h-8 w-full items-center gap-1 rounded-md px-2 text-left text-[14px] font-semibold hover:bg-ink/6 disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <span className="truncate">{p.title}</span>
        <span aria-hidden className="text-ink-faint">
          ▾
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-9 left-0 z-10 flex max-h-80 w-full flex-col overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)]"
        >
          <Button
            role="menuitem"
            className="text-left"
            onClick={() => pick(p.onNew)}
          >
            新對話
          </Button>
          {p.conversations.map((c) => (
            <Button
              key={c.id}
              role="menuitem"
              className="truncate text-left font-normal"
              onClick={() => pick(() => p.onOpen(c.id))}
            >
              {c.title}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
