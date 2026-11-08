"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { buttonClass } from "@/components/use-action";

const POLL_MS = 5000;

/**
 * Tells the student the agent has proposed calendar changes. It polls for the
 * pending preview's id while the window is visible and re-renders the page when
 * that id changes; with no pending preview it renders nothing.
 */
export function PreviewBanner({
  current,
}: {
  current: { id: string; count: number } | null;
}) {
  const router = useRouter();
  const seen = useRef(current?.id ?? null);
  const shownId = current?.id ?? null;
  // The page re-rendered with this id, so it is the one the server shows now.
  useEffect(() => {
    seen.current = shownId;
  }, [shownId]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    async function poll() {
      try {
        const response = await fetch("/api/previews/current", {
          cache: "no-store",
        });
        if (!response.ok) return;
        const { id } = (await response.json()) as { id: string | null };
        if (id !== seen.current) {
          seen.current = id;
          router.refresh();
        }
      } catch {
        // Silent by design; the next tick tries again.
      }
    }
    function start() {
      if (timer === undefined) timer = setInterval(() => void poll(), POLL_MS);
    }
    function stop() {
      clearInterval(timer);
      timer = undefined;
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        start();
        void poll();
      } else {
        stop();
      }
    }

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [router]);

  if (!current) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded border border-sky-400 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100">
      <span>隨時問提出了 {current.count} 項行事曆變更</span>
      <button
        type="button"
        className={buttonClass}
        onClick={() => router.push(`/?preview=${current.id}`)}
      >
        查看
      </button>
    </div>
  );
}
