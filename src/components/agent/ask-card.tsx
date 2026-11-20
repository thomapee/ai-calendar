"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentEntry } from "@/lib/desktop-bridge";

type Ask = Extract<AgentEntry, { type: "ask" }>;

const OUTCOME =
  "允許後，這個指令可以改動你電腦上的檔案，也能連上網路。不確定的話選「拒絕」，AI 代理會改用別的方法。";

const allowClass =
  "rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";
const refuseClass =
  "rounded bg-sky-700 px-3 py-1 text-sm text-white hover:bg-sky-800 disabled:opacity-50";

/**
 * The student decides one agent action, phrased as its outcome: run a command (ask card) or
 * save a file outside the 工作區 (save card). Focus starts on 拒絕. Stateless apart from the
 * click it just made, so a remount shows the same pending card.
 */
export function AskCard({
  entry,
  onAnswer,
}: {
  entry: Ask;
  onAnswer: (askId: string, allow: boolean) => Promise<unknown>;
}) {
  const [clicked, setClicked] = useState<boolean | null>(null);
  const refuse = useRef<HTMLButtonElement>(null);
  const answer =
    entry.answer ?? (clicked === null ? null : clicked ? "allowed" : "refused");

  useEffect(() => {
    if (entry.answer === null) refuse.current?.focus();
  }, [entry.answer]);

  function choose(allow: boolean) {
    if (clicked !== null) return;
    setClicked(allow);
    onAnswer(entry.id, allow).catch(() => {});
  }

  const save = entry.kind === "save";
  return (
    <section
      aria-labelledby={`${entry.id}-heading`}
      className="flex flex-col gap-2 rounded border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950"
    >
      <h3 id={`${entry.id}-heading`} className="font-semibold">
        {save ? "AI 代理想存一個檔案" : "AI 代理想執行一個指令"}
      </h3>
      {entry.kind === "save" ? (
        <p>
          要把「{entry.file}」存到「{entry.folder}」嗎？
        </p>
      ) : (
        <>
          {entry.description !== null && (
            <p>AI 代理的說明：{entry.description}</p>
          )}
          <p>{OUTCOME}</p>
          <details>
            <summary className="cursor-pointer">詳細</summary>
            <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-xs whitespace-pre-wrap dark:bg-zinc-900">
              {entry.command}
            </pre>
            <p className="mt-1 text-xs">執行位置：{entry.folder}</p>
          </details>
        </>
      )}
      {answer === null ? (
        <div className="flex gap-2">
          <button
            type="button"
            className={allowClass}
            onClick={() => choose(true)}
          >
            {save ? "儲存" : "允許執行"}
          </button>
          <button
            ref={refuse}
            type="button"
            className={refuseClass}
            onClick={() => choose(false)}
          >
            拒絕
          </button>
        </div>
      ) : (
        <p role="status">
          {answer === "allowed" ? (save ? "已儲存" : "已允許") : "已拒絕"}
        </p>
      )}
    </section>
  );
}
