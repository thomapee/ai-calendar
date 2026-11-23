import { useEffect, useRef, useState } from "react";

const SHOW_MS = 4000;

/**
 * A short message at the bottom of the window, such as 「已復原：新增行程：打工」.
 * It closes itself after 4 s. The timer starts again when `message` or `id` changes (pass a
 * new `id` per toast so the same text shown twice in a row still gets its own 4 s), and while
 * the pointer is over the toast it is held; on leaving, a fresh 4 s starts.
 */
export function Toast({
  message,
  id,
  onClose,
}: {
  message: string;
  id?: number;
  onClose: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  // The latest callback, so a parent re-rendering does not restart the timer.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (hovered) return;
    const timer = setTimeout(() => close.current(), SHOW_MS);
    return () => clearTimeout(timer);
  }, [message, id, hovered]);

  return (
    <div
      role="status"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink py-2 pr-2 pl-4 text-[13px] text-surface"
    >
      {message}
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
