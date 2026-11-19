"use client";

import { useEffect, useRef, useState } from "react";
import {
  addSourceAction,
  deleteSourceAction,
  refreshSourceAction,
  reuploadSourceAction,
} from "@/app/actions/calendar";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  useAction,
} from "@/components/use-action";
import { ICS_MAX_BYTES, ICS_TOO_BIG } from "@/lib/calendar";
import { utcMsToLocal } from "@/lib/time";
import type { ActionResult } from "@/server/planner/validation";
import type { RefreshSummary, Source } from "@/server/ics/sources";

const ROLE_LABELS: Record<Source["role"], string> = {
  busy: "當作佔用時間",
  deadlines: "當作截止",
};

function formatUpdated(iso: string | null, tz: string): string {
  if (!iso) return "尚未更新";
  const { date, time } = utcMsToLocal(Date.parse(iso), tz);
  const [, m = "", d = ""] = date.split("-");
  return `上次更新：${Number(m)}/${Number(d)} ${time}`;
}

const tooBig = (file: File | undefined): boolean =>
  file !== undefined && file.size > ICS_MAX_BYTES;

function SummaryText({ summary }: { summary: RefreshSummary | null }) {
  if (!summary) return null;
  return (
    <div role="status" className="text-sm text-zinc-700 dark:text-zinc-300">
      <p>{`新增 ${summary.added}、更新 ${summary.updated}、移除 ${summary.removed}`}</p>
      {summary.warnings.map((w, i) => (
        <p key={i} className="text-amber-700 dark:text-amber-400">
          {w}
        </p>
      ))}
    </div>
  );
}

/** Runs a summary-returning action and keeps its summary for display. */
function useSummary() {
  const [summary, setSummary] = useState<RefreshSummary | null>(null);
  return {
    summary,
    track: (
      result: ActionResult<RefreshSummary>,
    ): ActionResult<RefreshSummary> => {
      setSummary(result.ok ? result.data : null);
      return result;
    },
  };
}

function SourceRow({ source, tz }: { source: Source; tz: string }) {
  const { error, run, pending } = useAction();
  const { summary, track } = useSummary();
  const [confirming, setConfirming] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
  }, [confirming]);

  function reupload(file: File | undefined) {
    if (!file) return;
    run(async () =>
      track(
        tooBig(file)
          ? { ok: false, error: ICS_TOO_BIG }
          : await reuploadSourceAction({
              id: source.id,
              fileText: await file.text(),
            }),
      ),
    );
  }

  return (
    <li className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{source.label}</strong>
        <span>{ROLE_LABELS[source.role]}</span>
        <span>{formatUpdated(source.lastRefreshed, tz)}</span>
        {source.kind === "ics_url" ? (
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() =>
              run(async () => track(await refreshSourceAction(source.id)))
            }
          >
            立即更新
          </button>
        ) : (
          <>
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => fileInput.current?.click()}
            >
              重新上傳
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".ics"
              aria-label={`重新上傳 ${source.label}`}
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => {
                reupload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </>
        )}
        {confirming ? (
          <div
            role="group"
            aria-labelledby={`confirm-${source.id}`}
            className="flex flex-wrap items-center gap-2"
          >
            <span id={`confirm-${source.id}`}>
              {source.role === "deadlines"
                ? `確定移除「${source.label}」？匯入的截止會保留。`
                : `確定移除「${source.label}」？`}
            </span>
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => {
                setConfirming(false);
                run(() => deleteSourceAction(source.id));
              }}
            >
              移除
            </button>
            <button
              ref={cancelButton}
              type="button"
              className={buttonClass}
              onClick={() => setConfirming(false)}
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={buttonClass}
            onClick={() => setConfirming(true)}
          >
            移除
          </button>
        )}
      </div>
      {source.lastError && (
        <p className="text-amber-700 dark:text-amber-400">{source.lastError}</p>
      )}
      <SummaryText summary={summary} />
      <ErrorText error={error} />
    </li>
  );
}

function AddSourceForm() {
  const { error, pending, submit } = useAction();
  const { summary, track } = useSummary();
  const [via, setVia] = useState<"url" | "file">("url");
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <form
      method="post"
      className="flex flex-col items-start gap-2"
      onSubmit={(e) =>
        submit(e, async (data) => {
          const label = field(data, "label");
          const role = field(data, "role");
          const file = fileInput.current?.files?.[0];
          if (via === "file" && tooBig(file)) {
            return { ok: false, error: ICS_TOO_BIG };
          }
          const result = await addSourceAction(
            via === "url"
              ? { label, role, url: field(data, "url") }
              : {
                  label,
                  role,
                  fileText: file ? await file.text() : "",
                },
          );
          track(result.ok ? { ok: true, data: result.data.summary } : result);
          return result;
        })
      }
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          名稱
          <input name="label" maxLength={40} className={`${inputClass} ml-1`} />
        </label>
        <label className="text-sm">
          類型
          <select name="role" className={`${inputClass} ml-1`}>
            <option value="busy">當作佔用時間</option>
            <option value="deadlines">當作截止</option>
          </select>
        </label>
        <label className="text-sm">
          來源
          <select
            className={`${inputClass} ml-1`}
            value={via}
            onChange={(e) => setVia(e.target.value === "file" ? "file" : "url")}
          >
            <option value="url">網址</option>
            <option value="file">檔案</option>
          </select>
        </label>
        {via === "url" ? (
          <label key="url" className="text-sm">
            網址
            <input
              name="url"
              aria-describedby="source-url-help"
              className={`${inputClass} ml-1 w-72`}
            />
          </label>
        ) : (
          <label key="file" className="text-sm">
            檔案
            <input
              ref={fileInput}
              type="file"
              accept=".ics"
              className={`${inputClass} ml-1`}
            />
          </label>
        )}
        <button type="submit" className={buttonClass} disabled={pending}>
          匯入
        </button>
      </div>
      {via === "url" && (
        <p
          id="source-url-help"
          className="text-xs text-zinc-600 dark:text-zinc-400"
        >
          例如 NTU COOL 的行事曆訂閱網址，或 Google 日曆的「iCal
          格式的私人網址」。
        </p>
      )}
      <ErrorText error={error} />
      <SummaryText summary={summary} />
    </form>
  );
}

export function CalendarSources({
  sources,
  tz,
}: {
  sources: Source[];
  tz: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <AddSourceForm />
      <ul className="flex flex-col gap-2">
        {sources.map((s) => (
          <SourceRow key={s.id} source={s} tz={tz} />
        ))}
      </ul>
    </div>
  );
}
