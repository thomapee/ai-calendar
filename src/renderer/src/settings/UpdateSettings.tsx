import { useEffect, useState } from "react";
import { Button, useInlineError } from "../ui";

type Step =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; version: string }
  | { kind: "updating"; percent: number | null };

/**
 * 設定 → 更新: the app's version, 檢查更新, and 更新 when GitHub has a newer one. 更新 downloads
 * it with its progress, then the app closes, installs it and opens again.
 */
export function UpdateSettings() {
  const [version, setVersion] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const { error, setError } = useInlineError();

  useEffect(() => {
    void window.api.appVersion().then((r) => {
      if (r.ok) setVersion(r.value);
    });
  }, []);

  useEffect(
    () =>
      window.api.onUpdateProgress(({ received, total }) =>
        setStep({
          kind: "updating",
          percent: total > 0 ? Math.floor((received / total) * 100) : null,
        }),
      ),
    [],
  );

  async function check() {
    setError(null);
    setStep({ kind: "checking" });
    const r = await window.api.checkUpdate();
    if (!r.ok) {
      setError(r.error);
      setStep({ kind: "idle" });
    } else if (r.value.latest) {
      setStep({ kind: "available", version: r.value.latest });
    } else {
      setStep({ kind: "latest" });
    }
  }

  async function update(latest: string) {
    setError(null);
    setStep({ kind: "updating", percent: null });
    const r = await window.api.updateApp();
    if (!r.ok) {
      setError(r.error);
      setStep({ kind: "available", version: latest });
    }
  }

  return (
    <section>
      <h2 className="mb-1 text-[15px] font-semibold">更新</h2>
      <p className="mb-4 text-[13px] text-ink-soft">
        {version ? `目前版本 ${version}` : " "}
        {step.kind === "latest" && "，已是最新版。"}
        {step.kind === "available" && `，有新版 ${step.version}。`}
      </p>
      {step.kind === "available" ? (
        <Button variant="primary" onClick={() => void update(step.version)}>
          更新
        </Button>
      ) : step.kind === "updating" ? (
        <p role="status" className="text-[13px]">
          {step.percent === null
            ? "準備下載…"
            : step.percent < 100
              ? `下載中 ${step.percent}%`
              : "下載完成，AI日曆 會關閉並在更新後重新開啟"}
        </p>
      ) : (
        <Button
          disabled={step.kind === "checking"}
          onClick={() => void check()}
        >
          {step.kind === "checking" ? "檢查中…" : "檢查更新"}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
