"use client";

import Link from "next/link";
import {
  errorLabel,
  noticeLabel,
  refuseLabel,
  toolLabel,
  toolSuffix,
} from "@/lib/agent-labels";
import type { AgentEntry as Entry } from "@/lib/desktop-bridge";
import { AskCard } from "./ask-card";

const linkClass = "underline";
const retryClass =
  "rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";

/** One row of the AI 代理 chat, drawn from codes only. */
export function AgentEntry({
  entry,
  guard,
  busy,
  onAnswer,
  onRetry,
}: {
  entry: Entry;
  /** The zh guard for replies. */
  guard: (text: string) => string;
  /** A turn is running: 重試 waits. */
  busy: boolean;
  onAnswer: (askId: string, allow: boolean) => Promise<unknown>;
  onRetry: (text: string) => void;
}) {
  switch (entry.type) {
    case "user":
      return (
        <p className="self-end rounded bg-sky-100 px-3 py-2 text-sm whitespace-pre-wrap dark:bg-sky-950">
          {entry.text}
        </p>
      );
    case "reply":
      return <p className="text-sm whitespace-pre-wrap">{guard(entry.text)}</p>;
    case "tool": {
      const label = `${toolLabel(entry)}${toolSuffix(entry.status)}`;
      return entry.status === "refused" && entry.reason !== null ? (
        <details className="text-xs text-zinc-600 dark:text-zinc-400">
          <summary className="cursor-pointer">
            <span>{label}</span> <span>詳細</span>
          </summary>
          <p>{refuseLabel(entry.reason)}</p>
        </details>
      ) : (
        <p className="text-xs text-zinc-600 dark:text-zinc-400">{label}</p>
      );
    }
    case "ask":
      return <AskCard entry={entry} onAnswer={onAnswer} />;
    case "notice":
      return (
        <p role="status" className="text-xs text-zinc-600 dark:text-zinc-400">
          {noticeLabel(entry.code)}
        </p>
      );
    case "error": {
      const retryText = entry.retryText;
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-400"
        >
          <span>{errorLabel(entry.code)}</span>
          {(entry.code === "bad_key" || entry.code === "no_key") && (
            <Link href="/settings" className={linkClass}>
              前往設定
            </Link>
          )}
          {entry.code === "unavailable" && retryText !== null && (
            <button
              type="button"
              className={retryClass}
              disabled={busy}
              onClick={() => onRetry(retryText)}
            >
              重試
            </button>
          )}
        </div>
      );
    }
  }
}
