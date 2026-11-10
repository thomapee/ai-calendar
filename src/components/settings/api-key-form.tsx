"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { usePlannerBridge } from "@/components/agent/use-bridge";
import { buttonClass, ErrorText, inputClass } from "@/components/use-action";
import { SAVE_FAILED } from "@/lib/messages";

export function ApiKeyForm() {
  const router = useRouter();
  const bridge = usePlannerBridge();
  const [isSet, setIsSet] = useState<boolean | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    bridge.apiKey
      .status()
      .then((s) => {
        if (live) setIsSet(s.set);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [bridge]);

  if (bridge === undefined) return null;
  if (bridge === null) return <p>API 金鑰只能在桌面版設定</p>;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await bridge!.apiKey.save(value);
      if (result.ok) {
        setValue("");
        setError(null);
        setIsSet(true);
        router.refresh();
      } else {
        setError(result.error);
      }
    } catch {
      setError(SAVE_FAILED);
    } finally {
      setBusy(false);
    }
  }

  async function clearKey() {
    setBusy(true);
    try {
      await bridge!.apiKey.clear();
      setError(null);
      setIsSet(false);
      router.refresh();
    } catch {
      setError(SAVE_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => void save(e)}>
      <p>{isSet === null ? "" : isSet ? "已設定" : "尚未設定"}</p>
      <label className="flex flex-col gap-1">
        <span>DeepSeek API 金鑰</span>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          className={inputClass}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <ErrorText error={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={buttonClass}>
          儲存
        </button>
        {isSet ? (
          <button
            type="button"
            disabled={busy}
            className={buttonClass}
            onClick={() => void clearKey()}
          >
            移除金鑰
          </button>
        ) : null}
      </div>
    </form>
  );
}
