/** What a student reads when the app cannot start. */
export function startFailureMessage(err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  return `AI日曆 無法啟動\n\n${reason}\n\n可能是其他程式正在使用資料檔。請關閉可能鎖住檔案的程式（例如同步或防毒軟體）後，再重新開啟。`;
}

type QuitGuardDeps = {
  /** Whether something must be stopped before the app may exit. */
  needsCleanup: () => boolean;
  cleanup: () => Promise<void>;
  quit: () => void;
  /** The longest the exit waits for `cleanup`. */
  timeoutMs: number;
};

/**
 * A `before-quit` listener: when there is something to stop, holds the quit, runs `cleanup`
 * once (never longer than `timeoutMs`, errors ignored), then quits again.
 */
export function quitGuard(deps: QuitGuardDeps) {
  let started = false;
  let finished = false;
  return (e: { preventDefault: () => void }): void => {
    if (finished || (!started && !deps.needsCleanup())) return;
    e.preventDefault();
    if (started) return;
    started = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deps.timeoutMs);
    });
    void Promise.race([deps.cleanup().catch(() => undefined), limit]).then(
      () => {
        clearTimeout(timer);
        finished = true;
        deps.quit();
      },
    );
  };
}
