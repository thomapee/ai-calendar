/** A short message at the bottom of the window, such as 「已復原：新增行程：打工」. */
export function Toast({
  message,
  onClose,
}: {
  message: string;
  onClose: () => void;
}) {
  return (
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink py-2 pr-2 pl-4 text-[13px] text-surface"
    >
      {message}
      <button
        type="button"
        className="rounded-md px-2 py-1 hover:bg-white/10"
        onClick={onClose}
      >
        關閉
      </button>
    </div>
  );
}
