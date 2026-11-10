"use client";

import { useEffect, useRef } from "react";

export type MenuItem = { label: string; run: () => void; disabled?: boolean };

/**
 * The popup menu of one grid event. It takes focus on open, closes on Escape
 * or a press outside it and outside the event `eventId`, and reports every
 * close through `onClose` (the reason is `chosen` after an item ran).
 */
export function EventMenu({
  eventId,
  items,
  top,
  onClose,
}: {
  eventId: string;
  items: MenuItem[];
  top: React.CSSProperties["top"];
  onClose: (reason: "escape" | "outside" | "chosen") => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menuRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      ?.focus();
  }, []);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Element | null;
      if (menuRef.current?.contains(target)) return;
      if (target?.closest?.(`[data-event-id="${eventId}"]`)) return;
      onClose("outside");
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [eventId, onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      className="absolute inset-x-1 z-20 flex flex-wrap gap-1 rounded border border-zinc-300 bg-background p-1 shadow dark:border-zinc-700"
      style={{ top }}
      onKeyDown={(ev) => {
        if (ev.key !== "Escape" || ev.nativeEvent.isComposing) return;
        // The 明天 panel listens for Escape on the document.
        ev.stopPropagation();
        onClose("escape");
      }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className="rounded border border-zinc-300 px-1 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
          onClick={() => {
            item.run();
            onClose("chosen");
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
