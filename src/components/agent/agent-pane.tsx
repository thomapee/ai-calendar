"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AgentRect, AgentStatus } from "@/lib/desktop-bridge";
import { PrivacyNotice } from "./privacy-notice";
import { usePlannerBridge } from "./use-bridge";

const FAILED: AgentStatus = { state: "failed", settingsWritable: false };

function rectOf(el: HTMLElement): AgentRect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/**
 * The AI 代理 tab. The only client component that drives `window.planner.agent`: after the
 * privacy notice it opens dsh, whose view the main process lays over the slot below; while
 * dsh is not ready the slot shows the status (and 重新啟動 when it failed).
 */
export function AgentPane({
  acknowledged,
  prefill,
}: {
  acknowledged: boolean;
  /** A 「交給 AI 代理」 prompt built by the server from `?item=`, or null. */
  prefill: string | null;
}) {
  const bridge = usePlannerBridge();
  const router = useRouter();
  const [ack, setAck] = useState(acknowledged);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [restarting, setRestarting] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const sent = useRef<string | null>(null);

  // Main queues the prompt until dsh is ready (it never starts dsh for it). Dropping
  // `?item=` keeps a reload or Back from sending it again.
  useEffect(() => {
    if (!bridge || prefill === null || sent.current === prefill) return;
    sent.current = prefill;
    bridge.agent.prefill(prefill).catch(() => {});
    router.replace("/agent");
  }, [bridge, prefill, router]);

  useEffect(() => {
    const el = slot.current;
    if (!bridge || !ack || !el) return;
    let live = true;
    const unsubscribe = bridge.agent.onStatus((s) => {
      if (live) setStatus(s);
    });
    bridge.agent
      .open(rectOf(el))
      .then((s) => {
        if (live) setStatus(s);
      })
      .catch(() => {
        if (live) setStatus(FAILED);
      });
    const place = () => {
      bridge.agent.setBounds(rectOf(el)).catch(() => {});
    };
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    return () => {
      live = false;
      unsubscribe();
      observer.disconnect();
      window.removeEventListener("resize", place);
      bridge.agent.hide().catch(() => {});
    };
  }, [bridge, ack]);

  if (bridge === undefined) return null;
  if (bridge === null)
    return <p className="text-sm">AI 代理只能在桌面版使用</p>;
  if (!ack) return <PrivacyNotice onAcknowledged={() => setAck(true)} />;

  async function restart() {
    setRestarting(true);
    try {
      setStatus(await bridge!.agent.restart());
    } catch {
      setStatus(FAILED);
    } finally {
      setRestarting(false);
    }
  }

  const state = status?.state ?? "starting";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {status?.state === "ready" && !status.settingsWritable && (
        <p
          role="status"
          className="rounded border border-amber-400 bg-amber-50 px-3 py-1 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          AI 代理的設定目前無法儲存
        </p>
      )}
      <div
        ref={slot}
        className="flex min-h-0 flex-1 items-center justify-center rounded border border-zinc-300 dark:border-zinc-700"
      >
        {state === "failed" ? (
          <div role="alert" className="flex flex-col items-center gap-3">
            <p className="text-lg font-semibold">AI 代理無法啟動</p>
            <button
              type="button"
              className="rounded bg-sky-700 px-4 py-2 text-white hover:bg-sky-800 disabled:opacity-50"
              disabled={restarting}
              onClick={() => void restart()}
            >
              重新啟動
            </button>
          </div>
        ) : state !== "ready" ? (
          <p role="status" className="text-sm">
            AI 代理啟動中…（{status?.elapsedS ?? 0} 秒）
          </p>
        ) : null}
      </div>
    </div>
  );
}
