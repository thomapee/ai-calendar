import { useEffect, useRef, useState } from "react";

const SHOW_MS = 4000;

/**
 * A short message at the bottom of the window, such as 「已復原：新增行程：打工」.
 * It closes itself after 4 s, counted from when it appears: to show another message (even the
 * same text) the parent gives it a new `key`, which mounts a fresh toast with a fresh 4 s.
 * While the pointer is over it or focus is inside it, the timer is held; on leaving, a fresh
 * 4 s starts.
 */
export function Toast({
  text,
  onClose,
}: {
  text: string;
  onClose: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  // The latest callback, so a parent re-rendering does not restart the timer.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => close.current(), SHOW_MS);
    return () => clearTimeout(timer);
  }, [held]);

  return (
    <div
      role="status"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink py-2 pr-2 pl-4 text-[13px] text-surface"
    >
      {text}
      <button
        type="button"
        aria-label="關閉"
        className="flex size-6 items-center justify-center rounded-md text-[16px] leading-none hover:bg-white/10"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}
