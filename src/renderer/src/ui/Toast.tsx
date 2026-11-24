import { useCallback, useEffect, useEffectEvent, useState } from "react";

const SHOW_MS = 4000;

export type ToastMessage = { text: string; id: number };

/**
 * The message a page shows as a toast. Each `show` gets a new id, which the page uses as the
 * Toast's `key`, so even the same text again gets a fresh 4 s; `show(null)` hides it.
 */
export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const show = useCallback(
    (text: string | null) =>
      setToast((t) => (text === null ? null : { text, id: (t?.id ?? 0) + 1 })),
    [],
  );
  return { toast, show };
}

/**
 * A short message at the bottom of the window, such as 「已復原：新增行程：打工」.
 * It closes itself after 4 s, counted from when it appears (see useToast for showing another).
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
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => close(), SHOW_MS);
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
