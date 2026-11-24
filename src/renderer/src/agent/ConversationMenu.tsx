import { useId, useRef } from "react";
import type { ConversationSummary } from "../../../shared/agent";
import { Button } from "../ui";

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

/**
 * The conversation's title; opened, it lists earlier conversations and 新對話. The list is a
 * popover: the browser closes it on Esc or a click elsewhere, and keeps it under the title.
 */
export function ConversationMenu(p: Props) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);

  const pick = (action: () => void) => {
    menu.current?.hidePopover();
    action();
  };

  return (
    <div className="min-w-0 flex-1">
      <button
        type="button"
        disabled={p.disabled}
        aria-haspopup="menu"
        popoverTarget={id}
        className="flex h-8 w-full items-center gap-1 rounded-md px-2 text-left text-[14px] font-semibold [anchor-name:--conversation-menu] hover:bg-ink/6 disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <span className="truncate">{p.title}</span>
        <span aria-hidden className="text-ink-faint">
          ▾
        </span>
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        onToggle={(e) => {
          if (e.newState === "open") p.onOpenMenu();
        }}
        className="[top:anchor(bottom)] [right:auto] [bottom:auto] [left:anchor(left)] m-0 mt-1 max-h-80 [width:anchor-size(width)] flex-col overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)] [position-anchor:--conversation-menu] open:flex"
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
    </div>
  );
}
