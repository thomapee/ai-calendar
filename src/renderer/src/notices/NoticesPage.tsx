import { useEffect, useState, type ReactNode } from "react";
import type { TronClassNotice } from "../../../shared/tronclass";

/** Sent on `window` when a 登入課程 ends, so the 通知 page reads its list again. */
export const NOTICES_CHANGED = "notices-changed";

type Props = {
  /** The app header. */
  header: (controls?: ReactNode) => ReactNode;
};

/** TronClass 通知: the school's and each course's notices that 登入課程 read, newest first. */
export function NoticesPage({ header }: Props) {
  const [notices, setNotices] = useState<TronClassNotice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const load = () =>
      void window.api.getTronClassNotices().then((r) => {
        if (!current) return;
        if (r.ok) setNotices(r.value);
        else setError(r.error);
      });
    load();
    window.addEventListener(NOTICES_CHANGED, load);
    return () => {
      current = false;
      window.removeEventListener(NOTICES_CHANGED, load);
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      {header()}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[720px] flex-col px-8 py-6">
          {error ? (
            <p role="alert" className="text-[13px] text-danger">
              {error}
            </p>
          ) : notices === null ? null : notices.length === 0 ? (
            <p className="text-[13px] text-ink-soft">
              還沒有通知。在課程頁按「登入課程」後，TronClass 的通知會列在這裡。
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {notices.map((n) => (
                <li key={n.key} className="flex flex-col gap-1 py-3">
                  <div className="flex items-baseline gap-2 text-[13px]">
                    <span className="text-ink-soft">{n.where}</span>
                    <span className="ml-auto font-num text-ink-faint tabular-nums">
                      {n.time}
                    </span>
                  </div>
                  <p className="text-[14px] font-medium">{n.title}</p>
                  {n.text && (
                    <p className="text-[13px] text-ink-soft">{n.text}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
