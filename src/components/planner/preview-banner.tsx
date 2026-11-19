"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { buttonClass } from "@/components/use-action";

const POLL_MS = 5000;

/**
 * Tells the student the agent has proposed calendar changes. While the window is
 * visible it polls the agent stamp (pending preview, newest draft, newest step
 * status change) and re-renders the page when it changes, so the agent's drafts,
 * steps and previews show within one poll; with no pending preview it renders nothing.
 */
export function PreviewBanner({
  current,
  stamp,
}: {
  current: { id: string; count: number } | null;
  /** The agent stamp the page was rendered with. */
  stamp: string;
}) {
  const router = useRouter();
  const seen = useRef(stamp);
  // The page re-rendered with this stamp, so it is what the server shows now.
  useEffect(() => {
    seen.current = stamp;
  }, [stamp]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    async function poll() {
      try {
        const response = await fetch("/api/agent/stamp", {
          cache: "no-store",
        });
        if (!response.ok) return;
        const { stamp: now } = (await response.json()) as { stamp?: unknown };
        if (typeof now === "string" && now !== seen.current) {
          seen.current = now;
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
      <span>AI 代理提出了 {current.count} 項行事曆變更</span>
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
