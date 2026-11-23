const LOCKED = new Set(["EBUSY", "EPERM", "EACCES"]);

/** The text of the error box when the app cannot start (the box's title names the app). */
export function startFailureMessage(err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code && LOCKED.has(code))
    return `${reason}

資料檔可能被其他程式鎖住。請關閉同步或防毒軟體等可能用到它的程式後，再重新開啟。`;
  return reason;
}

type QuitGuardDeps = {
  /** Whether something must be stopped before the app may exit. */
  needsCleanup: () => boolean;
  cleanup: () => Promise<void>;
  quit: () => void;
  /** Whether the app should stay (a window was reopened while cleaning up) instead of quitting. */
  keepRunning?: () => boolean;
  /** The longest the exit waits for `cleanup`. */
  timeoutMs: number;
};

/**
 * A `before-quit` listener: when there is something to stop, holds the quit, runs `cleanup`
 * once (never longer than `timeoutMs`, errors ignored), then quits again, unless `keepRunning`
 * says the student came back meanwhile. `exiting` tells whether the quit is going ahead.
 */
export function quitGuard(deps: QuitGuardDeps) {
  let started = false;
  let finished = false;
  const listener = (e: { preventDefault: () => void }): void => {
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
        if (deps.keepRunning?.()) {
          started = false;
          return;
        }
        finished = true;
        deps.quit();
      },
    );
  };
  return Object.assign(listener, { exiting: () => finished });
}
