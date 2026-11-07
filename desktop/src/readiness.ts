import type { StartupErrorInfo } from "./startup-error";

/** Delay before restart attempt `attempt` (1-based): 1s, 3s, 9s. Callers stop after 3. */
export function backoffMs(attempt: number): number {
  return 1000 * 3 ** (attempt - 1);
}

export type HealthResult =
  { ready: true } | { ready: false; startupError?: StartupErrorInfo };

/**
 * Polls `GET {url}/api/health` until it answers 200 or `timeoutMs` elapses. A 503 reporting
 * `migration_failed` stops polling at once and carries the details; other non-200s keep polling.
 */
export async function waitForHealth(opts: {
  url: string;
  token: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  intervalMs?: number;
}): Promise<HealthResult> {
  const deadline = Date.now() + opts.timeoutMs;
  const interval = opts.intervalMs ?? 250;
  for (;;) {
    const left = deadline - Date.now();
    const signal = AbortSignal.timeout(Math.max(1, Math.min(left, 2000)));
    try {
      const res = await Promise.race([
        opts.fetchImpl(`${opts.url}/api/health`, {
          headers: { "x-planner-token": opts.token },
          signal,
        }),
        // A fetch that ignores the signal must not outlive the deadline.
        new Promise<never>((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new Error("health request timed out")),
            {
              once: true,
            },
          );
        }),
      ]);
      if (res.status === 200) return { ready: true };
      if (res.status === 503) {
        const info = await migrationFailure(res, signal);
        if (info) return { ready: false, startupError: info };
      }
    } catch {
      // not listening yet, or this attempt timed out
    }
    if (Date.now() + interval >= deadline) return { ready: false };
    await new Promise((r) => setTimeout(r, interval));
  }
}

async function migrationFailure(
  res: Response,
  signal: AbortSignal,
): Promise<StartupErrorInfo | null> {
  try {
    const body: unknown = await Promise.race([
      res.json(),
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("body")), {
          once: true,
        });
      }),
    ]);
    if (typeof body !== "object" || body === null) return null;
    const b = body as Record<string, unknown>;
    if (b.status !== "migration_failed") return null;
    if (typeof b.dbPath !== "string" || typeof b.message !== "string")
      return null;
    return {
      dbPath: b.dbPath,
      backupPath: typeof b.backupPath === "string" ? b.backupPath : null,
      message: b.message,
    };
  } catch {
    return null;
  }
}
