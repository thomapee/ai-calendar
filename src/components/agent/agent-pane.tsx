"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { errorLabel } from "@/lib/agent-labels";
import type { AgentSnapshot } from "@/lib/desktop-bridge";
import { AgentChat } from "./agent-chat";
import { PrivacyNotice } from "./privacy-notice";
import { usePlannerBridge } from "./use-bridge";

const FAILED: AgentSnapshot = {
  keySet: true,
  runtime: { state: "failed" },
  turn: { state: "idle" },
  entries: [],
};

/**
 * The AI 代理 tab, the only client component that drives `window.planner.agent`. After the
 * privacy notice, with a key, it opens the agent and draws main's snapshots: the runtime's
 * state above the chat. Leaving the tab only unsubscribes; a running turn goes on in main.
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
  const [keySet, setKeySet] = useState<boolean | null>(null);
  const [snapshot, setSnapshot] = useState<AgentSnapshot | null>(null);
  const [restarting, setRestarting] = useState(false);
  // The 交給 AI 代理 prompt waits in the composer, unsent. The router may first draw the /agent
  // it has cached (no prompt) and the ?item= payload a moment later, so a prompt that arrives
  // after mount still fills the composer, once.
  const [draft, setDraft] = useState(prefill ?? "");
  const [seenPrefill, setSeenPrefill] = useState(prefill);
  if (prefill !== null && prefill !== seenPrefill) {
    setSeenPrefill(prefill);
    setDraft(prefill);
  }
  const prefilled = useRef(false);

  // Dropping `?item=` keeps a reload or Back from filling it again.
  useEffect(() => {
    if (prefill !== null) router.replace("/agent");
  }, [prefill, router]);

  useEffect(() => {
    if (!bridge || !ack) return;
    let live = true;
    const show = (s: AgentSnapshot) => {
      if (!live) return;
      setSnapshot(s);
      setKeySet(s.keySet);
    };
    const unsubscribe = bridge.agent.onSnapshot(show);
    void (async () => {
      try {
        const { set } = await bridge.apiKey.status();
        if (!live) return;
        setKeySet(set);
        if (!set) return;
        if (draft !== "" && !prefilled.current) {
          prefilled.current = true;
          await bridge.agent.newConversation();
        }
        show(await bridge.agent.open());
      } catch {
        show(FAILED);
      }
    })();
    return () => {
      live = false;
      unsubscribe();
    };
  }, [bridge, ack, draft]);

  if (bridge === undefined) return null;
  if (bridge === null)
    return <p className="text-sm">AI 代理只能在桌面版使用</p>;
  if (!ack) return <PrivacyNotice onAcknowledged={() => setAck(true)} />;
  if (keySet === false)
    return (
      <p role="alert" className="text-sm">
        尚未設定 Gemini API 金鑰{" "}
        <Link href="/settings" className="underline">
          前往設定
        </Link>
      </p>
    );
  if (keySet === null) return null;

  async function restart() {
    setRestarting(true);
    try {
      setSnapshot(await bridge!.agent.restart());
    } catch {
      setSnapshot(FAILED);
    } finally {
      setRestarting(false);
    }
  }

  const current = snapshot ?? {
    ...FAILED,
    runtime: { state: "starting" as const, elapsedS: 0 },
  };
  const { runtime } = current;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {runtime.state === "failed" ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-lg font-semibold">AI 代理無法啟動</p>
          {runtime.error === "quarantine_failed" && (
            <p className="text-sm">{errorLabel("quarantine_failed")}</p>
          )}
          <button
            type="button"
            className="rounded bg-sky-700 px-4 py-2 text-white hover:bg-sky-800 disabled:opacity-50"
            disabled={restarting}
            onClick={() => void restart()}
          >
            重新啟動
          </button>
        </div>
      ) : runtime.state !== "ready" ? (
        <p role="status" className="text-sm">
          AI 代理啟動中…（{runtime.elapsedS ?? 0} 秒）
        </p>
      ) : null}
      <AgentChat
        agent={bridge.agent}
        snapshot={current}
        key={draft}
        initialText={draft}
        onSnapshot={setSnapshot}
      />
    </div>
  );
}
