"use client";

import { acknowledgeAgentNotice } from "@/app/actions/agent";
import { buttonClass, ErrorText, useAction } from "@/components/use-action";

const LINES = [
  "AI 代理可以執行指令、讀取這台電腦上你能開啟的任何檔案，也能連上網路，所以網頁內容可能影響它的行為。",
  "它讀到的內容，也可能被它透過網路送出去（例如放在網址裡）。",
  "執行指令、寫入工作區以外的檔案，或寫入 AI 代理會當成指示讀取的檔案（例如 AGENTS.md）之前，都會先問你；在「AI日曆工作區」裡寫一般檔案不會問。",
  "你的 API 金鑰不會直接交給它。",
  "你提供的圖片會傳送給 DeepSeek。",
];

/** Spec §8: shown until the student acknowledges it; the agent does not start before. */
export function PrivacyNotice({
  onAcknowledged,
}: {
  onAcknowledged: () => void;
}) {
  const { error, pending, run } = useAction();
  return (
    <section
      aria-labelledby="agent-notice-heading"
      className="mx-auto flex max-w-2xl flex-col gap-4 rounded border border-zinc-300 p-6 dark:border-zinc-700"
    >
      <h2 id="agent-notice-heading" className="text-lg font-semibold">
        開啟 AI 代理之前
      </h2>
      <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
        {LINES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() =>
            run(() => acknowledgeAgentNotice(true), onAcknowledged)
          }
        >
          我了解，開啟 AI 代理
        </button>
      </div>
      <ErrorText error={error} />
    </section>
  );
}
