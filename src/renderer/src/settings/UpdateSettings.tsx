import { useEffect, useState } from "react";
import { Button, useInlineError } from "../ui";

type Step =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; version: string }
  | { kind: "updating"; percent: number | null };

/**
 * The 更新 under way, kept outside the page: a student who leaves 設定 and comes back meanwhile
 * still sees how it ends.
 */
let pending: {
  version: string;
  result: ReturnType<typeof window.api.updateApp>;
} | null = null;

/** Why the last 更新 failed, until another check or 更新: it may end while 設定 is closed. */
let failure: { version: string; error: string } | null = null;

/** Waits for the 更新 `running`; when it fails, `failed` hears why. */
function follow(
  running: NonNullable<typeof pending>,
  failed: (error: string, version: string) => void,
): void {
  void running.result.then((r) => {
    if (pending === running) pending = null;
    if (r.ok) return;
    failure = { version: running.version, error: r.error };
    failed(r.error, running.version);
  });
}

/**
 * 設定 → 更新: the app's version, 檢查更新, and 更新 when GitHub has a newer one. 更新 downloads
 * it with its progress, then the app closes, installs it and opens again.
 */
export function UpdateSettings() {
  const [version, setVersion] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(
    pending
      ? { kind: "updating", percent: null }
      : failure
        ? { kind: "available", version: failure.version }
        : { kind: "idle" },
  );
  const { error, setError } = useInlineError(failure?.error);

  useEffect(() => {
    if (pending)
      follow(pending, (error, latest) => {
        setError(error);
        setStep({ kind: "available", version: latest });
      });
  }, [setError]);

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
    failure = null;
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

  function update(latest: string) {
    failure = null;
    setError(null);
    setStep({ kind: "updating", percent: null });
    pending = { version: latest, result: window.api.updateApp() };
    follow(pending, (error) => {
      setError(error);
      setStep({ kind: "available", version: latest });
    });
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
        <Button variant="primary" onClick={() => update(step.version)}>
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
