import { useId, useRef, useState } from "react";
import type { AgyQuota } from "../../../shared/agent";
import { Button } from "../ui";
import { PICKER_BUTTON } from "./AgyChoiceMenu";

/** agy's names for its groups of models, as the student reads them. */
const GROUP_NAMES: Record<string, string> = {
  "Gemini Models": "Gemini 模型",
  "Claude and GPT models": "Claude 和 GPT 模型",
};

const WINDOW_NAMES: Record<string, string> = {
  weekly: "本週",
  "5h": "5 小時內",
};

const pad = (n: number) => String(n).padStart(2, "0");

/** When a limit is full again, as 12/15 00:17. */
function resetText(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} 恢復`;
}

/**
 * 額度 at the top of the AI panel on Antigravity: opened, it reads the account's quota afresh and shows its
 * plan and, for each group of models, what is left of the weekly and the 5-hour limit and when
 * each is full again; 切換 Google 帳號 signs in with another account.
 */
export function AgyQuotaMenu({
  disabled,
  onSwitchAccount,
}: {
  disabled: boolean;
  onSwitchAccount: () => void;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [quota, setQuota] = useState<AgyQuota | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const r = await window.api.agentAgyQuota();
    setLoading(false);
    if (r.ok) setQuota(r.value);
    else setError(r.error);
  }

  return (
    <>
      <button
        type="button"
        aria-label="額度"
        aria-haspopup="dialog"
        popoverTarget={id}
        disabled={disabled}
        style={{ anchorName: "--agy-quota" }}
        className={PICKER_BUTTON}
      >
        額度
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Antigravity 額度"
        onToggle={(e) => {
          if (e.newState === "open") void load();
        }}
        style={{ positionAnchor: "--agy-quota" }}
        className="[top:anchor(bottom)] [right:anchor(right)] [bottom:auto] [left:auto] m-0 mt-1 w-64 flex-col gap-2.5 rounded-lg border border-line bg-surface p-3 text-ink shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)] [position-try-fallbacks:flip-inline] open:flex"
      >
        <div>
          <p className="text-[13px] font-medium">Antigravity 額度</p>
          {quota?.plan && (
            <p className="text-[11.5px] text-ink-soft">方案：{quota.plan}</p>
          )}
        </div>
        {loading && !quota && (
          <p className="text-[12px] text-ink-soft">讀取中…</p>
        )}
        {error && (
          <p role="alert" className="text-[12px] text-danger">
            {error}
          </p>
        )}
        {quota?.groups.map((group) => (
          <section key={group.name} className="flex flex-col gap-1.5">
            <p className="text-[12px] font-medium">
              {GROUP_NAMES[group.name] ?? group.name}
            </p>
            {group.limits.map((limit) => {
              const percent = Math.round(limit.remaining * 100);
              return (
                <div key={limit.window} className="flex flex-col gap-0.5">
                  <div className="flex justify-between text-[11.5px]">
                    <span>
                      {WINDOW_NAMES[limit.window] ?? limit.window}剩 {percent}%
                    </span>
                    <span className="text-ink-soft">
                      {resetText(limit.resetsAt)}
                    </span>
                  </div>
                  <div
                    role="meter"
                    aria-label={`${GROUP_NAMES[group.name] ?? group.name}${WINDOW_NAMES[limit.window] ?? limit.window}剩下的額度`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    className="h-1 overflow-hidden rounded-full bg-ink/10"
                  >
                    <div
                      className={`h-full ${percent < 20 ? "bg-danger" : "bg-ink-soft"}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        ))}
        <Button
          onClick={() => {
            menu.current?.hidePopover();
            onSwitchAccount();
          }}
        >
          切換 Google 帳號
        </Button>
      </div>
    </>
  );
}
